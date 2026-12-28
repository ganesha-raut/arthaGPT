"""Tenant-scoped storage. Paths are keys, never host filesystem paths."""

import os
import re
import time
import uuid
from functools import lru_cache

from fastapi import HTTPException
from sqlalchemy import (
    Column,
    Integer,
    LargeBinary,
    MetaData,
    String,
    Text,
    create_engine,
    event,
    func,
    select,
    text,
)
from sqlalchemy.orm import declarative_base, defer, sessionmaker

supabase_url = os.getenv("SUPABASE_DB_URL", "").strip()
url = supabase_url or os.getenv("DATABASE_URL", "sqlite:///./artha.db")
if supabase_url and not re.match(r"^postgres(?:ql(?:\+psycopg)?)?://", url):
    raise RuntimeError("SUPABASE_DB_URL must be a PostgreSQL connection URI")
private = bool(supabase_url) or os.getenv("ARTHA_PRIVATE_SCHEMA") == "1"
if os.getenv("RENDER") and not url.startswith(
    ("postgres:", "postgresql:", "postgresql+psycopg:")
):
    raise RuntimeError("Render requires a persistent PostgreSQL DATABASE_URL")
url = re.sub("^postgres(ql)?://", "postgresql+psycopg://", url)
engine = create_engine(
    url,
    pool_pre_ping=True,
    connect_args={
        "sslmode": "require",
        "connect_timeout": 12,
        "prepare_threshold": None,
    }
    if supabase_url
    else {},
    **({"pool_size": 3, "max_overflow": 2} if url.startswith("postgres") else {}),
)
DB = sessionmaker(engine, expire_on_commit=False)
Base = declarative_base(metadata=MetaData(schema="artha_private" if private else None))
if private:
    if engine.dialect.name != "postgresql":
        raise RuntimeError("Private schema requires PostgreSQL")

    @event.listens_for(engine, "connect")
    def configure_path(dbapi, _):
        # Use Supabase's session pooler (5432). Never fall back to public tables.
        with dbapi.cursor() as cursor:
            cursor.execute("SET search_path TO artha_private, extensions")
        dbapi.commit()


def uid():
    return uuid.uuid4().hex


def now():
    return int(time.time())


class User(Base):
    __tablename__ = "users"
    id = Column(String, primary_key=True, default=uid)
    name = Column(String, unique=True, nullable=False)
    password = Column(String, nullable=False)


class Session(Base):
    __tablename__ = "sessions"
    token = Column(String, primary_key=True)
    owner = Column(String, nullable=False)
    expires = Column(Integer, nullable=False)


class Entry(Base):
    __tablename__ = "entries"
    owner = Column(String, primary_key=True)
    path = Column(String, primary_key=True)
    kind = Column(String, nullable=False)
    data = Column(LargeBinary)
    blob = Column(String)
    size = Column(Integer, default=0)
    version = Column(String, default=uid)

    def info(self):
        return dict(
            name=self.path.split("/")[-1],
            kind=self.kind,
            version=self.version,
            size=self.size,
        )


class Job(Base):
    __tablename__ = "jobs"
    id = Column(String, primary_key=True, default=uid)
    owner = Column(String, index=True, nullable=False)
    mode = Column(String, nullable=False)
    prompt = Column(Text, nullable=False)
    model = Column(String, nullable=False)
    status = Column(String, default="queued")
    phase = Column(String, default="Waiting for worker")
    result = Column(Text, default="")
    created = Column(Integer, default=now)
    updated = Column(Integer, default=now)

    def info(self):
        return {
            k: getattr(self, k)
            for k in (
                "id",
                "status",
                "phase",
                "mode",
                "model",
                "prompt",
                "result",
                "created",
            )
        }


class Recall(Base):
    __tablename__ = "memories"
    owner = Column(String, primary_key=True)
    name = Column(String, primary_key=True)
    value = Column(Text, nullable=False)


def init():
    if private:
        with engine.begin() as conn:
            if not conn.scalar(
                text("SELECT to_regnamespace('artha_private') IS NOT NULL")
            ):
                conn.execute(text("CREATE SCHEMA artha_private"))
            if not conn.scalar(text("SELECT to_regtype('vector') IS NOT NULL")):
                conn.execute(
                    text("CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions")
                )
            Base.metadata.create_all(conn)
            conn.execute(
                text(
                    "ALTER TABLE artha_private.memories ADD COLUMN IF NOT EXISTS terms vector(256)"
                )
            )
        return
    Base.metadata.create_all(engine)
    if engine.dialect.name == "postgresql":
        with engine.begin() as conn:
            conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
            conn.execute(
                text("ALTER TABLE memories ADD COLUMN IF NOT EXISTS terms vector(256)")
            )


def path_key(path, root=False):
    if path == "" and root:
        return ""
    parts = path.split("/")
    if (
        len(path.encode()) > 1024
        or len(parts) > 32
        or any(
            not s
            or s in (".", "..", ".git")
            or re.search(r"[\\:\x00-\x1f]", s)
            or len(s.encode()) > 255
            for s in parts
        )
    ):
        raise HTTPException(400, "Invalid workspace path")
    return path


@lru_cache
def bucket():
    import boto3

    return boto3.client(
        "s3",
        endpoint_url=os.environ["R2_ENDPOINT"],
        region_name="auto",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
    )


def load(entry):
    if entry.blob:
        return (
            bucket()
            .get_object(Bucket=os.environ["R2_BUCKET"], Key=entry.blob)["Body"]
            .read()
        )
    return entry.data or b""


def children(db, user, path):
    if path:
        e = db.get(Entry, (user, path))
        if not e or e.kind != "directory":
            raise HTTPException(404, "Directory unavailable")
    prefix = path + "/" if path else ""
    rows = db.scalars(
        select(Entry)
        .where(Entry.owner == user, Entry.path.startswith(prefix, autoescape=True))
        .options(defer(Entry.data))
    )
    return [r.info() for r in rows if "/" not in r.path[len(prefix) :]]


def mutate(user, path, op, body, expected):
    path_key(path)
    old = None
    with DB.begin() as db:
        # Serialize quota and directory changes for this account.
        db.get(User, user, with_for_update=True)
        item = db.get(Entry, (user, path))
        parent = path.rpartition("/")[0]
        if parent:
            p = db.get(Entry, (user, parent))
            if not p or p.kind != "directory":
                raise HTTPException(404, "Parent missing")
        if op in ("create", "mkdir"):
            if item:
                raise HTTPException(409, "Name in use")
            if (
                db.scalar(
                    select(func.count()).select_from(Entry).where(Entry.owner == user)
                )
                >= 3000
            ):
                raise HTTPException(413, "Entry limit")
            item = Entry(
                owner=user,
                path=path,
                kind="file" if op == "create" else "directory",
                size=0,
            )
            db.add(item)
        elif not item:
            raise HTTPException(404, "Entry missing")
        elif expected != item.version:
            raise HTTPException(409, "Changed remotely. Refresh first.")
        if op == "delete":
            if item.kind == "directory" and children(db, user, path):
                raise HTTPException(409, "Folder is not empty")
            old = item.blob
            db.delete(item)
            info = {"deleted": True}
        else:
            if op == "write" and item.kind != "file":
                raise HTTPException(409, "Not a file")
            if op != "mkdir":
                total = (
                    db.scalar(select(func.sum(Entry.size)).where(Entry.owner == user))
                    or 0
                )
                if total - item.size + len(body) > int(
                    os.getenv("WORKSPACE_BYTES", 64_000_000)
                ):
                    raise HTTPException(413, "Workspace quota exceeded")
                old = item.blob
                item.size = len(body)
                item.data = body
                if os.getenv("R2_BUCKET") and body:
                    item.blob = user + "/" + uid()
                    bucket().put_object(
                        Bucket=os.environ["R2_BUCKET"], Key=item.blob, Body=body
                    )
                    item.data = None
                else:
                    item.blob = None
            item.version = uid()
            db.flush()
            info = item.info()
    if old:
        try:
            bucket().delete_object(Bucket=os.environ["R2_BUCKET"], Key=old)
        except Exception:
            import logging

            logging.warning("Object cleanup pending")
    return info


def embedding(s):
    # Local feature hashing, no remote embedding API. Token similarity only.
    import hashlib
    import unicodedata

    vals = [0] * 256
    for token in set(
        re.findall(r"[\w\u0900-\u097f]+", unicodedata.normalize("NFKC", s).lower())
    ):
        vals[hashlib.blake2s(token.encode()).digest()[0]] += 1
    return str(vals)
