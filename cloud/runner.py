"""Local, private sandbox supervisor. Never start this inside the web app."""

import asyncio
import io
import json
import os
import secrets
import socket
import stat
import sys
import tarfile
from pathlib import Path

LIMIT = 2_200_000
MAX_OUTPUT = 16000
ENGINES = {
    "python": ("python:3.12-alpine", "python", "-B"),
    "node": ("node:24-alpine", "node"),
    "sh": ("python:3.12-alpine", "sh"),
}
slots = asyncio.Semaphore(1)


def archive(payload):
    files = payload["files"]
    engine = payload["engine"]
    entry = payload["entry"]
    if (
        engine not in ENGINES
        or not isinstance(files, dict)
        or not 1 <= len(files) <= 8
        or entry not in files
    ):
        raise ValueError("Invalid run")
    buf = io.BytesIO()
    size = 0
    with tarfile.open(fileobj=buf, mode="w") as tar:
        for name, value in files.items():
            if (
                not isinstance(value, str)
                or not name
                or len(name.encode()) > 240
                or any(c in name for c in "\x00\r\n\\:")
                or any(not p or p.startswith(".") for p in name.split("/"))
            ):
                raise ValueError("Invalid file")
            data = value.encode()
            size += len(data)
            if size > 1_000_000:
                raise ValueError("Limit exceeded")
            t = tarfile.TarInfo(name)
            t.mode = 0o600
            t.size = len(data)
            tar.addfile(t, io.BytesIO(data))
    return buf.getvalue()


async def run(payload):
    data = archive(payload)
    image, *interpreter = ENGINES[payload["engine"]]
    name = "artha-" + secrets.token_hex(10)
    # No environment pass-through, host bind mounts or daemon socket in the child.
    args = [
        "docker",
        "run",
        "--pull=never",
        "--rm",
        "-i",
        "--name",
        name,
        "--network=none",
        "--read-only",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--user=65534:65534",
        "--pids-limit=32",
        "--memory=128m",
        "--cpus=0.5",
        "--log-driver=none",
        "--ulimit",
        "nofile=64:64",
        "--tmpfs",
        "/tmp:rw,noexec,nosuid,nodev,size=16m,mode=1777",
        "--workdir=/tmp",
        "--entrypoint=/bin/sh",
        image,
        "-c",
        'tar xf - && exec timeout -s KILL 8 "$@" </dev/null',
        "run",
        *interpreter,
        "./" + payload["entry"],
    ]
    async with slots:
        proc = await asyncio.create_subprocess_exec(
            *args, stdin=-1, stdout=-1, stderr=-1
        )

        async def collect(pipe):
            out = bytearray()
            while chunk := await pipe.read(4096):
                if len(out) <= MAX_OUTPUT:
                    out.extend(chunk[: MAX_OUTPUT + 1 - len(out)])
            return out[:MAX_OUTPUT].decode(errors="replace"), len(out) > MAX_OUTPUT

        try:
            async with asyncio.timeout(45):
                proc.stdin.write(data)
                proc.stdin.close()
                (out, clipped_out), (err, clipped_err) = await asyncio.gather(
                    collect(proc.stdout), collect(proc.stderr)
                )
                code = await proc.wait()
                if code == 125:
                    raise RuntimeError("Sandbox unavailable")
                return {
                    "exitCode": code,
                    "stdout": out,
                    "stderr": err,
                    "truncated": clipped_out or clipped_err,
                }
        finally:
            if proc.returncode is None:
                proc.kill()
                cleanup = await asyncio.create_subprocess_exec(
                    "docker", "rm", "-f", name, stdout=-3, stderr=-3
                )
                await cleanup.wait()
                await proc.wait()


async def handle(reader, writer):
    try:
        async with asyncio.timeout(50):
            packet = await reader.readline()
            result = await run(json.loads(packet))
    except TimeoutError:
        result = {"error": "Sandbox timed out"}
    except (ValueError, KeyError, TypeError, AttributeError):
        result = {"error": "Invalid sandbox input"}
    except (OSError, RuntimeError):
        result = {"error": "Sandbox unavailable. Check runner and images."}
    try:
        writer.write(json.dumps(result).encode() + b"\n")
        await writer.drain()
    finally:
        writer.close()


async def serve(path):
    target = Path(path)
    if target.exists():
        if not stat.S_ISSOCK(target.lstat().st_mode):
            raise ValueError("Expected socket")
        with socket.socket(socket.AF_UNIX) as probe:
            if probe.connect_ex(path) == 0:
                raise RuntimeError("Already running")
        target.unlink()
    os.umask(0o077)
    server = await asyncio.start_unix_server(handle, path=path, limit=LIMIT)
    os.chmod(path, 0o660)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(serve(sys.argv[1]))
