"""Scrying add-on endpoints for players: the Teammates page (read-only, privacy-filtered).

Needs that player's membership (or the DM scrying them) and the add-on switched on for players. What a teammate
sees comes from app.services.scrying.teammate_view (a whitelist). The DM's side (a player's notifications) is in
app.api.notifications.scrying.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.auth.deps import require_player_view
from app.db import get_session
from app.models import Player
from app.services import addons, scrying

DB = Depends(get_session)


def _on_for_players(cid: int, db: Session = DB) -> None:
    addons.enabled_addon(db, cid, scrying.KEY, for_player=True)


player_router = APIRouter(
    prefix="/api/campaigns/{cid}/as-player/{pid}/teammates",
    dependencies=[Depends(require_player_view), Depends(_on_for_players)],
)


def _player(db: Session, cid: int, pid: int) -> Player:
    p = db.get(Player, pid)
    if p is None or p.campaign_id != cid:
        raise HTTPException(404, "Player not found in this campaign")
    return p


@player_router.get("")
def teammates(cid: int, pid: int, db: Session = DB):
    _player(db, cid, pid)
    return scrying.teammate_list(db, cid, pid)


@player_router.get("/{tid}")
def teammate(cid: int, pid: int, tid: int, db: Session = DB):
    _player(db, cid, pid)
    if tid == pid:
        raise HTTPException(404, "That's your own character: open your sheet instead")
    return scrying.teammate_view(db, _player(db, cid, tid))


@player_router.get("/{tid}/portrait")
def teammate_portrait(cid: int, pid: int, tid: int, db: Session = DB):
    from app.api.dm import portrait_response

    _player(db, cid, pid)
    return portrait_response(_player(db, cid, tid).portrait_file)
