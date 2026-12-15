"""Your notifications (the bell): only ever your own."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.auth.deps import current_user
from app.db import get_session
from app.models import Campaign, Notification, User, now

router = APIRouter(prefix="/api/notifications", tags=["notifications"], dependencies=[Depends(current_user)])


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


@router.get("")
def list_notifications(user: User = Depends(current_user), db: Session = Depends(get_session)):
    rows = db.scalars(
        select(Notification).where(Notification.user_id == user.id).order_by(Notification.id.desc()).limit(100)
    ).all()
    names = dict(
        db.execute(select(Campaign.id, Campaign.name).where(Campaign.id.in_({n.campaign_id for n in rows}))).all()
    )
    unread = db.scalar(
        select(func.count())
        .select_from(Notification)
        .where(Notification.user_id == user.id, Notification.read_at.is_(None))
    )
    return {"unread": unread or 0, "items": [_out(n, names) for n in rows]}


@router.post("/read-all", status_code=204)
def read_all(user: User = Depends(current_user), db: Session = Depends(get_session)):
    db.execute(
        update(Notification)
        .where(Notification.user_id == user.id, Notification.read_at.is_(None))
        .values(read_at=now())
    )
    db.commit()


@router.delete("/{nid}", status_code=204)
def dismiss(nid: int, user: User = Depends(current_user), db: Session = Depends(get_session)):
    n = db.get(Notification, nid)
    if n is None or n.user_id != user.id:
        raise HTTPException(404, "Not found")
    db.delete(n)
    db.commit()
