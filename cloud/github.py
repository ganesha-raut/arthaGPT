"""Public source snapshots. No checkout, hooks, dependency scripts or host paths."""

import io
import os
import re
import stat
import time
import zipfile

import httpx
from fastapi import HTTPException
from sqlalchemy import func, select

from .storage import DB, Entry, User, path_key, uid


def download(repo):
    if not re.fullmatch(r"[A-Za-z0-9-]{1,39}/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}", repo):
        raise HTTPException(400, "Expected GitHub owner/name")
    buf = io.BytesIO()
    deadline = time.monotonic() + 35
    try:
        with httpx.stream(
            "GET",
            f"https://codeload.github.com/{repo}/zip/HEAD",
            timeout=15,
            follow_redirects=False,
            headers={"Accept-Encoding": "identity"},
        ) as r:
            if r.status_code == 404:
                raise HTTPException(404, "Repository private, missing or empty")
            if r.status_code in (403, 429):
                raise HTTPException(429, "GitHub denied or rate limited the request")
            r.raise_for_status()
            for chunk in r.iter_raw(65536):
                if time.monotonic() > deadline:
                    raise HTTPException(504, "GitHub download timed out")
                if buf.tell() + len(chunk) > 24_000_000:
                    raise HTTPException(413, "GitHub ZIP exceeds 24 MB")
                buf.write(chunk)
    except httpx.HTTPError:
        raise HTTPException(502, "GitHub download failed")
    return buf


def snapshot(user, repo):
    buf = download(repo)
    base = "GitHub/" + repo.split("/")[1] + "-" + uid()[:10]
    dirs = {base}
    files = {}
    total = 0
    try:
        with zipfile.ZipFile(buf) as z:
            for item in z.infolist():
                if item.is_dir():
                    continue
                path_key(item.filename)
                if stat.S_ISLNK(item.external_attr >> 16) or item.flag_bits & 1:
                    raise HTTPException(400, "Encrypted or linked entry")
                path = path_key(base + "/" + item.filename.partition("/")[2])
                if path in files:
                    raise HTTPException(400, "Duplicate file")
                total += item.file_size
                if (
                    total > 32_000_000
                    or item.file_size > 16_000_000
                    or len(files) >= 1500
                ):
                    raise HTTPException(
                        413, "Limit 1500 files, 16 MB per file, 32 MB unpacked"
                    )
                files[path] = item
                parent = path.rpartition("/")[0]
                while parent not in dirs:
                    dirs.add(parent)
                    parent = parent.rpartition("/")[0]
            if not files or dirs.intersection(files):
                raise HTTPException(400, "Empty or conflicting snapshot")
            with DB.begin() as db:
                db.get(User, user, with_for_update=True)
                root = db.get(Entry, (user, "GitHub"))
                if root is None:
                    dirs.add("GitHub")
                elif root.kind != "directory" or db.get(Entry, (user, base)):
                    raise HTTPException(409, "Destination in use")
                count, used = db.execute(
                    select(func.count(), func.sum(Entry.size)).where(
                        Entry.owner == user
                    )
                ).one()
                if count + len(files) + len(dirs) > 3000 or (used or 0) + total > int(
                    os.getenv("WORKSPACE_BYTES", "64000000")
                ):
                    raise HTTPException(413, "Workspace quota exceeded")
                db.add_all(Entry(owner=user, path=d, kind="directory") for d in dirs)
                pending = 0
                for path, item in files.items():
                    db.add(
                        Entry(
                            owner=user,
                            path=path,
                            kind="file",
                            data=z.read(item),
                            size=item.file_size,
                        )
                    )
                    pending += item.file_size
                    if pending >= 2_000_000:
                        db.flush()
                        pending = 0
    except (zipfile.BadZipFile, NotImplementedError, EOFError):
        raise HTTPException(400, "Invalid GitHub ZIP")
    return {"installed": base, "files": len(files), "sourceOnly": True}
