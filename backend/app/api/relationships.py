"""Relationship map add-on endpoints. `dm_router` needs the DM of the campaign; `player_router` needs that player's
membership (or the DM previewing). Every route needs the add-on switched on (for players: and shown to them).

Player responses come from app.services.relationships.player_view (whitelisted fields: no DM notes, no secret links,
no unmet NPCs, no hidden factions).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import campaign_or_404
from app.auth.deps import require_dm, require_player_view
from app.db import get_session
from app.models import CampaignAddon, Relationship
from app.services import addons
from app.services import relationships as R

dm_router = APIRouter(prefix="/api/campaigns/{cid}", dependencies=[Depends(require_dm)])
player_router = APIRouter(prefix="/api/campaigns/{cid}/as-player/{pid}", dependencies=[Depends(require_player_view)])
DB = Depends(get_session)
BASE = "/addons/relationships"


def _commit(db: Session) -> None:
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise


def _addon(db: Session, cid: int, for_player: bool = False) -> CampaignAddon:
    campaign_or_404(db, cid)
    return addons.enabled_addon(db, cid, R.KEY, for_player=for_player)


def _link(db: Session, cid: int, lid: int) -> Relationship:
    r = db.get(Relationship, lid)
    if r is None or r.campaign_id != cid:
        raise HTTPException(404, "Link not found")
    return r


class RefIn(BaseModel):
    ref: str = Field(pattern=R.REF)


@dm_router.get(BASE)
def dm_view(cid: int, db: Session = DB):
    return R.dm_view(db, _addon(db, cid))


@dm_router.post(f"{BASE}/place")
def place(cid: int, body: R.PlaceIn, db: Session = DB):
    a = _addon(db, cid)
    try:
        R.place(a, body.refs, R.ends(db, cid))
    except R.MapError as e:
        raise HTTPException(422, str(e)) from e
    _commit(db)
    return {"ok": True}


@dm_router.put(f"{BASE}/positions")
def move(cid: int, body: R.PositionsIn, db: Session = DB):
    a = _addon(db, cid)
    try:
        R.move(a, body, R.ends(db, cid))
    except R.MapError as e:
        raise HTTPException(422, str(e)) from e
    _commit(db)
    return {"ok": True}


@dm_router.post(f"{BASE}/remove")
def unplace(cid: int, body: RefIn, db: Session = DB):
    R.unplace(db, _addon(db, cid), body.ref)
    _commit(db)
    return {"ok": True}


@dm_router.post(f"{BASE}/links", status_code=201)
def create(cid: int, body: R.LinkIn, db: Session = DB):
    a = _addon(db, cid)
    known = R.ends(db, cid)
    if len(R.links(db, cid)) >= R.MAX_LINKS:
        raise HTTPException(409, f"A map can have up to {R.MAX_LINKS} links")
    r = Relationship(campaign_id=cid)
    try:
        R.apply(r, body, known)
        R.place(a, [body.a_ref, body.b_ref], known)
    except R.MapError as e:
        raise HTTPException(422, str(e)) from e
    db.add(r)
    _commit(db)
    return {"id": r.id}


@dm_router.put(f"{BASE}/links/{{lid}}")
def update(cid: int, lid: int, body: R.LinkIn, db: Session = DB):
    a = _addon(db, cid)
    r = _link(db, cid, lid)
    known = R.ends(db, cid)
    try:
        R.apply(r, body, known)
        R.place(a, [body.a_ref, body.b_ref], known)
    except R.MapError as e:
        db.rollback()
        raise HTTPException(422, str(e)) from e
    _commit(db)
    return {"ok": True}


@dm_router.delete(f"{BASE}/links/{{lid}}")
def delete(cid: int, lid: int, db: Session = DB):
    _addon(db, cid)
    db.delete(_link(db, cid, lid))
    _commit(db)
    return {"ok": True}


@player_router.get(BASE)
def player_view(cid: int, pid: int, db: Session = DB):
    return R.player_view(db, _addon(db, cid, for_player=True))
