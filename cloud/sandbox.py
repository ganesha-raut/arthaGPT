import json
import os
import socket
from pathlib import Path


def ready():
    return (
        bool(os.getenv("ARTHA_RUNNER")) and Path(os.environ["ARTHA_RUNNER"]).is_socket()
    )


def execute(engine, entry, files):
    if not ready():
        return {"error": "Isolated runner is offline"}
    payload = json.dumps(
        {"engine": engine, "entry": entry, "files": files}, ensure_ascii=False
    ).encode()
    if len(payload) > 2_000_000:
        return {"error": "Reduce the number or size of files"}
    try:
        with socket.socket(socket.AF_UNIX) as client:
            client.settimeout(55)
            client.connect(os.environ["ARTHA_RUNNER"])
            client.sendall(payload + b"\n")
            with client.makefile("rb") as src:
                return json.loads(src.readline(500000))
    except (OSError, ValueError):
        return {"error": "Isolated runner connection failed"}
