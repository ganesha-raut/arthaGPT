"""Lightweight Hermes + Gravitas-inspired Python agent runtime for Artha Cloud."""

from __future__ import annotations

import asyncio
import json
import os
import re
import time
from typing import Any, AsyncIterator

import httpx
from sqlalchemy import select, text

from . import terminal_manager, web_scraper
from .storage import DB, Entry, Recall, embedding, load, mutate, path_key

# Short-term working memory per (owner, chat_id)
_SHORT_TERM: dict[tuple[str, str], dict[str, Any]] = {}

_CASUAL_RE = re.compile(
    r"^\s*(?:hi+|hello+|hey+|hlo+|namaste|namaskar|good\s+(?:morning|afternoon|evening|night)|"
    r"thanks?(?:\s+you)?|ok(?:ay)?|cool|nice|great|bye|kaise\s+ho|kasa\s+aahes|kay\s+chalay)\s*[!?.]*\s*$",
    re.IGNORECASE,
)


def is_casual_greeting(prompt: str) -> bool:
    text_clean = (prompt or "").strip()
    if not text_clean:
        return True
    if _CASUAL_RE.match(text_clean):
        return True
    words = text_clean.split()
    if len(words) <= 2 and not any(
        k in text_clean.lower()
        for k in ("build", "create", "fix", "search", "code", "app", "site", "run", "file", "http")
    ):
        return len(text_clean) < 18
    return False


def get_short_term(owner: str, chat_id: str) -> dict[str, Any]:
    return _SHORT_TERM.setdefault(
        (owner, chat_id or "default"),
        {
            "active_project": "",
            "edited_files": [],
            "todos": [],
            "last_summary": "",
            "updated_at": time.time(),
        },
    )


def recall_long_term(owner: str, query: str, limit: int = 5) -> list[str]:
    if not query.strip():
        return []
    with DB() as db:
        if db.bind.dialect.name == "postgresql":
            rows = db.scalars(
                text(
                    "SELECT name || ': ' || value FROM memories "
                    "WHERE owner=:u AND (terms <=> CAST(:q AS vector)) < 0.72 "
                    "ORDER BY terms <=> CAST(:q AS vector) LIMIT :lim"
                ),
                {"u": owner, "q": embedding(query), "lim": limit},
            )
            return list(rows)
        rows = db.scalars(
            select(Recall).where(Recall.owner == owner).limit(limit)
        )
        return [f"{r.name}: {r.value}" for r in rows]


def _save_long_term(owner: str, category: str, key: str, value: str) -> dict:
    name = f"{category}.{key}"
    with DB.begin() as db:
        db.merge(Recall(owner=owner, name=name, value=value[:240]))
        db.flush()
        if db.bind.dialect.name == "postgresql":
            db.execute(
                text(
                    "UPDATE memories SET terms=CAST(:v AS vector) WHERE owner=:u AND name=:n"
                ),
                {"v": embedding(name + " " + value), "u": owner, "n": name},
            )
    return {"ok": True, "saved": name}


def _disk_path(owner: str, rel: str):
    base = terminal_manager._owner_dir(owner).resolve()
    target = (base / rel).resolve() if rel else base
    if target != base and base not in target.parents:
        raise ValueError("Invalid workspace path")
    return target


def _list_files(owner: str, prefix: str = "") -> list[str]:
    p = path_key(prefix) if prefix else ""
    seen: set[str] = set()
    with DB() as db:
        stmt = select(Entry).where(Entry.owner == owner)
        if p:
            stmt = stmt.where(Entry.path.startswith(p))
        for r in db.scalars(stmt.limit(100)):
            seen.add(r.path + ("/" if r.kind == "directory" else ""))
    # Also include real files created on disk by terminal commands
    base = terminal_manager._owner_dir(owner).resolve()
    start_dir = _disk_path(owner, p) if p else base
    if start_dir.is_dir():
        for item in sorted(start_dir.rglob("*"))[:100]:
            rel = item.relative_to(base).as_posix()
            if any(part in ("node_modules", ".venv", ".git", "__pycache__") for part in item.parts):
                continue
            seen.add(rel + ("/" if item.is_dir() else ""))
    return sorted(seen)[:120]


def _read_file(owner: str, path: str, offset: int = 1, limit: int = 120) -> dict:
    p = path_key(path)
    content: str | None = None
    disk_file = _disk_path(owner, p)
    if disk_file.is_file():
        content = disk_file.read_text(encoding="utf-8", errors="replace")
    else:
        with DB() as db:
            entry = db.get(Entry, (owner, p))
            if entry and entry.kind == "file":
                content = load(entry).decode("utf-8", errors="replace")
                disk_file.parent.mkdir(parents=True, exist_ok=True)
                disk_file.write_text(content, encoding="utf-8")
    if content is None:
        return {"error": f"File not found: {p}"}
    all_lines = content.splitlines()
    start = max(1, offset)
    end = min(len(all_lines), start + min(limit, 250) - 1)
    sliced = [f"{i} | {all_lines[i - 1][:350]}" for i in range(start, end + 1)]
    return {"path": p, "totalLines": len(all_lines), "lines": sliced}


def _ensure_parents(owner: str, path: str) -> None:
    parts = path.split("/")[:-1]
    cur = ""
    for part in parts:
        cur = f"{cur}/{part}" if cur else part
        with DB() as db:
            exists = db.get(Entry, (owner, cur))
        if not exists:
            mutate(owner, cur, "mkdir", b"", None)


def _write_file(owner: str, path: str, content: str) -> dict:
    p = path_key(path)
    _ensure_parents(owner, p)
    data = content.encode("utf-8")
    disk_file = _disk_path(owner, p)
    disk_file.parent.mkdir(parents=True, exist_ok=True)
    disk_file.write_bytes(data)
    with DB() as db:
        existing = db.get(Entry, (owner, p))
        sha = existing.version if existing else None
    op = "write" if sha else "create"
    mutate(owner, p, op, data, sha)
    return {"saved": p, "bytes": len(data), "verified": True}


def _sync_dist_to_db(owner: str) -> list[str]:
    """Sync built Projects/*/dist/* artifacts from Linux disk to DB so /preview/... serves compiled bundles."""
    base = terminal_manager._owner_dir(owner).resolve()
    projects_dir = base / "Projects"
    synced: list[str] = []
    if not projects_dir.is_dir():
        return synced
    for dist_dir in projects_dir.glob("*/dist"):
        if not dist_dir.is_dir():
            continue
        for item in sorted(dist_dir.rglob("*"))[:80]:
            if not item.is_file():
                continue
            rel = item.relative_to(base).as_posix()
            data = item.read_bytes()
            if len(data) > 2_000_000:
                continue
            _ensure_parents(owner, rel)
            with DB() as db:
                existing = db.get(Entry, (owner, rel))
                sha = existing.version if existing else None
            mutate(owner, rel, "write" if sha else "create", data, sha)
            synced.append(rel)
    return synced


def _patch_file(owner: str, path: str, before: str, after: str) -> dict:
    p = path_key(path)
    disk_file = _disk_path(owner, p)
    with DB() as db:
        entry = db.get(Entry, (owner, p))
        if entry and entry.kind == "file":
            sha = entry.version
            text_val = load(entry).decode("utf-8", errors="replace")
        elif disk_file.is_file():
            sha = None
            text_val = disk_file.read_text(encoding="utf-8", errors="replace")
        else:
            return {"error": f"File not found: {p}"}
    if text_val.count(before) != 1:
        return {"error": "Expected one exact match for before text"}
    updated = text_val.replace(before, after, 1)
    data = updated.encode("utf-8")
    disk_file.parent.mkdir(parents=True, exist_ok=True)
    disk_file.write_bytes(data)
    _ensure_parents(owner, p)
    mutate(owner, p, "write" if sha else "create", data, sha)
    return {"edited": p, "verified": True}


def _grep_files(owner: str, pattern: str, prefix: str = "") -> dict:
    rx = re.compile(pattern, re.IGNORECASE)
    p = path_key(prefix) if prefix else ""
    hits: list[str] = []
    with DB() as db:
        stmt = select(Entry).where(Entry.owner == owner, Entry.kind == "file")
        if p:
            stmt = stmt.where(Entry.path.startswith(p))
        for entry in db.scalars(stmt.limit(120)):
            try:
                content = load(entry).decode("utf-8", errors="replace")
            except Exception:
                continue
            for idx, line in enumerate(content.splitlines(), 1):
                if rx.search(line):
                    hits.append(f"{entry.path}:{idx}: {line[:180]}")
                    if len(hits) >= 25:
                        return {"hits": hits, "limited": True}
    return {"hits": hits, "limited": False}


BACKEND_TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "list_files",
            "description": "List files and folders in the user's Cloud workspace.",
            "parameters": {
                "type": "object",
                "properties": {"prefix": {"type": "string"}},
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "grep_files",
            "description": "Search regex/text across workspace files without reading every folder.",
            "parameters": {
                "type": "object",
                "properties": {
                    "pattern": {"type": "string"},
                    "prefix": {"type": "string"},
                },
                "required": ["pattern"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_file",
            "description": "Read up to 250 lines from a workspace file.",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string"},
                    "offset": {"type": "integer"},
                    "limit": {"type": "integer"},
                },
                "required": ["path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "write_file",
            "description": "Create or overwrite a workspace file (e.g. Projects/my-app/index.html).",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string"},
                    "content": {"type": "string"},
                },
                "required": ["path", "content"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "patch_file",
            "description": "Replace one exact unique substring in an existing workspace file.",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string"},
                    "before": {"type": "string"},
                    "after": {"type": "string"},
                },
                "required": ["path", "before", "after"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "start_task",
            "description": "Run a shell/Python/Node command or background server in Cloud terminal.",
            "parameters": {
                "type": "object",
                "properties": {
                    "command": {"type": "string"},
                    "isDaemon": {"type": "boolean"},
                },
                "required": ["command"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "manage_task",
            "description": "List, check logs, or kill running Cloud terminals.",
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {"type": "string", "enum": ["list", "status", "kill"]},
                    "taskId": {"type": "string"},
                },
                "required": ["action"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "python_search",
            "description": "Search public web using Python DuckDuckGo scraper.",
            "parameters": {
                "type": "object",
                "properties": {"query": {"type": "string"}},
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "python_scrape",
            "description": "Scrape clean text, headings, and links from a public HTTPS URL.",
            "parameters": {
                "type": "object",
                "properties": {
                    "url": {"type": "string"},
                    "selector": {"type": "string"},
                },
                "required": ["url"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "memory_save",
            "description": "Save a durable user preference or project convention to long-term memory.",
            "parameters": {
                "type": "object",
                "properties": {
                    "category": {"type": "string"},
                    "key": {"type": "string"},
                    "value": {"type": "string"},
                },
                "required": ["category", "key", "value"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_skills",
            "description": "List all built-in and workspace Skills/ (SKILL.md) available in Artha OS.",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "load_skill",
            "description": "Load full instructions for a skill from built-in catalog or Skills/<name>/SKILL.md.",
            "parameters": {
                "type": "object",
                "properties": {"name": {"type": "string"}},
                "required": ["name"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "skill_manage",
            "description": "Create or update a reusable skill in Artha OS Skills/<name>/SKILL.md.",
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "description": {"type": "string"},
                    "instructions": {"type": "string"},
                },
                "required": ["name", "description", "instructions"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "tool_manage",
            "description": "Create, update, or list custom Python/Node tools in Artha OS Tools/ folder.",
            "parameters": {
                "type": "object",
                "properties": {
                    "action": {"type": "string", "enum": ["create", "list"]},
                    "name": {"type": "string"},
                    "description": {"type": "string"},
                    "runtime": {"type": "string", "enum": ["python", "node"]},
                    "code": {"type": "string"},
                },
                "required": ["action"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "run_custom_tool",
            "description": "Execute a saved custom tool from Artha OS Tools/<name> in Cloud terminal.",
            "parameters": {
                "type": "object",
                "properties": {"name": {"type": "string"}},
                "required": ["name"],
            },
        },
    },
]

_BUILTIN_SKILLS = {
    "sdlc-app-dev": "Plan with clear steps, create/patch files in Projects/<slug>/, verify HTML/syntax, and share Live Preview URL.",
    "systematic-debugging": "4-phase root cause debugging: reproduce with a tight command, inspect file:line, apply minimal patch, re-verify.",
    "test-driven-development": "RED-GREEN-REFACTOR: write failing test first, run via start_task, implement minimal fix, verify green.",
    "web-scraping": "Use python_search then python_scrape on public HTTPS URLs; cross-check facts across sources.",
    "artha-learning": "Save reusable workflows to Skills/<name>/SKILL.md via skill_manage and user preferences via memory_save.",
}


def _compact_messages_for_llm(messages: list[dict]) -> list[dict]:
    """Keep system + recent turns intact while shrinking bulky older tool payloads to avoid TPM 429s."""
    if len(messages) <= 8:
        return messages
    cutoff = len(messages) - 4
    out: list[dict] = []
    for idx, msg in enumerate(messages):
        if idx == 0 or idx >= cutoff:
            out.append(msg)
            continue
        role = msg.get("role")
        if role == "tool":
            content = str(msg.get("content") or "")
            if len(content) > 600:
                msg = {**msg, "content": content[:550] + "\n...[truncated]"}
        elif role == "assistant" and msg.get("tool_calls"):
            compact_calls = []
            for tc in msg["tool_calls"]:
                fn = tc.get("function") or {}
                args = str(fn.get("arguments") or "")
                if len(args) > 500:
                    fn = {**fn, "arguments": args[:450] + "...\"}"}
                compact_calls.append({**tc, "function": fn})
            msg = {**msg, "tool_calls": compact_calls}
        out.append(msg)
    return out


async def _call_llm(
    messages: list[dict],
    model: str,
    use_tools: bool,
    temperature: float = 0.2,
) -> dict:
    groq_key = os.getenv("GROQ_API_KEY", "").strip()
    artha_key = os.getenv("ARTHA_API_KEY", "").strip()
    # Groq reliably supports multi-turn tool calling; use it whenever available for tool loops
    prefer_groq = bool(groq_key) and (use_tools or model.startswith(("openai/gpt-oss-", "qwen/")))
    candidates: list[tuple[str, str, str]] = []
    if prefer_groq:
        primary = model if model.startswith(("openai/gpt-oss-", "qwen/")) else "openai/gpt-oss-120b"
        seen: set[str] = set()
        for mdl in (primary, "openai/gpt-oss-20b", "qwen/qwen3.8-27b"):
            if mdl not in seen:
                seen.add(mdl)
                candidates.append(("https://api.groq.com/openai/v1/chat/completions", groq_key, mdl))
        if not use_tools and artha_key:
            candidates.append(("https://api.ganesharaut.in/v1/chat/completions", artha_key, "gemini-3.7-flash"))
    elif artha_key:
        candidates = [("https://api.ganesharaut.in/v1/chat/completions", artha_key, model)]
    else:
        raise RuntimeError("Provider API key is not configured on server")

    compact_msgs = _compact_messages_for_llm(messages)
    last_err: Exception | None = None
    async with httpx.AsyncClient(timeout=45.0) as client:
        for attempt in range(2):
            retry_wait = 0.0
            for url, token, mdl in candidates:
                payload: dict[str, Any] = {
                    "model": mdl,
                    "messages": compact_msgs,
                    "temperature": temperature,
                    "stream": False,
                }
                if use_tools:
                    payload["tools"] = BACKEND_TOOLS
                    payload["tool_choice"] = "auto"
                r = await client.post(
                    url,
                    headers={
                        "Authorization": f"Bearer {token}",
                        "Content-Type": "application/json",
                    },
                    json=payload,
                )
                if r.status_code in (429, 503):
                    ra = r.headers.get("retry-after") or r.headers.get("Retry-After")
                    try:
                        retry_wait = max(retry_wait, min(float(ra), 8.0)) if ra else max(retry_wait, 2.5)
                    except ValueError:
                        retry_wait = max(retry_wait, 2.5)
                    try:
                        r.raise_for_status()
                    except Exception as exc:
                        last_err = exc
                    continue
                try:
                    r.raise_for_status()
                    return r.json()
                except Exception as exc:
                    last_err = exc
            if attempt == 0 and retry_wait > 0:
                await asyncio.sleep(retry_wait)
    raise last_err or RuntimeError("Model request failed")


def _sse(event: str, data: Any) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


async def stream_agent(
    owner: str,
    prompt: str,
    history: list[dict],
    model: str = "openai/gpt-oss-20b",
    chat_id: str = "default",
    thinking: bool = False,
    origin: str = "",
) -> AsyncIterator[str]:
    stm = get_short_term(owner, chat_id)

    # 1. Smart Intent Gate: no planning or tools for casual greetings!
    if is_casual_greeting(prompt):
        ltm = recall_long_term(owner, prompt, limit=3)
        sys_msg = (
            "You are Artha, a direct and helpful AI assistant. "
            "Reply naturally and concisely to the user's greeting without running tools or planning."
        )
        if ltm:
            sys_msg += "\nLong-term memory:\n" + "\n".join(f"- {m}" for m in ltm)
        msgs = [{"role": "system", "content": sys_msg}, *history[-6:], {"role": "user", "content": prompt}]
        try:
            res = await _call_llm(msgs, model, use_tools=False, temperature=0.5)
            ans = res["choices"][0]["message"]["content"]
        except Exception as exc:
            ans = f"Error: {exc}"
        yield _sse("answer", {"content": ans, "trace": [], "previewUrl": ""})
        return

    # 2. Auto-inject Long-Term + Short-Term Memory
    ltm = recall_long_term(owner, prompt, limit=5)
    stm_block = []
    if stm["active_project"]:
        proj_files = _list_files(owner, stm["active_project"])
        stm_block.append(f"Active project: {stm['active_project']} (files: {', '.join(proj_files[:12])})")
    if stm["edited_files"]:
        stm_block.append("Recently edited: " + ", ".join(stm["edited_files"][-8:]))
    if stm["last_summary"]:
        stm_block.append("Previous step summary: " + stm["last_summary"])

    sys_prompt = "\n".join(
        [
            "You are Artha, a senior software engineer & AI OS assistant (Gravitas + Hermes discipline).",
            "You have a REAL Linux Cloud Terminal (start_task, manage_task) and REAL multi-language workspace (list_files, grep_files, read_file, write_file, patch_file).",
            "Files written via write_file/patch_file are saved to BOTH the Linux disk workspace and Artha OS Explorer, so start_task can execute Python, Node, TypeScript, etc. directly.",
            "Artha OS Folders: Projects/<slug>/ (all apps & websites), Skills/<name>/SKILL.md, Tools/<name>.py|.js, Documents/, Memory/.",
            "Software Engineering Rules:",
            "- Build proper multi-file projects when appropriate (e.g., Projects/<slug>/src/App.jsx, src/styles.css, backend/main.py, index.html) instead of dumping everything into one inline HTML blob unless requested.",
            "- For Live Preview of web projects: (a) for Vanilla HTML/CSS/JS, always use relative asset paths (`./style.css`, `./app.js`, NEVER `/style.css` or `/app.js`) in `Projects/<slug>/index.html`; (b) for React + Vite (`package.json` + `src/*.jsx`), set `base: './'` in `vite.config.js` and ALWAYS run `npm install && npm run build` via `start_task` so `Projects/<slug>/dist/index.html` is built and previewable — never leave an unbuilt `/src/main.jsx` as the Live Preview.",
            "- For website/app edits: ALWAYS call read_file on the existing file first, then patch_file (with exact full-line matches) or write_file cleanly — NEVER restart from scratch or leave broken HTML tags.",
            "- Use start_task to run/test Python, Node, Vite builds, or multiple concurrent terminals in parallel.",
            "- After write_file/patch_file on Projects/<slug>/index.html or building Projects/<slug>/dist/index.html, a Live Preview URL is generated automatically.",
            "Long-term memory:\n" + ("\n".join(f"- {m}" for m in ltm) if ltm else "- None yet"),
            "Short-term working memory:\n" + ("\n".join(f"- {s}" for s in stm_block) if stm_block else "- New task"),
        ]
    )

    if thinking:
        yield _sse("thinking", {"text": "Analyzing request & checking Artha OS workspace + memory…"})

    clean_history = [
        {"role": m["role"], "content": str(m.get("content") or "")}
        for m in history[-8:]
        if isinstance(m, dict)
        and m.get("role") in ("user", "assistant")
        and str(m.get("content") or "").strip()
        and "don't have access" not in str(m.get("content") or "").lower()
        and "do not have access" not in str(m.get("content") or "").lower()
        and "not a json function-calling" not in str(m.get("content") or "").lower()
    ]
    messages: list[dict] = [
        {"role": "system", "content": sys_prompt},
        *clean_history,
        {"role": "user", "content": prompt},
    ]
    trace: list[str] = []
    preview_url = ""

    async def exec_tool(call: dict) -> dict:
        nonlocal preview_url
        fn = call["function"]["name"]
        try:
            args = json.loads(call["function"].get("arguments") or "{}")
        except json.JSONDecodeError:
            args = {}

        if fn == "start_task":
            cmd = str(args.get("command", ""))
            trace.append(f"$ {cmd}")
            out = await terminal_manager.start_task(
                owner, cmd, is_daemon=bool(args.get("isDaemon", False))
            )
            synced = _sync_dist_to_db(owner)
            for rel in synced:
                if rel.endswith("/dist/index.html"):
                    preview_url = f"{origin}/preview/{owner}/{rel}?v={int(time.time())}"
                    out["previewUrl"] = preview_url
            log_preview = str(out.get("logs") or "").strip().replace("\n", " | ")[:160]
            trace[-1] = (
                f"✓ $ {cmd} · {out.get('taskId')} ({out.get('status')})"
                + (f" → {log_preview}" if log_preview else "")
            )
            return out
        if fn == "manage_task":
            act = str(args.get("action", "list"))
            tid = str(args.get("taskId", ""))
            if act == "list":
                out = {"tasks": terminal_manager.list_tasks(owner)}
            elif act == "status":
                out = terminal_manager.get_task_status(owner, tid)
            elif act == "kill":
                out = await terminal_manager.kill_task(owner, tid)
            else:
                out = {"error": "Unsupported action"}
            trace.append(f"✓ manage_task {act} {tid}".strip())
            return out
        if fn == "list_files":
            out = {"files": _list_files(owner, str(args.get("prefix", "")))}
            trace.append(f"✓ list_files ({len(out['files'])} items)")
            return out
        if fn == "grep_files":
            out = _grep_files(owner, str(args.get("pattern", "")), str(args.get("prefix", "")))
            trace.append(f"✓ grep_files ({len(out.get('hits', []))} matches)")
            return out
        if fn == "read_file":
            out = _read_file(
                owner,
                str(args.get("path", "")),
                int(args.get("offset", 1) or 1),
                int(args.get("limit", 120) or 120),
            )
            trace.append(f"✓ read_file {args.get('path', '')}")
            return out
        if fn in ("write_file", "patch_file"):
            p = str(args.get("path", ""))
            out = (
                _write_file(owner, p, str(args.get("content", "")))
                if fn == "write_file"
                else _patch_file(owner, p, str(args.get("before", "")), str(args.get("after", "")))
            )
            if out.get("verified"):
                if p not in stm["edited_files"]:
                    stm["edited_files"].append(p)
                if p.startswith("Projects/"):
                    parts = p.split("/")
                    if len(parts) >= 2:
                        stm["active_project"] = f"{parts[0]}/{parts[1]}"
                    if p.endswith(".html"):
                        preview_url = f"{origin}/preview/{owner}/{p}?v={int(time.time())}"
                        out["previewUrl"] = preview_url
            trace.append(f"✓ {fn} {p}")
            return out
        if fn == "python_search":
            out = await web_scraper.web_search_py(str(args.get("query", "")))
            trace.append(f"✓ python_search ({out.get('count', 0)} results)")
            return out
        if fn == "python_scrape":
            out = await web_scraper.scrape_page_py(
                str(args.get("url", "")), selector=str(args.get("selector", ""))
            )
            trace.append(f"✓ python_scrape {args.get('url', '')[:60]}")
            return out
        if fn == "memory_save":
            out = _save_long_term(
                owner,
                str(args.get("category", "general")),
                str(args.get("key", "note")),
                str(args.get("value", "")),
            )
            trace.append(f"✓ memory_save {args.get('key', '')}")
            return out
        if fn == "list_skills":
            ws_skills = [f for f in _list_files(owner, "Skills/") if f.endswith("SKILL.md")]
            trace.append("✓ list_skills")
            return {"builtin": list(_BUILTIN_SKILLS.keys()), "workspace": ws_skills}
        if fn == "load_skill":
            sname = str(args.get("name", "")).strip()
            ws = _read_file(owner, f"Skills/{sname}/SKILL.md", 1, 200)
            if not ws.get("error"):
                trace.append(f"✓ load_skill Skills/{sname}/SKILL.md")
                return ws
            if sname in _BUILTIN_SKILLS:
                trace.append(f"✓ load_skill {sname}")
                return {"name": sname, "instructions": _BUILTIN_SKILLS[sname]}
            return {"error": f"Skill not found: {sname}"}
        if fn == "skill_manage":
            sname = re.sub(r"[^a-z0-9_-]", "-", str(args.get("name", "")).strip().lower())
            desc = str(args.get("description", "Artha OS skill")).replace('"', "'")
            body = str(args.get("instructions", "")).strip()
            md = f'---\nname: {sname}\ndescription: "{desc}"\n---\n\n{body}\n'
            out = _write_file(owner, f"Skills/{sname}/SKILL.md", md)
            trace.append(f"✓ skill_manage Skills/{sname}/SKILL.md")
            return out
        if fn == "tool_manage":
            act = str(args.get("action", "list"))
            if act == "list":
                tfiles = [f for f in _list_files(owner, "Tools/") if f.endswith(".json")]
                trace.append(f"✓ tool_manage list ({len(tfiles)})")
                return {"tools": tfiles}
            tname = re.sub(r"[^a-z0-9_-]", "-", str(args.get("name", "")).strip().lower())
            rt = "node" if args.get("runtime") == "node" else "python"
            ext = "js" if rt == "node" else "py"
            entry = f"Tools/{tname}.{ext}"
            manifest = json.dumps({"name": tname, "description": str(args.get("description", "")), "runtime": rt, "entry": entry}, indent=2)
            _write_file(owner, f"Tools/{tname}.json", manifest)
            out = _write_file(owner, entry, str(args.get("code", "")))
            trace.append(f"✓ tool_manage {entry}")
            return out
        if fn == "run_custom_tool":
            tname = re.sub(r"[^a-z0-9_-]", "-", str(args.get("name", "")).strip().lower())
            meta_raw = _read_file(owner, f"Tools/{tname}.json", 1, 50)
            if meta_raw.get("error"):
                return meta_raw
            meta = json.loads("\n".join(ln.split(" | ", 1)[1] for ln in meta_raw["lines"]))
            code_raw = _read_file(owner, meta["entry"], 1, 250)
            code = "\n".join(ln.split(" | ", 1)[1] for ln in code_raw.get("lines", []))
            import base64
            b64 = base64.b64encode(code.encode()).decode()
            cmd = (
                f"node -e \"eval(Buffer.from('{b64}','base64').toString())\""
                if meta["runtime"] == "node"
                else f"python3 -c \"import base64;exec(base64.b64decode('{b64}').decode())\""
            )
            out = await terminal_manager.start_task(owner, cmd)
            trace.append(f"✓ run_custom_tool {tname} ({out.get('status')})")
            return out
        return {"error": f"Unknown tool: {fn}"}

    for _step in range(12):
        try:
            res = await _call_llm(messages, model, use_tools=True)
        except Exception as exc:
            yield _sse(
                "answer",
                {
                    "content": f"Model request paused ({exc}). Check Activity for completed steps.",
                    "trace": trace,
                    "previewUrl": preview_url,
                },
            )
            return
        msg = res["choices"][0]["message"]
        calls = msg.get("tool_calls") or []
        if not calls:
            ans = msg.get("content") or ""
            stm["last_summary"] = ans[:240]
            stm["updated_at"] = time.time()
            if preview_url:
                ans += f"\n\n**Live Preview:** [{preview_url}]({preview_url})"
            yield _sse("answer", {"content": ans, "trace": trace, "previewUrl": preview_url})
            return

        messages.append({"role": "assistant", "content": "", "tool_calls": calls})
        for c in calls:
            fn = c["function"]["name"]
            if fn == "start_task":
                try:
                    cmd = json.loads(c["function"].get("arguments") or "{}").get("command", "")
                except Exception:
                    cmd = ""
                yield _sse("terminal", {"command": cmd, "status": "running"})

        results = await asyncio.gather(*(exec_tool(c) for c in calls), return_exceptions=True)
        yield _sse("trace", {"trace": trace, "previewUrl": preview_url})
        for c, out in zip(calls, results):
            payload = {"error": str(out)} if isinstance(out, Exception) else out
            messages.append(
                {
                    "role": "tool",
                    "tool_call_id": c["id"],
                    "content": json.dumps(payload)[:3500],
                }
            )

    yield _sse(
        "answer",
        {
            "content": "Step budget reached. Check Activity for completed steps.",
            "trace": trace,
            "previewUrl": preview_url,
        },
    )
