"""Crash safety: atomic writes, deletes only after commit, and consistent backups."""

import sqlite3
from contextlib import closing

from app import backup as bk
from app.models import Campaign
from app.storage import clean_temp_files, delete_after_commit, write_atomic


def test_write_atomic_leaves_no_temp_file(tmp_path):
    p = tmp_path / "a" / "map.png"
    write_atomic(p, b"one")
    write_atomic(p, b"two")
    assert p.read_bytes() == b"two"
    assert [x.name for x in p.parent.iterdir()] == ["map.png"]
    (p.parent / ".tmp-crash.png").write_bytes(b"half")
    assert clean_temp_files(tmp_path) == 1 and not (p.parent / ".tmp-crash.png").exists()


def test_files_are_deleted_only_after_commit(db, tmp_path):
    kept, gone = tmp_path / "kept.png", tmp_path / "gone.png"
    kept.write_bytes(b"x")
    gone.write_bytes(b"x")
    db.add(Campaign(name="Rolled back"))
    delete_after_commit(db, [kept])
    assert kept.exists()
    db.rollback()
    assert kept.exists()  # the database change never happened, so the file must stay
    db.add(Campaign(name="Committed"))
    delete_after_commit(db, [gone])
    assert gone.exists()
    db.commit()
    assert not gone.exists() and kept.exists()


def test_backup_is_consistent_and_rotated(tmp_path, monkeypatch):
    live = tmp_path / "campaign.db"
    with closing(sqlite3.connect(live)) as con, con:
        con.execute("PRAGMA journal_mode=WAL")
        con.execute("CREATE TABLE t (x)")
        con.execute("INSERT INTO t VALUES (1)")
    uploads = tmp_path / "uploads"
    (uploads / "campaign_1").mkdir(parents=True)
    (uploads / "campaign_1" / "map.png").write_bytes(b"png")
    monkeypatch.setattr(bk, "_db_path", lambda: live)
    monkeypatch.setattr(bk, "UPLOAD_DIR", uploads)
    monkeypatch.setattr(bk, "DATA_DIR", tmp_path)
    dest = tmp_path / "backups"
    out = bk.backup(dest, keep=2)
    assert bk.check(out / "campaign.db") == "ok"
    with closing(sqlite3.connect(out / "campaign.db")) as con:
        assert con.execute("SELECT x FROM t").fetchall() == [(1,)]
    assert (out / "uploads" / "campaign_1" / "map.png").read_bytes() == b"png"
    for i in range(3):
        (dest / f"character-tablet-20000101-00000{i}").mkdir()
    bk.backup(dest, keep=2)
    # Backups from before the rename age out first; the two new ones are kept.
    assert not list(dest.glob("character-tablet-*"))
    assert len(list(dest.glob("dragon-tablet-*"))) == 2
    assert not list(dest.glob(".partial-*"))
