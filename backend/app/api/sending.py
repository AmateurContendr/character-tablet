"""Sending stones add-on endpoints. `dm_router` needs the DM of the campaign; `player_router` needs that player's
membership (or the DM previewing). Every route needs the add-on switched on (for players: and shown to them).

Player responses come from app.services.sending.player_view (whitelisted: the player's own stones without where
their partners are, and the messages that player sent or received).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.orm import Session

from app.api.deps import campaign_or_404
from app.auth.deps import require_dm, require_player_view
from app.db import get_session
from app.services import addons
from app.services import sending as S

dm_router = APIRouter(prefix=f"/api/campaigns/{{cid}}/addons/{S.KEY}", dependencies=[Depends(require_dm)])
player_router = APIRouter(
    prefix=f"/api/campaigns/{{cid}}/as-player/{{pid}}/addons/{S.KEY}", dependencies=[Depends(require_player_view)]
)
DB = Depends(get_session)


def _addon(db: Session, cid: int, for_player: bool = False):
    campaign_or_404(db, cid)
    return addons.enabled_addon(db, cid, S.KEY, for_player=for_player)


def _commit(db: Session) -> None:
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise


def _user_id(request: Request) -> int | None:
    user = getattr(request.state, "user", None)
    return user.id if user else None


# ---- DM -------------------------------------------------------------------------------------------------------------


@dm_router.get("")
def dm_view(cid: int, db: Session = DB):
    return S.dm_view(db, cid, _addon(db, cid))


@dm_router.get("/items")
def dm_candidates(cid: int, q: str = Query("", max_length=100), db: Session = DB):
    _addon(db, cid)
    return S.candidates(db, cid, q)


@dm_router.post("/pair", status_code=201)
def dm_pair(cid: int, body: S.PairIn, db: Session = DB):
    _addon(db, cid)
    made = S.make_pair(db, cid, body)
    _commit(db)
    return {"ids": [s.id for s in made]}


@dm_router.post("", status_code=201)
def dm_mark(cid: int, body: S.MarkIn, db: Session = DB):
    _addon(db, cid)
    s = S.mark(db, cid, body.item_id)
    _commit(db)
    return {"id": s.id}


@dm_router.patch("/{sid}")
def dm_edit(cid: int, sid: int, body: S.DmStoneEdit, db: Session = DB):
    a = _addon(db, cid)
    s = S.stone_or_404(db, cid, sid)
    if body.label is not None:
        s.label = body.label.strip()
    if body.note is not None:
        s.note = body.note.strip()
    if body.used_today is not None:
        S.set_used(db, cid, a, s, body.used_today)
    _commit(db)
    return {"ok": True}


@dm_router.delete("/{sid}")
def dm_unmark(cid: int, sid: int, db: Session = DB):
    """The item stays where it is; it just isn't a sending stone any more."""
    _addon(db, cid)
    S.unmark(db, S.stone_or_404(db, cid, sid))
    _commit(db)
    return {"ok": True}


@dm_router.put("/{sid}/link")
def dm_link(cid: int, sid: int, body: S.LinkIn, db: Session = DB):
    _addon(db, cid)
    S.link(db, cid, S.stone_or_404(db, cid, sid), body.partner_id)
    _commit(db)
    return {"ok": True}


@dm_router.delete("/{sid}/link")
def dm_unlink(cid: int, sid: int, db: Session = DB):
    _addon(db, cid)
    S.unlink(db, S.stone_or_404(db, cid, sid))
    _commit(db)
    return {"ok": True}


@dm_router.post("/dawn")
def dm_dawn(cid: int, db: Session = DB):
    a = _addon(db, cid)
    S.dawn(a)
    _commit(db)
    return {"ok": True}


@dm_router.post("/{sid}/send", status_code=201)
def dm_send(cid: int, sid: int, body: S.SendIn, request: Request, db: Session = DB):
    """The DM speaks through a stone no player carries (one in the Vault, at a location, with an NPC…)."""
    a = _addon(db, cid)
    s = S.stone_or_404(db, cid, sid)
    if S._holder(db, s) is not None:
        raise HTTPException(409, "A player carries this stone; they send with it")
    m = S.send(db, cid, a, s, body.text, _user_id(request))
    _commit(db)
    return {"id": m.id}


# ---- Players --------------------------------------------------------------------------------------------------------


def _mine(db: Session, cid: int, pid: int, sid: int):
    s = S.stone_or_404(db, cid, sid)
    if S._holder(db, s) != pid:
        raise HTTPException(404, "Sending stone not found")
    return s


@player_router.get("")
def player_view(cid: int, pid: int, db: Session = DB):
    return S.player_view(db, cid, pid, _addon(db, cid, for_player=True))


@player_router.patch("/{sid}")
def player_edit(cid: int, pid: int, sid: int, body: S.StoneEdit, db: Session = DB):
    _addon(db, cid, for_player=True)
    s = _mine(db, cid, pid, sid)
    if body.label is not None:
        s.label = body.label.strip()
    if body.note is not None:
        s.note = body.note.strip()
    _commit(db)
    return {"ok": True}


@player_router.post("/{sid}/send", status_code=201)
def player_send(cid: int, pid: int, sid: int, body: S.SendIn, request: Request, db: Session = DB):
    a = _addon(db, cid, for_player=True)
    m = S.send(db, cid, a, _mine(db, cid, pid, sid), body.text, _user_id(request))
    _commit(db)
    return {"id": m.id}
