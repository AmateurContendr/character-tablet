"""Account roles on this server (owner's rule, 2026-12-24): Admin, DM, or neither (a player).

- An **Admin** decides which accounts are DMs, and may be a DM. Admins are made only by the person who runs the server
  (`python -m app.accounts`, manage-accounts.bat, deploy/linux/accounts.sh); no API can make one.
- A **DM** (User.is_dm) may create or import campaigns, and be made a DM of someone else's.
- Everyone else plays: they can join campaigns, but not run one.

Every path that makes someone a DM of a campaign goes through require_may_dm or allow_as_dm. A campaign's own roles
are still its Membership rows: taking the DM role off an account leaves the campaigns it already runs alone.
"""

from __future__ import annotations

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import User

NOT_A_DM = "Only DMs can create or import campaigns. Ask an Admin of this server to make your account a DM."


def may_dm(user: User) -> bool:
    return user.is_admin or user.is_dm


def require_may_dm(user: User, why: str = NOT_A_DM) -> None:
    if not may_dm(user):
        raise HTTPException(403, why)


def can_add_as_dm(actor: User | None, target: User) -> bool:
    return may_dm(target) or bool(actor and actor.is_admin)


def allow_as_dm(actor: User | None, target: User) -> None:
    """`actor` is making `target` a DM of a campaign. Anyone running it may add an account that is a DM already;
    only an Admin can add a new one, whose account then becomes a DM."""
    if not can_add_as_dm(actor, target):
        name = target.username or target.email
        raise HTTPException(403, f"Only an Admin can add new DMs. Ask an Admin to make {name} a DM first.")
    if not may_dm(target):
        target.is_dm = True


def admins(db: Session) -> list[User]:
    return list(db.scalars(select(User).where(User.is_admin.is_(True)).order_by(User.id)))
