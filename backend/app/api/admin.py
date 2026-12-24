"""The Admin tab of Account settings: which accounts on this server are DMs. Admins only.

Making someone an Admin isn't possible here: that takes access to the server itself (app/accounts.py)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.social import person_out, visible
from app.auth.deps import current_user
from app.db import get_session
from app.models import User
from app.services import notify


def require_admin(user: User = Depends(current_user)) -> User:
    if not user.is_admin:
        raise HTTPException(403, "Only an Admin can do that")
    return user


router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)])


class RoleIn(BaseModel):
    dm: bool


def account_out(u: User) -> dict:
    return {**person_out(u), "is_admin": u.is_admin, "is_dm": u.is_dm}


@router.get("/accounts")
def list_accounts(db: Session = Depends(get_session)):
    """Finished accounts, without their email addresses (demo players and accounts being deleted are left out)."""
    return [account_out(u) for u in db.scalars(select(User).order_by(User.username_key)) if visible(u)]


@router.patch("/accounts/{uid}")
def set_dm(uid: int, body: RoleIn, db: Session = Depends(get_session)):
    """Make an account a DM, or stop it from starting new campaigns (the ones it runs stay with it)."""
    user = db.get(User, uid)
    if not visible(user):
        raise HTTPException(404, "No such account")
    if user.is_admin:
        raise HTTPException(409, "An Admin can always be a DM")
    if body.dm and not user.is_dm:
        notify.to_users(
            db, [user.id], None, "invited", "An Admin made you a DM. You can create campaigns now.", "/campaigns/new"
        )
    user.is_dm = body.dm
    db.commit()
    return account_out(user)
