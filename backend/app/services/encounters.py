"""Encounter building: the roster (both sides, campaign creatures plus planned compendium creatures), its
difficulty (app.domain.encounter, SRD 5.2.1 › Gameplay Toolbox › Combat Encounter Difficulty), and turning planned
compendium creatures into campaign NPCs when the encounter is played."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app import schemas as S
from app.domain import encounter as rules
from app.models import NPC, Creature, Encounter, Participant, Player, now
from app.services import creature_art, money, npcgen
from app.srd import catalog


def creature_xp(c: Creature) -> int | None:
    if isinstance(c, NPC):
        return catalog.creature_xp(c.statblock_key, c.challenge_rating)
    return None  # a player character has no XP value


def plan_row(entry: dict[str, Any]) -> dict[str, Any]:
    sb = catalog.creatures().get(entry["statblock_key"]) or {}
    t = sb.get("type")
    return {
        **entry,
        "name": sb.get("name") or entry["statblock_key"],
        "cr": npcgen.cr_label(catalog.cr_value(sb.get("challenge_rating"))) if sb else "",
        "type": (t.get("name") if isinstance(t, dict) else t) or "",
        "xp": catalog.creature_xp(entry["statblock_key"]),
    }


def difficulty(friendly: Iterable[Creature], enemies: Iterable[Creature], plan: Iterable[dict[str, Any]]) -> dict:
    friendly = list(friendly)
    levels = [c.level or 1 for c in friendly if isinstance(c, Player)]
    xps: list[int | None] = [creature_xp(c) for c in enemies]
    for p in plan:
        if p.get("side", "enemy") == "enemy":
            xps += [catalog.creature_xp(p["statblock_key"])] * int(p.get("count") or 1)
    allies = sum(1 for c in friendly if not isinstance(c, Player)) + sum(
        int(p.get("count") or 1) for p in plan if p.get("side") == "friendly"
    )
    d = rules.rate(levels, xps)
    return {
        "characters": d.characters,
        "levels": levels,
        "budgets": d.budgets,
        "enemy_xp": d.enemy_xp,
        "rating": d.rating,
        "unknown_xp": d.unknown_xp,
        "allies": allies,
        "source": "SRD 5.2.1 › Gameplay Toolbox › Combat Encounters › Combat Encounter Difficulty",
    }


def of_encounter(e: Encounter) -> dict[str, Any]:
    from app.services.views import side_of

    parts = list(e.participants)
    return difficulty(
        [p.creature for p in parts if side_of(p) == "friendly"],
        [p.creature for p in parts if side_of(p) == "enemy"],
        e.plan or [],
    )


def _creatures(db: Session, cid: int, ids: list[int]) -> list[Creature]:
    out = []
    for i in dict.fromkeys(ids):
        c = db.get(Creature, i)
        if c is None or c.campaign_id != cid:
            raise HTTPException(422, f"creature_id={i} does not exist in this campaign")
        out.append(c)
    return out


def _plan(side: S.EncounterSide, name: str) -> list[dict[str, Any]]:
    merged: dict[str, int] = {}
    for p in side.statblocks:
        if p.statblock_key not in catalog.creatures():
            raise HTTPException(422, f"Unknown stat block {p.statblock_key!r} (is its creature pack installed?)")
        merged[p.statblock_key] = merged.get(p.statblock_key, 0) + p.count
    return [{"statblock_key": k, "count": n, "side": name} for k, n in merged.items()]


def noncombatants(db: Session, cid: int, r: S.EncounterRoster) -> list[Creature]:
    return _creatures(db, cid, r.noncombatant.creature_ids)


def check_roster(db: Session, cid: int, r: S.EncounterRoster) -> tuple[list[Creature], list[Creature], list[dict]]:
    """The fighting sides and the plan (planned noncombatants included, with side "noncombatant")."""
    friendly = _creatures(db, cid, r.friendly.creature_ids)
    enemy = _creatures(db, cid, r.enemy.creature_ids)
    idle = {c.id for c in noncombatants(db, cid, r)}
    f, en = {c.id for c in friendly}, {c.id for c in enemy}
    if f & en or f & idle or en & idle:
        raise HTTPException(422, "A creature can only be on one side")
    return (
        friendly,
        enemy,
        _plan(r.friendly, "friendly") + _plan(r.enemy, "enemy") + _plan(r.noncombatant, "noncombatant"),
    )


def set_roster(db: Session, e: Encounter, r: S.EncounterRoster) -> None:
    """Replace who is in the encounter. Creatures already in it keep their Initiative; their side is updated."""
    friendly, enemy, plan = check_roster(db, e.campaign_id, r)
    wanted = {c.id: "friendly" for c in friendly} | {c.id: "enemy" for c in enemy}
    for p in list(e.participants):
        if p.creature_id not in wanted:
            e.participants.remove(p)
            if e.manual_order:
                e.manual_order = [x for x in e.manual_order if x != p.id] or None
    have = {p.creature_id: p for p in e.participants}
    for crid, side in wanted.items():
        if crid in have:
            have[crid].side = side
        else:
            e.participants.append(Participant(creature_id=crid, side=side))
    e.plan = plan
    e.noncombatant_ids = [c.id for c in noncombatants(db, e.campaign_id, r)]
    e.updated_at = now()


def play(db: Session, e: Encounter) -> None:
    """Turn the planned compendium creatures into campaign NPCs and put them in initiative."""
    if not e.plan:
        return
    missing = sorted({p["statblock_key"] for p in e.plan} - set(catalog.creatures()))
    if missing:
        raise HTTPException(
            422,
            "This encounter uses creatures that no installed creature pack has: "
            + ", ".join(missing)
            + ". Install the pack (Home › Upload content pack) or take them out of the encounter.",
        )
    taken = {c.name for c in db.query(NPC).filter(NPC.campaign_id == e.campaign_id)}
    for entry in e.plan:
        key, count, side = entry["statblock_key"], int(entry.get("count") or 1), entry.get("side", "enemy")
        sb = catalog.creatures()[key]
        n_done = 0
        i = 0
        while n_done < count:
            i += 1
            name = sb["name"] if count == 1 and i == 1 else f"{sb['name']} {i}"
            if name in taken:
                continue
            taken.add(name)
            n = NPC(
                campaign_id=e.campaign_id,
                name=name,
                alignment=sb.get("alignment") or "",
                role=sb["name"],
                disposition={"friendly": "friendly", "enemy": "hostile"}.get(side, "neutral"),
                location_id=e.location_id,
                tags=["encounter"],
                **npcgen.statblock_fields(key),
            )
            db.add(n)
            db.flush()
            n.portrait_file = creature_art.copy_for_npc(db, e.campaign_id, n.id, key)
            money.inventory_container(db, n)
            if side == "noncombatant":
                e.noncombatant_ids = [*(e.noncombatant_ids or []), n.id]
            else:
                e.participants.append(Participant(creature_id=n.id, side=side))
            n_done += 1
    e.plan = []
    e.updated_at = now()


def noncombatant_rows(db: Session, e: Encounter) -> list[dict[str, Any]]:
    out = []
    for i in e.noncombatant_ids or []:
        c = db.get(Creature, i)
        if c is not None:
            out.append(
                {
                    "creature_id": c.id,
                    "name": c.name,
                    "kind": c.kind,
                    "xp": creature_xp(c),
                    "level": c.level if isinstance(c, Player) else None,
                }
            )
    return out
