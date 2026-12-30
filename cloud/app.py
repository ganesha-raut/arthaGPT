import asyncio
import hashlib
import logging
import mimetypes
import os
import re
import secrets
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Depends, FastAPI, HTTPException, Request, WebSocket
from fastapi.responses import (
    FileResponse,
    HTMLResponse,
    JSONResponse,
    Response,
    StreamingResponse,
)
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select, text, update
from sqlalchemy.exc import IntegrityError

from . import agent_runtime, github, tasks, terminal, terminal_manager, web_scraper
from .bridge import AdapterResponse, packet
from .storage import (
    DB,
    Entry,
    Job,
    Recall,
    Session,
    User,
    children,
    embedding,
    init,
    load,
    mutate,
    now,
    path_key,
)

BASE = Path(__file__).resolve().parents[1]
SECURE = bool(os.getenv("RENDER") or os.getenv("HTTPS_ONLY"))
REDIS = os.getenv("REDIS_URL")
passwords = PasswordHasher(memory_cost=19456, time_cost=2, parallelism=1)
limits = {}


def throttle(key, n):
    q = limits.setdefault(key, deque())
    while q and q[0] < now() - 60:
        q.popleft()
    if len(q) >= n:
        raise HTTPException(429, "Please wait before retrying")
    q.append(now())


async def loop():
    while True:
        try:
            for job in await asyncio.to_thread(tasks.recover):
                await asyncio.to_thread(tasks.run, job)
        except Exception:  # noqa: BLE001 - keep the worker alive after a failed sweep
            logging.getLogger(__name__).warning("Worker temporarily unavailable")
        await asyncio.sleep(3)


@asynccontextmanager
async def lifespan(app):
    init()
    worker = (
        None if REDIS or os.getenv("DISABLE_RUNNER") else asyncio.create_task(loop())
    )
    yield
    if worker:
        worker.cancel()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def lookup(token):
    with DB() as db:
        session = db.get(Session, digest(token))
        if session and session.expires > now():
            return session.owner


def owner(request: Request):
    uid = lookup(request.cookies.get("artha", ""))
    if not uid:
        raise HTTPException(401, "Sign in again", headers={"X-Account-Changed": "1"})
    # Refuse stale tabs when another account signed in since the page loaded.
    if request.headers.get("X-Artha-User") != uid:
        raise HTTPException(
            409, "Account changed. Reload.", headers={"X-Account-Changed": "1"}
        )
    return uid


def same_origin(headers):
    origin = headers.get("origin", "")
    return origin == ("https" if SECURE else "http") + "://" + headers.get("host", "")


current_owner = Depends(owner)


@app.middleware("http")
async def guards(request, call_next):
    if request.method != "GET" and request.method != "HEAD":
        if not same_origin(request.headers):
            return Response(status_code=403)
        size = request.headers.get("content-length", "")
        if not size.isdigit() or int(size) > 16_000_000:
            return Response(status_code=413)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    if not request.url.path.startswith("/assets/"):
        response.headers["Cache-Control"] = "private,no-store"
    return response


@app.get("/healthz")
def health():
    with DB() as db:
        db.execute(text("SELECT 1"))
    return {"ok": True, "runner": "celery" if REDIS else "embedded"}


class Credentials(BaseModel):
    name: str = Field(pattern=r"^[a-zA-Z0-9_-]{3,40}$")
    password: str = Field(min_length=12, max_length=200)


@app.post("/api/session/{action}")
def session(action: str, request: Request, data: Credentials):
    throttle(("login", request.client.host), 18)
    name = data.name.lower()
    token = secrets.token_urlsafe(32)
    try:
        with DB.begin() as db:
            u = db.scalar(select(User).where(User.name == name))
            if action == "register":
                if u:
                    raise HTTPException(409, "Name in use")
                u = User(name=name, password=passwords.hash(data.password))
                db.add(u)
                db.flush()
                for folder in [
                    "Desktop",
                    "Documents",
                    "Projects",
                    "GitHub",
                    "Skills",
                    "Tools",
                    "Memory",
                    "Downloads",
                    "System",
                ]:
                    db.add(Entry(owner=u.id, path=folder, kind="directory"))
            elif action == "login":
                if not u or not passwords.verify(u.password, data.password):
                    raise HTTPException(403, "Invalid sign-in")
            else:
                raise HTTPException(404)
            db.execute(
                delete(Session).where(
                    (Session.expires < now())
                    | (Session.token == digest(request.cookies.get("artha", "")))
                )
            )
            db.add(Session(owner=u.id, token=digest(token), expires=now() + 604800))
    except VerifyMismatchError:
        raise HTTPException(403, "Invalid sign-in")
    except IntegrityError:
        raise HTTPException(409, "Name in use")
    response = JSONResponse({"user": u.id})
    response.set_cookie(
        "artha", token, httponly=True, secure=SECURE, samesite="strict", max_age=604800
    )
    return response


@app.post("/api/logout")
def logout(request: Request, user=current_owner):
    with DB.begin() as db:
        db.execute(
            delete(Session).where(Session.token == digest(request.cookies["artha"]))
        )
    r = Response(status_code=204)
    r.delete_cookie("artha")
    return r


@app.api_route("/api/files/{op}", methods=["GET", "POST"])
async def files(op: str, path: str, request: Request, user=current_owner):
    key = path_key(path, op == "list")
    if request.method == "GET":

        def fetch():
            with DB() as db:
                if op == "list":
                    return children(db, user, key)
                item = db.get(Entry, (user, key))
                if not item:
                    raise HTTPException(404, "Not found")
                if op == "stat":
                    return item.info()
                if op == "read" and item.kind == "file":
                    return Response(
                        load(item),
                        media_type="application/octet-stream",
                        headers={
                            "ETag": item.version,
                            "Content-Disposition": "attachment",
                        },
                    )
                raise HTTPException(400)

        return await asyncio.to_thread(fetch)
    if op not in ("create", "mkdir", "delete", "write"):
        raise HTTPException(400)
    return await asyncio.to_thread(
        mutate, user, key, op, await request.body(), request.headers.get("if-match")
    )


@app.post("/api/github")
def github_import(repo: str, user=current_owner):
    throttle(("github", user), 4)
    if os.getenv("R2_BUCKET"):
        raise HTTPException(501, "Use object storage file API")
    return github.snapshot(user, repo)


class Project(BaseModel):
    dir: str = Field(pattern=r"^Projects/[A-Za-z0-9_-]{1,64}$")
    files: dict[str, str] = Field(min_length=1, max_length=8)


@app.post("/api/projects")
def save_project(project: Project, user=current_owner):
    """Commit a new project and compare the stored bytes in one transaction."""
    throttle(("projects", user), 12)
    if os.getenv("R2_BUCKET"):
        raise HTTPException(501, "Use object storage file API")
    allowed = {
        "App.jsx",
        "main.jsx",
        "package.json",
        "build.mjs",
        "index.html",
        "bundle.js",
        "syntax-check.js",
    }
    if not project.files.keys() <= allowed:
        raise HTTPException(400, "Unexpected project file")
    files = {
        path_key(project.dir + "/" + name): content.encode()
        for name, content in project.files.items()
    }
    if any(len(body) > 512000 for body in files.values()):
        raise HTTPException(413, "Project file exceeds 512 KB")
    try:
        with DB.begin() as db:
            db.get(User, user, with_for_update=True)
            parent = db.get(Entry, (user, "Projects"))
            if parent and parent.kind != "directory":
                raise HTTPException(409, "Projects is not a folder")
            if db.get(Entry, (user, project.dir)):
                raise HTTPException(409, "Project already exists")
            dirs = [project.dir] if parent else ["Projects", project.dir]
            count, used = db.execute(
                select(func.count(), func.sum(Entry.size)).where(Entry.owner == user)
            ).one()
            if count + len(files) + len(dirs) > 3000 or (used or 0) + sum(
                map(len, files.values())
            ) > int(os.getenv("WORKSPACE_BYTES", "64000000")):
                raise HTTPException(413, "Workspace quota exceeded")
            db.add_all(Entry(owner=user, path=d, kind="directory") for d in dirs)
            db.add_all(
                Entry(owner=user, path=k, kind="file", size=len(v), data=v)
                for k, v in files.items()
            )
            db.flush()
            stored = dict(
                db.execute(
                    select(Entry.path, Entry.data).where(
                        Entry.owner == user, Entry.path.in_(files.keys())
                    )
                ).all()
            )
            if stored != files:
                raise HTTPException(500, "Project verification failed")
    except IntegrityError:
        raise HTTPException(409, "Project name in use")
    return {"verified": True, "count": len(files)}


class Command(BaseModel):
    approved: bool = False
    command: str = Field(max_length=1500)
    files: list[str] = Field(max_length=8)


@app.post("/api/terminal")
def command(data: Command, user=current_owner):
    throttle(("terminal", user), 20)
    return terminal.execute(user, data.command, data.files, data.approved)


class Task(BaseModel):
    prompt: str = Field(min_length=1, max_length=4000)
    model: str = Field(min_length=1, max_length=150)
    mode: str = Field(pattern="^(research|draft|audit|python|node)$")


@app.post("/api/jobs")
def enqueue(data: Task, user=current_owner):
    throttle(("job", user), 8)
    if data.mode in ("python", "node") and not terminal.sandbox.ready():
        raise HTTPException(503, "Isolated runner is offline")
    if data.mode == "research" and len(data.prompt) > 280:
        raise HTTPException(400, "Query too long")
    with DB.begin() as db:
        db.get(User, user, with_for_update=True)
        if (
            db.scalar(
                select(func.count())
                .select_from(Job)
                .where(Job.owner == user, Job.status.in_(["queued", "running"]))
            )
            >= 3
        ):
            raise HTTPException(429, "Three tasks already queued")
        job = Job(owner=user, **data.model_dump())
        db.add(job)
        db.flush()
    if REDIS:
        from .worker import execute

        try:
            execute.delay(job.id)
        except Exception:  # noqa: BLE001 - queued rows remain available to the sweep
            logging.getLogger(__name__).warning("Queued job awaiting scheduled sweep")
    return job.info()


def recent(user):
    with DB() as db:
        return [
            j.info()
            for j in db.scalars(
                select(Job)
                .where(Job.owner == user)
                .order_by(Job.created.desc())
                .limit(20)
            )
        ]


@app.get("/api/jobs")
def history(user=current_owner):
    return recent(user)


@app.post("/api/jobs/{jid}/cancel")
def cancel(jid: str, user=current_owner):
    with DB.begin() as db:
        if not db.execute(
            update(Job)
            .where(
                Job.id == jid, Job.owner == user, Job.status.in_(["running", "queued"])
            )
            .values(status="cancelled", phase="Cancelled", updated=now())
        ).rowcount:
            raise HTTPException(404)
    return {"ok": True}


@app.websocket("/api/events")
async def events(ws: WebSocket):
    token = ws.cookies.get("artha", "")
    user = await asyncio.to_thread(lookup, token)
    if not user or not same_origin(ws.headers) or ws.query_params.get("user") != user:
        await ws.close()
        return
    await ws.accept()
    last = None
    while await asyncio.to_thread(lookup, token) == user:
        rows = await asyncio.to_thread(recent, user)
        if rows != last:
            await ws.send_json(rows)
            last = rows
        try:
            msg = await asyncio.wait_for(ws.receive(), 3)
            if msg["type"] == "websocket.disconnect":
                return
        except TimeoutError:
            pass
    await ws.close()


@app.api_route("/api/ai/{op}", methods=["GET", "POST"])
async def bridge(op: str, request: Request, user=current_owner):
    if op not in (
        "chat",
        "compile",
        "web-search",
        "repository",
        "generate-image",
        "generate-title",
        "youtube-transcript",
    ):
        raise HTTPException(404)
    throttle(("ai", user), 60)
    if int(request.headers.get("content-length", "0")) > 1200000:
        raise HTTPException(413)
    try:
        data = await request.json() if request.method == "POST" else {}
    except ValueError:
        raise HTTPException(400, "Invalid JSON")
    if not isinstance(data, dict):
        raise HTTPException(400, "Object required")
    return AdapterResponse(packet(op, data, request.method, dict(request.query_params)))


class Fact(BaseModel):
    category: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,40}$")
    key: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,60}$")
    value: str = Field(min_length=1, max_length=240)


@app.get("/api/memory")
def facts(user=current_owner):
    with DB() as db:
        return [
            {
                "category": m.name.split(".")[0],
                "key": m.name.split(".")[1],
                "value": m.value,
            }
            for m in db.scalars(select(Recall).where(Recall.owner == user))
        ]


@app.post("/api/memory/recall")
def recall(request: dict, user=current_owner):
    q = str(request.get("query", ""))[:1200]
    with DB() as db:
        if db.bind.dialect.name != "postgresql" or not q.strip():
            return []
        return list(
            db.scalars(
                text(
                    "SELECT name FROM memories WHERE owner=:u AND (terms <=> CAST(:q AS vector)) < 0.65 ORDER BY terms <=> CAST(:q AS vector) LIMIT 5"
                ),
                {"u": user, "q": embedding(q)},
            )
        )


@app.post("/api/memory/save")
def save_fact(f: Fact, user=current_owner):
    name = f.category + "." + f.key
    if re.search(
        r"gsk_|sk_live_|bearer |password|secret|api.?key|[\r\n]",
        name + f.value,
        re.IGNORECASE,
    ):
        raise HTTPException(400, "Sensitive value")
    with DB.begin() as db:
        db.get(User, user, with_for_update=True)
        if (
            not db.get(Recall, (user, name))
            and db.scalar(
                select(func.count()).select_from(Recall).where(Recall.owner == user)
            )
            >= 500
        ):
            raise HTTPException(413, "Memory limit")
        db.merge(Recall(owner=user, name=name, value=f.value))
        db.flush()
        if db.bind.dialect.name == "postgresql":
            db.execute(
                text(
                    "UPDATE memories SET terms=CAST(:v AS vector) WHERE owner=:u AND name=:n"
                ),
                {"v": embedding(name + " " + f.value), "u": user, "n": name},
            )
    return {"ok": True}


@app.post("/api/memory/delete")
def forget(data: dict, user=current_owner):
    with DB.begin() as db:
        stmt = delete(Recall).where(Recall.owner == user)
        if data.get("all") is not True:
            stmt = stmt.where(Recall.name == data.get("name", ""))
        db.execute(stmt)
    return {"ok": True}


@app.post("/api/tasks/start")
async def api_task_start(data: dict, user=current_owner):
    try:
        return await terminal_manager.start_task(
            user,
            str(data.get("command", "")),
            cwd=str(data.get("cwd", "")),
            is_daemon=bool(data.get("isDaemon", False)),
            wait_ms=int(data.get("waitMs", 1500)),
        )
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/api/tasks")
def api_task_list(user=current_owner):
    return {"tasks": terminal_manager.list_tasks(user)}


@app.get("/api/tasks/{task_id}")
def api_task_status(task_id: str, user=current_owner):
    try:
        return terminal_manager.get_task_status(user, task_id)
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc


@app.post("/api/tasks/{task_id}/input")
async def api_task_input(task_id: str, data: dict, user=current_owner):
    try:
        return await terminal_manager.send_input(
            user, task_id, str(data.get("input", ""))
        )
    except (KeyError, RuntimeError) as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/tasks/{task_id}/kill")
async def api_task_kill(task_id: str, user=current_owner):
    try:
        return await terminal_manager.kill_task(user, task_id)
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc


@app.post("/api/web/search")
async def api_web_search(data: dict, user=current_owner):
    throttle("web:" + user, 20)
    try:
        return await web_scraper.web_search_py(
            str(data.get("query", "")),
            max_results=int(data.get("maxResults", 8)),
        )
    except Exception as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/web/scrape")
async def api_web_scrape(data: dict, user=current_owner):
    throttle("web:" + user, 20)
    try:
        return await web_scraper.scrape_page_py(
            str(data.get("url", "")),
            selector=str(data.get("selector", "")),
            max_chars=int(data.get("maxChars", 8000)),
        )
    except Exception as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/agent/run")
async def api_agent_run(data: dict, request: Request, user=current_owner):
    throttle("agent:" + user, 30)
    origin = ("https" if SECURE else "http") + "://" + request.headers.get("host", "")
    stream = agent_runtime.stream_agent(
        owner=user,
        prompt=str(data.get("prompt", "")),
        history=list(data.get("history") or []),
        model=str(data.get("model") or "openai/gpt-oss-20b"),
        chat_id=str(data.get("chatId") or "default"),
        thinking=bool(data.get("thinking", False)),
        origin=origin,
    )
    return StreamingResponse(stream, media_type="text/event-stream")


_PREVIEW_MIME = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}


@app.get("/preview/{owner_id}/{file_path:path}")
def api_preview(owner_id: str, file_path: str):
    clean_path = path_key(file_path)
    if not clean_path.startswith("Projects/"):
        raise HTTPException(403, "Only Projects/ files can be previewed")
    with DB() as db:
        entry = db.get(Entry, (owner_id, clean_path))
        if not entry or entry.kind != "file":
            raise HTTPException(404, "Preview file not found")
        raw = load(entry)
        if clean_path.endswith("/index.html") and not clean_path.endswith("/dist/index.html"):
            text_html = raw.decode("utf-8", errors="replace")
            if 'type="module"' in text_html and "/src/" in text_html:
                dist_path = clean_path[: -len("index.html")] + "dist/index.html"
                dist_entry = db.get(Entry, (owner_id, dist_path))
                if dist_entry and dist_entry.kind == "file":
                    raw = load(dist_entry)
    ext = "." + clean_path.rsplit(".", 1)[-1].lower() if "." in clean_path else ""
    mime = _PREVIEW_MIME.get(ext) or mimetypes.guess_type(clean_path)[0] or "text/html; charset=utf-8"
    return Response(
        content=raw,
        media_type=mime,
        headers={"Cache-Control": "no-store, max-age=0"},
    )


app.mount("/assets", StaticFiles(directory=BASE / "dist/assets", check_dir=False))


@app.get("/{route:path}")
def page(route: str, request: Request):
    if (
        re.fullmatch(r"[\w.-]+\.(png|ico|svg|webmanifest|txt)", route)
        and (BASE / "dist" / route).is_file()
    ):
        return FileResponse(BASE / "dist" / route)
    user = lookup(request.cookies.get("artha", ""))
    if not user:
        return FileResponse(BASE / "cloud/login.html")
    return HTMLResponse(
        (BASE / "dist/index.html")
        .read_text()
        .replace("<head>", '<head><meta name="artha-user" content="' + user + '">', 1)
    )
