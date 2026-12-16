"""Faction reputation add-on endpoints. `dm_router` needs the DM of the campaign; `player_router` needs that player's
membership (or the DM previewing). Every route needs the add-on switched on (for players: and shown to them).

Player responses come from app.services.factions.player_view (whitelisted fields: no DM notes, no hidden factions,
no unmet recruiter, only the character's own standing and log).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import campaign_or_404
from app.auth.deps import require_dm, require_player_view
from app.db import get_session
from app.models import Faction, FactionStanding, Player
from app.services import addons, notify, tabletfiles
from app.services import factions as F

dm_router = APIRouter(prefix="/api/campaigns/{cid}", dependencies=[Depends(require_dm)])
player_router = APIRouter(prefix="/api/campaigns/{cid}/as-player/{pid}", dependencies=[Depends(require_player_view)])
DB = Depends(get_session)


def _commit(db: Session) -> None:
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise


def _settings(db: Session, cid: int, for_player: bool = False) -> dict:
    campaign_or_404(db, cid)
    return addons.enabled_addon(db, cid, F.KEY, for_player=for_player).settings or {}


def _faction(db: Session, cid: int, fid: int) -> Faction:
    _settings(db, cid)
    f = db.get(Faction, fid)
    if f is None or f.campaign_id != cid:
        raise HTTPException(404, "Faction not found")
    return f


def _player(db: Session, cid: int, pid: int) -> Player:
    p = db.get(Player, pid)
    if p is None or p.campaign_id != cid:
        raise HTTPException(404, "Character not found")
    return p


def _tell(db: Session, f: Faction, pid: int, text: str) -> None:
    if f.visible_to_players:
        notify.to_players(db, f.campaign_id, [pid], "addon", text, f"addons/{F.KEY}")


@dm_router.get("/addons/factions")
def dm_view(cid: int, db: Session = DB):
    return F.dm_view(db, cid, _settings(db, cid))


@dm_router.post("/factions", status_code=201)
def create(cid: int, body: F.FactionIn, db: Session = DB):
    _settings(db, cid)
    if len(F.factions(db, cid)) >= F.MAX_FACTIONS:
        raise HTTPException(409, f"A campaign can have up to {F.MAX_FACTIONS} factions")
    f = Faction(campaign_id=cid, name=body.name)
    db.add(f)
    db.flush()
    try:
        F.apply(db, f, body)
    except F.FactionError as e:
        db.rollback()
        raise HTTPException(422, str(e)) from e
    _commit(db)
    return {"id": f.id}


@dm_router.post("/factions/import")
def import_file(cid: int, body: F.ImportIn, db: Session = DB):
    _settings(db, cid)
    try:
        made = F.import_factions(db, cid, body)
    except F.FactionError as e:
        db.rollback()
        raise HTTPException(422, str(e)) from e
    _commit(db)
    return {"imported": len(made)}


@dm_router.post("/factions/from-pack")
def import_from_pack(cid: int, body: tabletfiles.FromPackIn, db: Session = DB):
    """Add (or update, by name) the factions of a loaded content pack."""
    _settings(db, cid)
    _, pack = tabletfiles.pack_source(body.pack)
    if not pack.factions:
        raise HTTPException(422, "That content pack has no factions")
    try:
        made = F.import_factions(db, cid, F.ImportIn.model_validate({"factions": pack.factions}))
    except F.FactionError as e:
        db.rollback()
        raise HTTPException(422, str(e)) from e
    _commit(db)
    return {"imported": len(made)}


@dm_router.put("/factions/{fid}")
def update(cid: int, fid: int, body: F.FactionIn, db: Session = DB):
    f = _faction(db, cid, fid)
    old = {r["id"]: i for i, r in enumerate(f.ranks or [])}
    try:
        F.apply(db, f, body)
    except F.FactionError as e:
        db.rollback()
        raise HTTPException(422, str(e)) from e
    # Keep each member on the same rank (by id) when the ladder is reordered; a removed rank drops them to the
    # highest rank they still qualify for.
    new = {r["id"]: i for i, r in enumerate(f.ranks)}
    for s in db.scalars(select(FactionStanding).where(FactionStanding.faction_id == f.id)):
        if s.status != "member":
            continue
        rid = next((k for k, v in old.items() if v == s.rank), None)
        if rid in new:
            s.rank = new[rid]
        else:
            fits = [i for i, r in enumerate(f.ranks) if r["renown"] <= s.renown]
            s.rank = fits[-1] if fits else (0 if f.ranks else None)
    _commit(db)
    return {"ok": True}


@dm_router.delete("/factions/{fid}")
def delete(cid: int, fid: int, db: Session = DB):
    f = _faction(db, cid, fid)
    for other in F.factions(db, cid):
        if fid in (other.enemy_ids or []):
            other.enemy_ids = [i for i in other.enemy_ids if i != fid]
    db.delete(f)
    _commit(db)
    return {"ok": True}


@dm_router.post("/factions/{fid}/players/{pid}/renown")
def renown(cid: int, fid: int, pid: int, body: F.RenownIn, db: Session = DB):
    f = _faction(db, cid, fid)
    p = _player(db, cid, pid)
    try:
        s = F.change_renown(db, f, p.id, body)
    except F.FactionError as e:
        raise HTTPException(422, str(e)) from e
    sign = "+" if body.change > 0 else "−"
    _tell(db, f, p.id, f"{f.name}: {sign}{abs(body.change)} renown" + (f" ({body.reason})" if body.reason else ""))
    _commit(db)
    return {"renown": s.renown}


@dm_router.post("/factions/{fid}/players/{pid}/status")
def status(cid: int, fid: int, pid: int, body: F.StatusIn, db: Session = DB):
    f = _faction(db, cid, fid)
    p = _player(db, cid, pid)
    try:
        s = F.set_status(db, f, p.id, body)
    except F.FactionError as e:
        db.rollback()
        raise HTTPException(409, str(e)) from e
    _tell(
        db,
        f,
        p.id,
        {"member": f"You joined {f.name}", "enemy": f"{f.name} sees you as an enemy"}.get(
            s.status, f"Your standing with {f.name} changed"
        ),
    )
    _commit(db)
    return {"status": s.status}


@dm_router.post("/factions/{fid}/players/{pid}/rank")
def rank(cid: int, fid: int, pid: int, body: F.RankChangeIn, db: Session = DB):
    f = _faction(db, cid, fid)
    p = _player(db, cid, pid)
    try:
        s = F.change_rank(db, f, p.id, body)
    except F.FactionError as e:
        raise HTTPException(409, str(e)) from e
    title = f.ranks[s.rank]["title"]
    _tell(db, f, p.id, f"{f.name}: {'promoted' if body.step > 0 else 'demoted'} to {title}")
    _commit(db)
    return {"rank": s.rank, "rank_title": title}


@player_router.get("/addons/factions")
def player_view(cid: int, pid: int, db: Session = DB):
    return F.player_view(db, cid, pid, _settings(db, cid, for_player=True))
