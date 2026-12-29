"""Multi-terminal & background task manager for Artha Cloud OS."""

from __future__ import annotations

import asyncio
import hashlib
import os
import re
import signal
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path

WORKSPACES_ROOT = Path(os.getenv("ARTHA_WORKSPACES_DIR", "/tmp/artha_workspaces"))
MAX_TASKS_PER_OWNER = 12
MAX_LOG_LINES = 250
MAX_OUTPUT_CHARS = 12000

_ANSI_RE = re.compile(r"\x1b\[[0-9;]*[a-zA-Z]|\x1b\][^\x07]*\x07")
_BLOCKED_PATTERNS = [
    re.compile(r"\brm\s+-[a-zA-Z]*r[a-zA-Z]*f?\s+/(?:\s|$|\*)"),
    re.compile(r":\(\)\s*\{\s*:\|\s*:\s*&\s*\}\s*;"),
    re.compile(r"\b(?:mkfs|shutdown|reboot|poweroff|halt)\b"),
    re.compile(r"\bdd\s+if=/dev/(?:zero|random|urandom)\s+of=/dev/"),
]


def _strip_ansi(text: str) -> str:
    return _ANSI_RE.sub("", text)


def _clean_truncate(text: str, limit: int = MAX_OUTPUT_CHARS) -> str:
    if len(text) <= limit:
        return text
    head = int(limit * 0.4)
    tail = limit - head
    omitted = len(text) - limit
    return f"{text[:head]}\n\n... [{omitted} chars omitted] ...\n\n{text[-tail:]}"


def _check_command_safety(cmd: str) -> None:
    for rx in _BLOCKED_PATTERNS:
        if rx.search(cmd):
            raise ValueError("Blocked unsafe system command")


@dataclass
class TerminalTask:
    task_id: str
    owner: str
    command: str
    cwd: str
    is_daemon: bool
    started_at: float
    status: str = "running"  # running | completed | failed | killed
    exit_code: int | None = None
    pid: int | None = None
    logs: deque[str] = field(default_factory=lambda: deque(maxlen=MAX_LOG_LINES))
    process: asyncio.subprocess.Process | None = None
    reader_task: asyncio.Task | None = None


_TASKS: dict[str, dict[str, TerminalTask]] = {}


def _owner_dir(owner: str) -> Path:
    digest = hashlib.sha256(owner.encode()).hexdigest()[:16]
    root = WORKSPACES_ROOT / digest
    root.mkdir(parents=True, exist_ok=True)
    return root


def _safe_cwd(owner: str, rel: str = "") -> Path:
    base = _owner_dir(owner).resolve()
    target = (base / rel).resolve() if rel else base
    if target != base and base not in target.parents:
        raise ValueError("Invalid working directory")
    target.mkdir(parents=True, exist_ok=True)
    return target


def _serialize(task: TerminalTask, include_logs: bool = True) -> dict:
    data = {
        "taskId": task.task_id,
        "command": task.command,
        "cwd": task.cwd,
        "isDaemon": task.is_daemon,
        "status": task.status,
        "exitCode": task.exit_code,
        "pid": task.pid,
        "startedAt": task.started_at,
        "uptimeSec": round(time.time() - task.started_at, 2),
    }
    if include_logs:
        data["logs"] = _clean_truncate("\n".join(task.logs))
    return data


async def _pump_output(task: TerminalTask) -> None:
    proc = task.process
    if not proc:
        return

    async def read_stream(stream: asyncio.StreamReader | None, prefix: str) -> None:
        if not stream:
            return
        while True:
            line = await stream.readline()
            if not line:
                break
            text = _strip_ansi(line.decode("utf-8", errors="replace").rstrip("\r\n"))
            task.logs.append(f"{prefix}{text}" if prefix else text)

    try:
        await asyncio.gather(
            read_stream(proc.stdout, ""),
            read_stream(proc.stderr, "[stderr] "),
        )
        code = await proc.wait()
        task.exit_code = code
        if task.status == "running":
            task.status = "completed" if code == 0 else "failed"
    except asyncio.CancelledError:
        raise
    except Exception as exc:  # noqa: BLE001
        task.logs.append(f"[error] {exc}")
        task.status = "failed"


def _prune_owner_tasks(owner: str) -> None:
    bucket = _TASKS.get(owner)
    if not bucket or len(bucket) < MAX_TASKS_PER_OWNER:
        return
    finished = sorted(
        (t for t in bucket.values() if t.status != "running"),
        key=lambda t: t.started_at,
    )
    for t in finished:
        bucket.pop(t.task_id, None)
        if len(bucket) < MAX_TASKS_PER_OWNER:
            break


async def start_task(
    owner: str,
    command: str,
    cwd: str = "",
    is_daemon: bool = False,
    wait_ms: int = 1500,
) -> dict:
    cmd = (command or "").strip()
    if not cmd or len(cmd) > 2000:
        raise ValueError("Invalid command")
    _check_command_safety(cmd)
    workdir = _safe_cwd(owner, cwd)
    _prune_owner_tasks(owner)

    bucket = _TASKS.setdefault(owner, {})
    running = sum(1 for t in bucket.values() if t.status == "running")
    if running >= 6:
        raise RuntimeError("Too many concurrent terminals running (max 6)")

    task_id = "term-" + uuid.uuid4().hex[:8]
    base_path = os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin")
    venv_bin = workdir / ".venv" / "bin"
    env = {
        "PATH": f"{venv_bin}:{base_path}" if venv_bin.is_dir() else base_path,
        "HOME": str(workdir),
        "TERM": "xterm-256color",
        "LANG": "C.UTF-8",
        "PYTHONUNBUFFERED": "1",
    }
    proc = await asyncio.create_subprocess_shell(
        cmd,
        cwd=str(workdir),
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        env=env,
        start_new_session=True,
    )
    task = TerminalTask(
        task_id=task_id,
        owner=owner,
        command=cmd,
        cwd=cwd or ".",
        is_daemon=is_daemon,
        started_at=time.time(),
        pid=proc.pid,
        process=proc,
    )
    bucket[task_id] = task
    task.reader_task = asyncio.create_task(_pump_output(task))

    if not is_daemon and wait_ms > 0:
        try:
            await asyncio.wait_for(
                asyncio.shield(task.reader_task), timeout=min(wait_ms, 8000) / 1000.0
            )
        except asyncio.TimeoutError:
            pass

    return _serialize(task)


def list_tasks(owner: str) -> list[dict]:
    bucket = _TASKS.get(owner, {})
    return [
        _serialize(t, include_logs=False)
        for t in sorted(bucket.values(), key=lambda x: x.started_at, reverse=True)
    ]


def get_task_status(owner: str, task_id: str) -> dict:
    task = _TASKS.get(owner, {}).get(task_id)
    if not task:
        raise KeyError("Task not found")
    return _serialize(task, include_logs=True)


async def send_input(owner: str, task_id: str, text: str) -> dict:
    task = _TASKS.get(owner, {}).get(task_id)
    if not task or not task.process or task.status != "running":
        raise RuntimeError("Task is not running")
    if not task.process.stdin:
        raise RuntimeError("Task stdin unavailable")
    payload = text if text.endswith("\n") else text + "\n"
    task.process.stdin.write(payload.encode("utf-8"))
    await task.process.stdin.drain()
    await asyncio.sleep(0.15)
    return _serialize(task, include_logs=True)


async def kill_task(owner: str, task_id: str) -> dict:
    task = _TASKS.get(owner, {}).get(task_id)
    if not task:
        raise KeyError("Task not found")
    if task.process and task.status == "running":
        try:
            os.killpg(os.getpgid(task.process.pid), signal.SIGTERM)
        except ProcessLookupError:
            pass
        task.status = "killed"
        try:
            await asyncio.wait_for(task.process.wait(), timeout=2.0)
        except asyncio.TimeoutError:
            try:
                os.killpg(os.getpgid(task.process.pid), signal.SIGKILL)
            except ProcessLookupError:
                pass
    return _serialize(task, include_logs=True)
