"""Notifications: your own (the profile menu and Notification History), and, for a DM, a player's notifications in
this campaign (Scrying), which the DM can delete."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.auth.deps import current_user, require_dm
from app.db import get_session
from app.models import Campaign, Creature, Notification, Player, User, now
from app.services import notify

router = APIRouter(prefix="/api/notifications", tags=["notifications"], dependencies=[Depends(current_user)])


def _scrying_on(cid: int, db: Session = Depends(get_session)) -> None:
    from app.services import addons
    from app.services import scrying as scrying_service

    addons.enabled_addon(db, cid, scrying_service.KEY)


# DM only: Scrying (the DM's look at what a player sees), while the Scrying add-on is on.
scrying = APIRouter(
    prefix="/api/campaigns/{cid}/scrying",
    tags=["notifications"],
    dependencies=[Depends(require_dm), Depends(_scrying_on)],
)


def _out(n: Notification, names: dict[int, str]) -> dict:
    return {
        "id": n.id,
        "kind": n.kind,
        "text": n.text,
        "link": n.link,
        "campaign_id": n.campaign_id,
        "campaign_name": names.get(n.campaign_id or 0, ""),
        "created_at": n.created_at,
        "read": n.read_at is not None,
    }


def _page(db: Session, where: list, limit: int, before: int | None) -> dict:
    """Newest first, `limit` at a time; `before` (an id) gives the next older page."""
    q = select(Notification).where(*where)
    if before:
        q = q.where(Notification.id < before)
    rows = db.scalars(q.order_by(Notification.id.desc()).limit(limit + 1)).all()
    more = len(rows) > limit
    rows = rows[:limit]
    names = dict(
        db.execute(select(Campaign.id, Campaign.name).where(Campaign.id.in_({n.campaign_id for n in rows}))).all()
    )
    unread = db.scalar(select(func.count()).select_from(Notification).where(*where, Notification.read_at.is_(None)))
    total = db.scalar(select(func.count()).select_from(Notification).where(*where))
    return {"unread": unread or 0, "total": total or 0, "more": more, "items": [_out(n, names) for n in rows]}


@router.get("")
def list_notifications(
    limit: int = Query(100, ge=1, le=500),
    before: int | None = None,
    user: User = Depends(current_user),
    db: Session = Depends(get_session),
):
    return _page(db, [Notification.user_id == user.id], limit, before)


@router.post("/read-all", status_code=204)
def read_all(user: User = Depends(current_user), db: Session = Depends(get_session)):
    db.execute(
        update(Notification)
        .where(Notification.user_id == user.id, Notification.read_at.is_(None))
        .values(read_at=now())
    )
    db.commit()


def _mine(db: Session, nid: int, user: User) -> Notification:
    n = db.get(Notification, nid)
    if n is None or n.user_id != user.id:
        raise HTTPException(404, "Not found")
    return n


@router.post("/{nid}/read", status_code=204)
def read_one(nid: int, user: User = Depends(current_user), db: Session = Depends(get_session)):
    n = _mine(db, nid, user)
    n.read_at = n.read_at or now()
    db.commit()


@router.delete("/{nid}", status_code=204)
def dismiss(nid: int, user: User = Depends(current_user), db: Session = Depends(get_session)):
    db.delete(_mine(db, nid, user))
    db.commit()


def _player_users(db: Session, cid: int, pid: int) -> list[int]:
    p = db.get(Creature, pid)
    if not isinstance(p, Player) or p.campaign_id != cid:
        raise HTTPException(404, "Player not found")
    return notify.users_of_player(db, cid, pid)


@scrying.get("/players/{pid}/notifications")
def player_notifications(
    cid: int,
    pid: int,
    limit: int = Query(100, ge=1, le=500),
    before: int | None = None,
    db: Session = Depends(get_session),
):
    """What this character's player has been told in this campaign (never their other campaigns)."""
    users = _player_users(db, cid, pid)
    return _page(db, [Notification.user_id.in_(users), Notification.campaign_id == cid], limit, before)


@scrying.delete("/players/{pid}/notifications/{nid}", status_code=204)
def delete_player_notification(cid: int, pid: int, nid: int, db: Session = Depends(get_session)):
    users = _player_users(db, cid, pid)
    n = db.get(Notification, nid)
    if n is None or n.campaign_id != cid or n.user_id not in users:
        raise HTTPException(404, "Not found")
    db.delete(n)
    db.commit()
