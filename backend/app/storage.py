"""Crash-safe file storage for uploads (maps, portraits, add-on images).

Power can fail at any moment. Two rules keep the files and the database in agreement:

1. A file is written whole or not at all: the bytes go to a temporary file in the same folder, are flushed to
   the disk (fsync), and only then renamed over the final name (an atomic step on POSIX and Windows); the folder
   is fsynced so the rename itself survives a power cut.
2. A file the database stops pointing at is deleted only after the database change is committed
   (`delete_after_commit`). A crash before the commit leaves the old file in place, still referenced; a crash
   after it leaves at worst an unreferenced file, never a reference to a missing one.
"""

from __future__ import annotations

import os
import tempfile
from collections.abc import Iterable
from pathlib import Path

from sqlalchemy import event
from sqlalchemy.orm import Session

_PENDING = "ct_delete_after_commit"


def _fsync_dir(folder: Path) -> None:
    if os.name == "nt":  # Windows cannot open a folder for fsync; NTFS journals the rename itself.
        return
    fd = os.open(folder, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def write_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".tmp-", suffix=path.suffix)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise
    _fsync_dir(path.parent)


def delete_after_commit(session: Session | None, paths: Iterable[Path | None]) -> None:
    """Delete these files once the session commits; keep them if it rolls back. Without a session (no database
    change involved) they are deleted now."""
    files = [p for p in paths if p is not None]
    if not files:
        return
    if session is None:
        for p in files:
            p.unlink(missing_ok=True)
        return
    pending: list[Path] | None = session.info.get(_PENDING)
    if pending is None:
        pending = session.info[_PENDING] = []

        def _done(s: Session) -> None:
            for p in s.info.pop(_PENDING, []):
                p.unlink(missing_ok=True)
            event.remove(session, "after_rollback", _undo)

        def _undo(s: Session) -> None:
            s.info.pop(_PENDING, None)
            event.remove(session, "after_commit", _done)

        event.listen(session, "after_commit", _done, once=True)
        event.listen(session, "after_rollback", _undo, once=True)
    pending.extend(files)


def clean_temp_files(root: Path) -> int:
    """Remove half-written temporary files left by a crash during a write (run at start-up)."""
    n = 0
    if root.is_dir():
        for p in root.rglob(".tmp-*"):
            p.unlink(missing_ok=True)
            n += 1
    return n
