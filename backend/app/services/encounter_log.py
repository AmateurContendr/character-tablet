"""Encounter history: a log of what happened in each running encounter, and how everyone stood at the end.

Events are written as the DM (or a player, for their own character) uses the combat actions, but only for
creatures in an encounter that is running. Players see a filtered log (app.services.views.encounter_events_player).
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Creature, Encounter, EncounterEvent, Participant, now


def _hp(c: Creature) -> str:
    return f"{c.current_hp}/{c.max_hp}" + (f" +{c.temp_hp} temp" if c.temp_hp else "")


def running_encounters(db: Session, c: Creature) -> list[Encounter]:
    return list(
        db.scalars(
            select(Encounter)
            .join(Participant)
            .where(Participant.creature_id == c.id, Encounter.status == "active")
            .order_by(Encounter.id)
        )
    )


def log_creature(db: Session, c: Creature, kind: str, amount: int | None = None, detail: str = "") -> None:
    """Record something that happened to a creature, in every running encounter it takes part in."""
    for e in running_encounters(db, c):
        log(db, e, kind, c, amount, detail)


def log(
    db: Session, e: Encounter, kind: str, c: Creature | None = None, amount: int | None = None, detail: str = ""
) -> None:
    db.add(
        EncounterEvent(
            encounter_id=e.id,
            round=e.round,
            kind=kind,
            creature_id=c.id if c else None,
            creature_name=c.name if c else "",
            amount=amount,
            detail=detail[:200],
            hp_after=_hp(c) if c else "",
        )
    )


def start(db: Session, e: Encounter) -> None:
    e.started_at = e.started_at or now()
    e.ended_at = None
    log(db, e, "start")


def end(db: Session, e: Encounter) -> None:
    e.ended_at = now()
    e.summary = summary(e)
    log(db, e, "end")


def summary(e: Encounter) -> list[dict[str, Any]]:
    return [
        {
            "creature_id": p.creature_id,
            "name": p.creature.name,
            "kind": p.creature.kind,
            "current_hp": p.creature.current_hp,
            "max_hp": p.creature.max_hp,
            "conditions": list(p.creature.conditions or []),
            "visible_to_players": p.visible_to_players,
        }
        for p in e.participants
    ]
