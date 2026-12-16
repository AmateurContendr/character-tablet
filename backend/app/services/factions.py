"""The Faction reputation add-on: factions with a rank ladder, and each character's renown, membership and rank.

The system is the DM's own (nothing here is SRD content): every faction, rank title, renown threshold, requirement
and perk is typed in by the DM. The app keeps the numbers and the rules the DM's ladder states:

- A character can join a faction only if they are not its enemy and not a member of a faction it is hostile to
  (either side listing the other as an enemy). Joining gives the first rank.
- Renown goes up and down by the DM's awards, each with a reason in the log.
- The DM promotes and demotes; a promotion needs the renown the next rank asks for. Other requirements (such as
  "formal acceptance from an officer") are the DM's call, so the app shows them but does not check them.
- A character whose renown reaches the next rank's threshold is "ready for promotion".

Player views (`faction_player`) carry whitelisted fields only: no DM notes, no unmet recruiter, no hidden factions,
and only the character's own standing and log.
"""

from __future__ import annotations

import uuid
from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import NPC, Faction, FactionLogEntry, FactionStanding, Player

KEY = "factions"
STATUSES = ("none", "member", "enemy")
MAX_FACTIONS = 100
MAX_RANKS = 30
RENOWN_LIMIT = 1_000_000


class FactionError(ValueError):
    pass


class RankIn(BaseModel):
    id: str = Field(default="", max_length=20)
    title: str = Field(min_length=1, max_length=120)
    renown: int = Field(default=0, ge=-RENOWN_LIMIT, le=RENOWN_LIMIT)
    requirements: str = Field(default="", max_length=4000)
    perks: str = Field(default="", max_length=4000)


class FactionIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    summary: str = Field(default="", max_length=20_000)
    alignment: str = Field(default="", max_length=80)
    values: str = Field(default="", max_length=4000)
    methods: str = Field(default="", max_length=4000)
    recruiter_npc_id: int | None = None
    recruiter_note: str = Field(default="", max_length=300)
    enemy_ids: list[int] = Field(default_factory=list, max_length=MAX_FACTIONS)
    ranks: list[RankIn] = Field(default_factory=list, max_length=MAX_RANKS)
    dm_notes: str = Field(default="", max_length=20_000)
    visible_to_players: bool = False


class FactionImport(FactionIn):
    # Enemies by name: other factions in the same file or already in the campaign.
    enemy_names: list[str] = Field(default_factory=list, max_length=MAX_FACTIONS)


class ImportIn(BaseModel):
    factions: list[FactionImport] = Field(min_length=1, max_length=MAX_FACTIONS)


class RenownIn(BaseModel):
    change: int = Field(ge=-RENOWN_LIMIT, le=RENOWN_LIMIT)
    reason: str = Field(default="", max_length=500)


class StatusIn(BaseModel):
    status: str = Field(pattern="^(none|member|enemy)$")
    reason: str = Field(default="", max_length=500)


class RankChangeIn(BaseModel):
    # +1 promote, -1 demote
    step: int = Field(ge=-1, le=1)
    reason: str = Field(default="", max_length=500)


def apply(db: Session, f: Faction, body: FactionIn) -> None:
    """Copy a faction form onto `f`, checking the recruiter and enemies belong to the same campaign."""
    if body.recruiter_npc_id is not None:
        npc = db.get(NPC, body.recruiter_npc_id)
        if npc is None or npc.campaign_id != f.campaign_id:
            raise FactionError("That recruiter is not an NPC in this campaign")
    enemies = list(dict.fromkeys(i for i in body.enemy_ids if i != f.id))
    if enemies:
        found = set(db.scalars(select(Faction.id).where(Faction.campaign_id == f.campaign_id, Faction.id.in_(enemies))))
        if found != set(enemies):
            raise FactionError("An enemy faction is not in this campaign")
    ranks = []
    for r in body.ranks:
        ranks.append({**r.model_dump(), "id": r.id or uuid.uuid4().hex[:8], "title": r.title.strip()})
    for a, b in zip(ranks, ranks[1:], strict=False):
        if b["renown"] < a["renown"]:
            raise FactionError(f"“{b['title']}” needs less renown than the rank before it")
    f.name = body.name.strip()
    f.summary = body.summary
    f.alignment = body.alignment.strip()
    f.values = body.values
    f.methods = body.methods
    f.recruiter_npc_id = body.recruiter_npc_id
    f.recruiter_note = body.recruiter_note.strip()
    f.enemy_ids = enemies
    f.ranks = ranks
    f.dm_notes = body.dm_notes
    f.visible_to_players = body.visible_to_players


def import_factions(db: Session, cid: int, body: ImportIn) -> list[Faction]:
    """Add factions from a file (a faction with the same name as one already there is updated instead), then link
    enemies by name."""
    existing = {f.name.casefold(): f for f in factions(db, cid)}
    if len(existing | {x.name.strip().casefold(): None for x in body.factions}) > MAX_FACTIONS:
        raise FactionError(f"A campaign can have up to {MAX_FACTIONS} factions")
    made = []
    for x in body.factions:
        f = existing.get(x.name.strip().casefold())
        if f is None:
            f = Faction(campaign_id=cid, name=x.name)
            db.add(f)
            db.flush()
            existing[x.name.strip().casefold()] = f
        apply(db, f, FactionIn(**x.model_dump(exclude={"enemy_ids", "enemy_names"})))
        made.append((f, x))
    for f, x in made:
        unknown = [n for n in x.enemy_names if n.strip().casefold() not in existing]
        if unknown:
            raise FactionError(f"{f.name}: no faction called {', '.join(unknown)}")
        f.enemy_ids = list(dict.fromkeys(existing[n.strip().casefold()].id for n in x.enemy_names))
    return [f for f, _ in made]


def factions(db: Session, cid: int) -> list[Faction]:
    return list(db.scalars(select(Faction).where(Faction.campaign_id == cid).order_by(Faction.name, Faction.id)))


def standing(db: Session, f: Faction, pid: int, create: bool = False) -> FactionStanding | None:
    s = db.scalar(select(FactionStanding).where(FactionStanding.faction_id == f.id, FactionStanding.player_id == pid))
    if s is None and create:
        s = FactionStanding(faction_id=f.id, player_id=pid, renown=0, status="none", rank=None)
        db.add(s)
        db.flush()
    return s


def _log(db: Session, f: Faction, pid: int, kind: str, change: int, text: str, reason: str) -> None:
    db.add(
        FactionLogEntry(
            campaign_id=f.campaign_id,
            faction_id=f.id,
            player_id=pid,
            kind=kind,
            change=change,
            text=text[:300],
            reason=reason.strip()[:500],
        )
    )


def _rank_title(f: Faction, rank: int | None) -> str:
    if rank is None or not (0 <= rank < len(f.ranks or [])):
        return ""
    return f.ranks[rank]["title"]


def hostile(a: Faction, b: Faction) -> bool:
    return b.id in (a.enemy_ids or []) or a.id in (b.enemy_ids or [])


def blockers(db: Session, f: Faction, pid: int) -> list[str]:
    """Why this character can't join `f` (empty: they can)."""
    out = []
    own = standing(db, f, pid)
    if own is not None and own.status == "enemy":
        out.append(f"They are an enemy of {f.name}")
    for other in factions(db, f.campaign_id):
        if other.id == f.id or not hostile(f, other):
            continue
        s = standing(db, other, pid)
        if s is not None and s.status == "member":
            out.append(f"They are a member of {other.name}, an enemy faction")
    return out


def change_renown(db: Session, f: Faction, pid: int, body: RenownIn) -> FactionStanding:
    s = standing(db, f, pid, create=True)
    assert s is not None
    if body.change == 0:
        raise FactionError("Give a renown change other than 0")
    s.renown = max(-RENOWN_LIMIT, min(RENOWN_LIMIT, s.renown + body.change))
    sign = "+" if body.change > 0 else "−"
    _log(db, f, pid, "renown", body.change, f"{sign}{abs(body.change)} renown (now {s.renown})", body.reason)
    return s


def set_status(db: Session, f: Faction, pid: int, body: StatusIn) -> FactionStanding:
    s = standing(db, f, pid, create=True)
    assert s is not None
    if body.status == s.status:
        return s
    if body.status == "member":
        why = blockers(db, f, pid)
        if why:
            raise FactionError("; ".join(why))
        s.rank = 0 if f.ranks else None
        title = _rank_title(f, s.rank)
        text = f"Joined {f.name}" + (f" as {title}" if title else "")
    elif body.status == "enemy":
        s.rank = None
        text = f"Became an enemy of {f.name}"
    else:
        s.rank = None
        text = f"Left {f.name}" if s.status == "member" else f"No longer an enemy of {f.name}"
    s.status = body.status
    _log(db, f, pid, "status", 0, text, body.reason)
    return s


def change_rank(db: Session, f: Faction, pid: int, body: RankChangeIn) -> FactionStanding:
    s = standing(db, f, pid)
    if s is None or s.status != "member" or s.rank is None:
        raise FactionError("Only a member with a rank can be promoted or demoted")
    new = s.rank + body.step
    if body.step == 0 or not (0 <= new < len(f.ranks)):
        raise FactionError("There is no rank that way")
    if body.step > 0 and s.renown < f.ranks[new]["renown"]:
        raise FactionError(f"{f.ranks[new]['title']} needs {f.ranks[new]['renown']} renown")
    s.rank = new
    verb = "Promoted" if body.step > 0 else "Demoted"
    _log(db, f, pid, "rank", body.step, f"{verb} to {f.ranks[new]['title']}", body.reason)
    return s


# --- Views ------------------------------------------------------------------------------------------------------


def _standing_out(f: Faction, s: FactionStanding | None) -> dict[str, Any]:
    renown = s.renown if s else 0
    status = s.status if s else "none"
    rank = s.rank if s and status == "member" else None
    nxt = (rank + 1) if rank is not None and rank + 1 < len(f.ranks or []) else None
    return {
        "renown": renown,
        "status": status,
        "rank": rank,
        "rank_title": _rank_title(f, rank),
        "next_rank": nxt,
        "next_title": _rank_title(f, nxt),
        "next_renown": f.ranks[nxt]["renown"] if nxt is not None else None,
        "ready_for_promotion": nxt is not None and renown >= f.ranks[nxt]["renown"],
    }


def _log_out(e: FactionLogEntry) -> dict[str, Any]:
    return {
        "id": e.id,
        "faction_id": e.faction_id,
        "player_id": e.player_id,
        "kind": e.kind,
        "change": e.change,
        "text": e.text,
        "reason": e.reason,
        "created_at": e.created_at.isoformat() if e.created_at else None,
    }


def _ranks_out(f: Faction) -> list[dict[str, Any]]:
    keys = ("id", "title", "renown", "requirements", "perks")
    return [{k: r.get(k, "") for k in keys} for r in f.ranks or []]


def campaign_players(db: Session, cid: int) -> list[Player]:
    return list(db.scalars(select(Player).where(Player.campaign_id == cid).order_by(Player.name)))


def faction_dm(db: Session, f: Faction, players: list[Player], names: dict[int, str]) -> dict[str, Any]:
    npc = db.get(NPC, f.recruiter_npc_id) if f.recruiter_npc_id else None
    standings = {s.player_id: s for s in db.scalars(select(FactionStanding).where(FactionStanding.faction_id == f.id))}
    return {
        "id": f.id,
        "name": f.name,
        "summary": f.summary,
        "alignment": f.alignment,
        "values": f.values,
        "methods": f.methods,
        "recruiter_npc_id": f.recruiter_npc_id,
        "recruiter_name": npc.name if npc else "",
        "recruiter_note": f.recruiter_note,
        "enemy_ids": list(f.enemy_ids or []),
        "enemies": [names[i] for i in f.enemy_ids or [] if i in names],
        "ranks": _ranks_out(f),
        "dm_notes": f.dm_notes,
        "visible_to_players": f.visible_to_players,
        "standings": [
            {"player_id": p.id, "player_name": p.name, **_standing_out(f, standings.get(p.id))} for p in players
        ],
    }


def dm_view(db: Session, cid: int, settings: dict[str, Any]) -> dict[str, Any]:
    fs = factions(db, cid)
    players = campaign_players(db, cid)
    names = {f.id: f.name for f in fs}
    log = db.scalars(
        select(FactionLogEntry)
        .where(FactionLogEntry.campaign_id == cid)
        .order_by(FactionLogEntry.created_at.desc(), FactionLogEntry.id.desc())
        .limit(100)
    )
    return {
        "title": settings.get("title") or "Factions",
        "factions": [faction_dm(db, f, players, names) for f in fs],
        "players": [{"id": p.id, "name": p.name} for p in players],
        "npcs": [{"id": n.id, "name": n.name} for n in db.scalars(select(NPC).where(NPC.campaign_id == cid))],
        "log": [_log_out(e) for e in log],
    }


def faction_player(db: Session, f: Faction, pid: int, visible: dict[int, str]) -> dict[str, Any]:
    """What a player sees of a faction the DM has shown. Whitelisted fields only."""
    npc = db.get(NPC, f.recruiter_npc_id) if f.recruiter_npc_id else None
    return {
        "id": f.id,
        "name": f.name,
        "summary": f.summary,
        "alignment": f.alignment,
        "values": f.values,
        "methods": f.methods,
        "recruiter_name": npc.name if npc is not None and npc.revealed else "",
        "recruiter_note": f.recruiter_note,
        "enemies": [visible[i] for i in f.enemy_ids or [] if i in visible],
        "ranks": _ranks_out(f),
        "standing": _standing_out(f, standing(db, f, pid)),
    }


def player_view(db: Session, cid: int, pid: int, settings: dict[str, Any]) -> dict[str, Any]:
    shown = [f for f in factions(db, cid) if f.visible_to_players]
    visible = {f.id: f.name for f in shown}
    ids = list(visible)
    log = (
        db.scalars(
            select(FactionLogEntry)
            .where(FactionLogEntry.player_id == pid, FactionLogEntry.faction_id.in_(ids))
            .order_by(FactionLogEntry.created_at.desc(), FactionLogEntry.id.desc())
            .limit(100)
        )
        if ids
        else []
    )
    return {
        "title": settings.get("title") or "Factions",
        "factions": [faction_player(db, f, pid, visible) for f in shown],
        "log": [_log_out(e) for e in log],
    }
