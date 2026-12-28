"""Run fixed native programs with user data on stdin, never user-supplied host code."""

import shlex
import shutil
import subprocess
import sys
import tempfile

from fastapi import HTTPException
from sqlalchemy import select

from . import sandbox
from .storage import DB, Entry, load, path_key


def execute(owner, command, files, approved=False):
    if not isinstance(files, list) or len(files) > 8:
        raise HTTPException(400, "Select up to eight files")
    text = {}
    with DB() as db:
        paths = [path_key(f) for f in files]
        rows = db.scalars(
            select(Entry).where(
                Entry.owner == owner, Entry.path.in_(paths), Entry.size <= 512000
            )
        )
        selected = {row.path: row for row in rows}
        for f in paths:
            entry = selected.get(f)
            if not entry or entry.kind != "file" or entry.size > 512000:
                raise HTTPException(400, "Select small text files")
            text[f] = load(entry)
    # Only literal, selected paths are bound to stdin. No shell, plugins, inherited credentials or host paths.
    try:
        tokens = shlex.split(command)
    except ValueError:
        tokens = []
    if not tokens or tokens[-1] not in text:
        raise HTTPException(
            422, "Select the input file and use its relative path as the last argument"
        )
    entrypoint = tokens.pop()
    if len(tokens) == 1 and tokens[0] in ("python", "python3", "node", "sh"):
        if not approved:
            raise HTTPException(403, "Run requires approval")
        try:
            sources = {k: v.decode("utf-8") for k, v in text.items()}
        except UnicodeError:
            raise HTTPException(422, "Select UTF-8 files")
        return sandbox.execute(
            "python" if tokens[0] == "python3" else tokens[0], entrypoint, sources
        )
    data = text[entrypoint]
    if any(chr(0) in t for t in tokens):
        raise HTTPException(422, "Invalid command")
    allowed = {
        ("wc", "-l"): ["wc", "-l"],
        ("wc", "-w"): ["wc", "-w"],
        ("sort",): ["sort"],
        ("uniq",): ["uniq"],
        ("head",): ["head"],
        ("tail",): ["tail"],
        ("cat",): ["cat"],
        ("python", "-m", "py_compile"): [
            sys.executable,
            "-I",
            "-S",
            "-c",
            "import sys; compile(sys.stdin.buffer.read(), '<workspace>', 'exec'); print('Python syntax OK')",
        ],
        ("node", "--check"): [shutil.which("node") or "node", "--check", "-"],
    }
    argv = allowed.get(tuple(tokens))
    if len(tokens) == 3 and tokens[:2] == ["grep", "-F"]:
        argv = ["grep", "-nF", "--", tokens[2]]
    if not argv:
        raise HTTPException(422, "Unsupported native command")
    with tempfile.TemporaryDirectory() as cwd:
        try:
            r = subprocess.run(
                argv,
                check=False,
                input=data,
                capture_output=True,
                cwd=cwd,
                env={"PATH": "/usr/local/bin:/usr/bin:/bin", "LANG": "C.UTF-8"},
                timeout=5,
            )
        except FileNotFoundError:
            raise HTTPException(503, "Requested tool is not installed")
        except subprocess.TimeoutExpired:
            raise HTTPException(408, "Command timed out")
    return {
        "stdout": r.stdout[:2300].decode(errors="replace"),
        "stderr": r.stderr[:600].decode(errors="replace"),
        "exitCode": r.returncode,
    }
