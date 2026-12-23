"""Back up a running server's data safely: `uv run python -m app.backup /path/to/backups`.

Writes `dragon-tablet-YYYYmmdd-HHMMSS/` holding `campaign.db` (made with SQLite's online backup, so it is
consistent even while people are using the app), a copy of `uploads/`, and `content packs` if configured. The
copy is checked with `PRAGMA integrity_check` and only then renamed into place, so a folder that exists is a
complete backup. `--keep N` deletes all but the newest N backups (default 14).

Restore: stop the server, copy `campaign.db` and `uploads/` back into the data folder (CAMPAIGN_DATA_DIR), start.
`uv run python -m app.backup --check` runs an integrity check on the live database.
"""

from __future__ import annotations

import argparse
import shutil
import sqlite3
import sys
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

from app.db import DATA_DIR, DATABASE_URL, UPLOAD_DIR


def _db_path() -> Path:
    if not DATABASE_URL.startswith("sqlite:///"):
        sys.exit("app.backup handles the SQLite database only; back up other databases with their own tools.")
    return Path(DATABASE_URL.removeprefix("sqlite:///"))


def check(db: Path) -> str:
    with closing(sqlite3.connect(f"{db.resolve().as_uri()}?mode=ro", uri=True)) as con:
        return con.execute("PRAGMA integrity_check").fetchone()[0]


def backup(dest_root: Path, keep: int) -> Path:
    src = _db_path()
    if not src.exists():
        sys.exit(f"No database at {src}")
    stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
    final = dest_root / f"dragon-tablet-{stamp}"
    n = 1
    while final.exists():
        n += 1
        final = dest_root / f"dragon-tablet-{stamp}-{n}"
    work = dest_root / f".partial-{stamp}"
    work.mkdir(parents=True)
    try:
        # SQLite's own context manager leaves handles open, preventing a rename on Windows.
        with closing(sqlite3.connect(src)) as live, closing(sqlite3.connect(work / "campaign.db")) as copy:
            live.execute("PRAGMA busy_timeout=10000")
            live.backup(copy, pages=1024)
        result = check(work / "campaign.db")
        if result != "ok":
            raise RuntimeError(f"Backup copy failed its integrity check: {result}")
        if UPLOAD_DIR.is_dir():
            shutil.copytree(UPLOAD_DIR, work / "uploads", ignore=shutil.ignore_patterns(".tmp-*"))
        packs = DATA_DIR / "packs"
        if packs.is_dir():
            shutil.copytree(packs, work / "packs")
        work.rename(final)
    except BaseException:
        shutil.rmtree(work, ignore_errors=True)
        raise
    # Backups made before the rename are called "character-tablet-<stamp>"; they count and age out the same way.
    old = sorted(
        (p for prefix in ("character-tablet-", "dragon-tablet-") for p in dest_root.glob(f"{prefix}*") if p.is_dir()),
        key=lambda p: p.name.split("-tablet-", 1)[1],
    )
    for p in old[:-keep] if keep > 0 else []:
        shutil.rmtree(p, ignore_errors=True)
    return final


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("dest", nargs="?", type=Path, help="folder to write backups into (another disk is best)")
    ap.add_argument("--keep", type=int, default=14, help="how many backups to keep (default 14)")
    ap.add_argument("--check", action="store_true", help="only run an integrity check on the live database")
    a = ap.parse_args(argv)
    if a.check:
        result = check(_db_path())
        print(result)
        sys.exit(0 if result == "ok" else 1)
    if a.dest is None:
        ap.error("give a folder to write the backup into")
    print(backup(a.dest, a.keep))


if __name__ == "__main__":
    main()
