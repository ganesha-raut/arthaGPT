import asyncio
import json
import os
import subprocess
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import HTTPException
from fastapi.responses import StreamingResponse

ADAPTER = str(Path(__file__).with_name("adapter.mjs"))


def env():
    return {
        key: os.environ[key]
        for key in (
            "PATH",
            "ARTHA_API_KEY",
            "GROQ_API_KEY",
            "IMAGE_API_URL",
            "CREW_REVIEW_TOKEN",
            "CREW_REVIEW_URL",
            "NODE_EXTRA_CA_CERTS",
            "NODE_USE_ENV_PROXY",
            "HTTPS_PROXY",
            "SSL_CERT_FILE",
            "NO_PROXY",
        )
        if key in os.environ
    }


def packet(op, data, method="POST", query=None):
    return json.dumps(dict(op=op, data=data, method=method, query=query or {})).encode()


def call(op, data):
    result = subprocess.run(
        ["node", ADAPTER],
        input=packet(op, data),
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        timeout=85,
        env=env(),
        check=True,
    )
    meta, body = result.stdout.split(b"\n", 1)
    status, _ = json.loads(meta)
    if status >= 400:
        raise ValueError(f"{op} HTTP {status}")
    return json.loads(body)


slots = asyncio.Semaphore(3)


@asynccontextmanager
async def open_bridge(payload):
    async with slots:
        proc = await asyncio.create_subprocess_exec(
            "node", ADAPTER, stdin=-1, stdout=-1, stderr=subprocess.DEVNULL, env=env()
        )
        try:
            async with asyncio.timeout(180):
                proc.stdin.write(payload)
                await proc.stdin.drain()
                proc.stdin.close()
                yield proc.stdout
        finally:
            if proc.returncode is None:
                try:
                    proc.kill()
                except ProcessLookupError:
                    pass
            await proc.wait()


class AdapterResponse(StreamingResponse):
    def __init__(self, payload):
        self.payload = payload
        super().__init__(iter(()))

    async def __call__(self, scope, receive, send):
        async with open_bridge(self.payload) as stream:
            header = await stream.readline()
            if not header:
                raise HTTPException(502, "Adapter unavailable")
            status, mime = json.loads(header)

            async def body():
                while chunk := await stream.read(32768):
                    yield chunk

            await StreamingResponse(
                body(),
                status_code=status,
                headers={
                    "Content-Type": mime,
                    "Cache-Control": "no-store",
                    "X-Accel-Buffering": "no",
                },
            )(scope, receive, send)
