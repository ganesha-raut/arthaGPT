import os
import tempfile
import uuid

os.environ.pop("SUPABASE_DB_URL", None)
os.environ["ARTHA_PRIVATE_SCHEMA"] = os.getenv("ARTHA_TEST_PRIVATE", "0")
os.environ["DATABASE_URL"] = os.getenv(
    "ARTHA_TEST_DB", "sqlite:///" + tempfile.mkdtemp() + "/test.db"
)
os.environ["DISABLE_RUNNER"] = "1"
for key in (
    "REDIS_URL",
    "ARTHA_API_KEY",
    "GROQ_API_KEY",
    "R2_BUCKET",
    "RENDER",
    "HTTPS_ONLY",
):
    os.environ.pop(key, None)
import pytest
from fastapi.testclient import TestClient

from .app import app, tasks
from .storage import DB, Job, now


def register():
    c = TestClient(app, headers={"Origin": "http://testserver"})
    credentials = {
        "name": uuid.uuid4().hex,
        "password": "local-test-1234",
    }
    r = c.post("/api/session/register", json=credentials)
    assert r.status_code == 200, r.text
    c.headers["X-Artha-User"] = r.json()["user"]
    return c, credentials


@pytest.fixture(scope="module", autouse=True)
def startup():
    with TestClient(app):
        yield


def test_login():
    c, credentials = register()
    assert c.get("/home").text.find('name="artha-user"') != -1
    assert (
        c.post("/api/logout", headers={"Origin": "https://example.org"}).status_code
        == 403
    )
    assert c.post("/api/logout", json={}).status_code == 204
    assert c.get("/api/jobs").status_code == 401
    assert "invite" not in c.get("/home").text.lower()
    assert c.post("/api/session/register", json=credentials).status_code == 409
    wrong = {**credentials, "password": "wrong-password-1234"}
    assert c.post("/api/session/login", json=wrong).status_code == 403
    assert c.post("/api/session/login", json=credentials).status_code == 200
    assert c.get("/api/jobs", headers={"X-Artha-User": "old-tab"}).status_code == 409
    assert c.get("/api/ai/chat").json()["gateway"] == []
    assert (
        c.post("/api/ai/generate-title", json={"message": "Test"}).json()["title"]
        == "Test"
    )


def test_workspace():
    a, _ = register()
    b, _ = register()
    path = "Documents/abc.py"

    def f(action):
        return "/api/files/" + action + "?path=" + path

    assert a.post("/api/files/create?path=../file", content=b"a").status_code == 400
    v = a.post(f("create"), content=b"print(55)").json()["version"]
    assert a.post(f("create"), content=b"").status_code == 409
    assert b.get(f("read")).status_code == 404
    assert b.post(f("write"), content=b"x", headers={"If-Match": v}).status_code == 404
    assert a.get(f("read")).content == b"print(55)"
    assert (
        a.post(f("write"), content=b"print(9)", headers={"If-Match": v}).status_code
        == 200
    )
    assert (
        a.post(f("write"), content=b"print(7)", headers={"If-Match": v}).status_code
        == 409
    )
    version = a.get("/api/files/stat?path=Documents").json()["version"]
    assert (
        a.post(
            "/api/files/delete?path=Documents", headers={"If-Match": version}
        ).status_code
        == 409
    )
    assert (
        a.post(
            "/api/terminal",
            json={"command": "python -m py_compile " + path, "files": [path]},
        ).json()["exitCode"]
        == 0
    )
    assert (
        a.post(
            "/api/terminal", json={"command": "cat /etc/passwd", "files": [path]}
        ).status_code
        == 422
    )
    assert (
        b.post(
            "/api/terminal", json={"command": "cat " + path, "files": [path]}
        ).status_code
        == 400
    )


def test_memory():
    a, _ = register()
    b, _ = register()
    assert (
        a.post(
            "/api/memory/save",
            json={"category": "preferences", "key": "language", "value": "Marathi"},
        ).status_code
        == 200
    )
    assert b.get("/api/memory").json() == []
    assert a.get("/api/memory").json()[0]["value"] == "Marathi"
    if os.environ["DATABASE_URL"].startswith("postgres"):
        assert a.post(
            "/api/memory/recall", json={"query": "language Marathi"}
        ).json() == ["preferences.language"]
    assert (
        a.post("/api/memory/delete", json={"name": "preferences.language"}).status_code
        == 200
    )
    assert a.get("/api/memory").json() == []


def test_jobs(monkeypatch):
    a, _ = register()
    b, _ = register()
    payload = {"mode": "research", "model": "stub", "prompt": "science"}
    calls = []

    def fake(op, data):
        calls.append(op)
        if op == "web-search":
            return {
                "sources": [
                    {"title": "Test", "url": "https://example.org", "text": "Test info"}
                ]
            }
        return {"choices": [{"message": {"content": "Research [1]"}}]}

    monkeypatch.setattr(tasks, "call", fake)
    jid = a.post("/api/jobs", json=payload).json()["id"]
    assert b.post("/api/jobs/" + jid + "/cancel", json={}).status_code == 404
    assert b.get("/api/jobs").json() == []
    with a.websocket_connect("/api/events?user=" + a.headers["X-Artha-User"]) as ws:
        assert ws.receive_json()[0]["id"] == jid
    tasks.run(jid)
    tasks.run(jid)
    assert calls == ["web-search", "chat"]
    assert "https://example.org" in a.get("/api/jobs").json()[0]["result"]
    jid = a.post("/api/jobs", json=payload).json()["id"]
    assert a.post("/api/jobs/" + jid + "/cancel", json={}).status_code == 200
    tasks.run(jid)
    assert len(calls) == 2
    jid = a.post("/api/jobs", json=payload).json()["id"]
    with DB.begin() as db:
        job = db.get(Job, jid)
        job.status = "running"
        job.updated = now() - 800
    assert jid in tasks.recover()


def test_r2_roundtrip(monkeypatch):
    from . import storage
    from io import BytesIO

    objects = {}

    class Bucket:
        def put_object(self, Bucket, Key, Body):
            objects[Key] = Body

        def get_object(self, Bucket, Key):
            return {"Body": BytesIO(objects[Key])}

        def delete_object(self, Bucket, Key):
            objects.pop(Key)

    monkeypatch.setenv("R2_BUCKET", "private")
    monkeypatch.setattr(storage, "bucket", Bucket)
    a, _ = register()
    v = a.post("/api/files/create?path=demo", content=b"data").json()["version"]
    assert len(objects) == 1
    assert a.get("/api/files/read?path=demo").content == b"data"
    assert (
        a.post(
            "/api/files/delete?path=demo", json={}, headers={"If-Match": v}
        ).status_code
        == 200
    )
    assert not objects


def test_script_repair(monkeypatch):
    import json
    from . import sandbox

    a, _ = register()
    job = {"mode": "python", "model": "stub", "prompt": "Add two integers"}
    monkeypatch.setattr(sandbox, "ready", lambda: False)
    assert a.post("/api/jobs", json=job).status_code == 503
    monkeypatch.setattr(sandbox, "ready", lambda: True)
    attempts = []

    def fake(op, data):
        if attempts:
            assert "wrong sum" in data["messages"][-1]["content"]
        return {
            "choices": [
                {
                    "message": {
                        "content": "```python\nprint(" + str(len(attempts)) + ")\n```"
                    }
                }
            ]
        }

    def offline(engine, name, files):
        attempts.append(files[name])
        return dict(
            exitCode=int(len(attempts) == 1),
            stdout="1",
            stderr="wrong sum" if len(attempts) == 1 else "",
            truncated=False,
        )

    monkeypatch.setattr(tasks, "call", fake)
    monkeypatch.setattr(sandbox, "execute", offline)
    jid = a.post("/api/jobs", json=job).json()["id"]
    tasks.run(jid)
    result = a.get("/api/jobs").json()[0]
    assert attempts == ["print(0)", "print(1)"]
    assert result["status"] == "done"
    assert json.loads(result["result"])["source"] == "print(1)"


def test_run_permissions(monkeypatch):
    from . import sandbox

    a, _ = register()
    path = "Documents/main.py"
    assert (
        a.post("/api/files/create?path=" + path, content=b"print(42)").status_code
        == 200
    )
    payload = {"command": "python " + path, "files": [path]}
    assert a.post("/api/terminal", json=payload).status_code == 403
    payload["approved"] = True
    monkeypatch.setattr(sandbox, "ready", lambda: False)
    assert "offline" in a.post("/api/terminal", json=payload).json()["error"]
    monkeypatch.setattr(sandbox, "execute", lambda e, n, f: {"entry": n, "files": f})
    assert a.post("/api/terminal", json=payload).json() == {
        "entry": path,
        "files": {path: "print(42)"},
    }


def test_private_schema():
    if os.environ["ARTHA_PRIVATE_SCHEMA"] != "1":
        pytest.skip("Private PostgreSQL test only")
    from sqlalchemy import text
    from .storage import init

    init()
    with DB() as db:
        assert db.scalar(text("SELECT current_schema()")) == "artha_private"
        assert (
            db.scalar(
                text(
                    "SELECT count(*) FROM information_schema.tables WHERE table_schema='artha_private' AND table_name IN ('users','jobs','memories','entries','sessions')"
                )
            )
            == 5
        )
        assert db.scalar(text("SELECT to_regclass('public.users') IS NULL"))


def test_github_import(monkeypatch):
    import io
    import zipfile
    from . import github

    c, _ = register()
    other, _ = register()

    def fake_download(repo):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("project-HEAD/src/app.js", "test")
            z.writestr("project-HEAD/README.md", "intro")
            if repo == "test/bad":
                z.writestr("project-HEAD/../escape", "unsafe")
        return buf

    assert c.post("/api/github?repo=../bad").status_code == 400
    monkeypatch.setattr(github, "download", fake_download)
    assert c.post("/api/github?repo=test/bad").status_code == 400
    result = c.post("/api/github?repo=test/project").json()
    assert result["sourceOnly"] and result["files"] == 2
    url = "/api/files/read?path=" + result["installed"] + "/src/app.js"
    assert c.get(url).content == b"test"
    assert other.get(url).status_code == 404
    monkeypatch.setenv("WORKSPACE_BYTES", "1")
    assert c.post("/api/github?repo=test/project").status_code == 413
    assert len(c.get("/api/files/list?path=GitHub").json()) == 1


def test_react_compiler_and_native_node_check():
    c, _ = register()
    source = "export default function App() {return <button>Ready</button>}"
    bundle = c.post("/api/ai/compile", json={"source": source})
    assert bundle.status_code == 200
    path = "Projects/check.js"
    assert c.post(
        "/api/files/create?path=" + path, content=bundle.json()["js"]
    ).is_success
    result = c.post(
        "/api/terminal", json={"command": "node --check " + path, "files": [path]}
    )
    assert result.json()["exitCode"] == 0
    invalid = c.post("/api/ai/compile", json={"source": "export default <button>"})
    assert invalid.status_code == 422


def test_project_batch(monkeypatch):
    c, _ = register()
    other, _ = register()
    project = {
        "dir": "Projects/demo-123abc",
        "files": {
            "index.html": "<main>नमस्कार</main>",
            "App.jsx": "export default function App(){}",
        },
    }

    def save():
        return c.post("/api/projects", json=project)

    assert save().json() == {"verified": True, "count": 2}
    project["files"]["index.html"] = "other"
    assert save().status_code == 409
    url = "/api/files/read?path=Projects/demo-123abc/index.html"
    assert "नमस्कार" in c.get(url).text
    assert other.get(url).status_code == 404
    project["dir"] = "Projects/new"
    project["files"]["../evil"] = "x"
    assert save().status_code == 400
    del project["files"]["../evil"]
    monkeypatch.setenv("WORKSPACE_BYTES", "1")
    assert save().status_code == 413
    assert c.get("/api/files/stat?path=Projects/new").status_code == 404
