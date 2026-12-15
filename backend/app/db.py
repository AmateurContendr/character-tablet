"""Database engine and session. SQLite via SQLAlchemy 2.x."""

from __future__ import annotations

import os
from collections.abc import Iterator
from pathlib import Path

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app import envfile

envfile.load()
BACKEND_DIR = envfile.BACKEND_DIR
DATA_DIR = Path(os.environ.get("CAMPAIGN_DATA_DIR", BACKEND_DIR / "var"))
UPLOAD_DIR = DATA_DIR / "uploads"
DATABASE_URL = os.environ.get("CAMPAIGN_DB_URL", f"sqlite:///{DATA_DIR / 'campaign.db'}")


class Base(DeclarativeBase):
    pass


def make_engine(url: str = DATABASE_URL):
    if url.startswith("sqlite:///") and ":memory:" not in url:
        Path(url.removeprefix("sqlite:///")).parent.mkdir(parents=True, exist_ok=True)
    kwargs = {"connect_args": {"check_same_thread": False}} if url.startswith("sqlite") else {}
    if url == "sqlite://" or ":memory:" in url:
        from sqlalchemy.pool import StaticPool

        kwargs["poolclass"] = StaticPool
    engine = create_engine(url, **kwargs)
    if url.startswith("sqlite"):

        @event.listens_for(engine, "connect")
        def _fk_on(dbapi_conn, _):  # pragma: no cover - driver hook
            cur = dbapi_conn.cursor()
            cur.execute("PRAGMA foreign_keys=ON")
            cur.close()

    return engine


engine = make_engine()
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_session() -> Iterator[Session]:
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


def init_db(bind=None) -> None:
    from app import models  # noqa: F401  (register tables)
    from app.migrate import add_missing_columns, move_map_images, upgrade_srd_keys

    Base.metadata.create_all(bind=bind or engine)
    add_missing_columns(bind or engine)

    with Session(bind or engine) as s:
        if upgrade_srd_keys(s) + move_map_images(s):
            s.commit()
