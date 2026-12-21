"""Chronological player notes. Legacy notes have no timestamp, so preserve them without inventing one."""

from datetime import UTC

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Player, PlayerNoteEntry, now


def _entries(db: Session, p: Player) -> list[PlayerNoteEntry]:
    return list(db.scalars(select(PlayerNoteEntry).where(
        PlayerNoteEntry.player_id == p.id, PlayerNoteEntry.campaign_id == p.campaign_id,
    ).order_by(PlayerNoteEntry.id)))


def _legacy(p: Player, rows: list[PlayerNoteEntry]) -> list[PlayerNoteEntry]:
    result = []
    for kind, body, private in (("player_note", p.notes, False), ("dm_note", p.dm_notes, True)):
        if body and body.strip() and not any(r.kind == kind for r in rows):
            result.append(PlayerNoteEntry(
                campaign_id=p.campaign_id, player_id=p.id, kind=kind, body=body, dm_only=private, created_at=None,
            ))
    return result


def list_entries(db: Session, p: Player, dm: bool = False) -> list[dict]:
    rows = _entries(db, p)
    return [
        {"id": r.id, "kind": r.kind, "body": r.body, "created_at": r.created_at, "dm_only": r.dm_only}
        for r in _legacy(p, rows) + rows if dm or not r.dm_only
    ]


def add(db: Session, p: Player, kind: str, body: str, *, dm_only: bool = False) -> None:
    db.add_all(_legacy(p, _entries(db, p)))
    db.add(PlayerNoteEntry(
        campaign_id=p.campaign_id, player_id=p.id, kind=kind, body=body.strip(),
        dm_only=dm_only, created_at=now(),
    ))
    db.flush()

def export_entries(db: Session, p: Player, dm: bool = False) -> list[dict]:
    result = []
    for entry in list_entries(db, p, dm):
        created = entry["created_at"]
        if created is not None:
            created = created.replace(tzinfo=UTC) if created.tzinfo is None else created.astimezone(UTC)
        result.append({
            "kind": entry["kind"], "body": entry["body"], "dm_only": entry["dm_only"],
            "created_at": created.isoformat() if created is not None else None,
        })
    return result
