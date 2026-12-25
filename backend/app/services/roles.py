"""Who may do what on this server, and in each campaign.

On the account (owner's rule, 2026-12-24: "Only an Admin can add new DMs"):

- **Admin** (User.is_admin): chooses which accounts can create campaigns, and can create them too. Admins are made only
  by the person who runs the server (`python -m app.accounts`, manage-accounts.bat, deploy/linux/accounts.sh); no API
  can make one.
- **Can create campaigns** (User.can_create): creating or importing a campaign makes you its DM, so this is how an Admin
  adds a new DM. It isn't called a DM role: being a DM is specific to a campaign (owner, 2026-12-25).

In one campaign (Membership; owner's rules, 2026-12-25):

- The **DM**: exactly one (role "dm", co_dm False), normally whoever created it. Adds and removes Co-DMs and players.
- **Co-DMs** (role "dm", co_dm True): anyone the DM makes one. They run the campaign with the DM, and add and remove
  players, but can't add or remove Co-DMs, delete the campaign or make its recovery key.
- **Players** (role "player").

Every path that creates a campaign or takes one over goes through require_can_create. Taking that permission away
leaves the campaigns an account already runs alone.
"""

from __future__ import annotations

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Membership, User

CANNOT_CREATE = "Your account can't create or import campaigns. Ask an Admin of this server to allow it."


def can_create(user: User) -> bool:
    return user.is_admin or user.can_create


def require_can_create(user: User, why: str = CANNOT_CREATE) -> None:
    if not can_create(user):
        raise HTTPException(403, why)


def is_main_dm(m: Membership | None) -> bool:
    return m is not None and m.role == "dm" and not m.co_dm


def main_dm(db: Session, cid: int) -> Membership | None:
    return db.scalar(
        select(Membership)
        .where(Membership.campaign_id == cid, Membership.role == "dm", Membership.co_dm.is_(False))
        .order_by(Membership.id)
        .limit(1)
    )


def require_main_dm(db: Session, cid: int, user: User, why: str) -> None:
    """For what a Co-DM can't do. `why` finishes "Only the campaign's DM can ..."."""
    m = db.scalar(select(Membership).where(Membership.campaign_id == cid, Membership.user_id == user.id))
    if not is_main_dm(m):
        raise HTTPException(403, f"Only the campaign's DM can {why}")


def make_main_dm(db: Session, cid: int, user: User) -> None:
    """`user` becomes the campaign's DM (recovery key, server tool). Whoever was the DM stays on as a Co-DM."""
    for other in db.scalars(select(Membership).where(Membership.campaign_id == cid, Membership.role == "dm")):
        other.co_dm = True
    m = db.scalar(select(Membership).where(Membership.campaign_id == cid, Membership.user_id == user.id))
    if m is None:
        m = Membership(campaign_id=cid, user_id=user.id, role="dm")
        db.add(m)
    m.role, m.player_id, m.co_dm = "dm", None, False
    db.flush()


def promote_if_needed(db: Session, cid: int) -> None:
    """Every campaign has a DM: when the DM's account is gone, the Co-DM who joined first takes over."""
    if main_dm(db, cid) is not None:
        return
    co_dms = select(Membership).where(Membership.campaign_id == cid, Membership.role == "dm")
    m = db.scalar(co_dms.order_by(Membership.id).limit(1))
    if m is not None:
        m.co_dm = False
        db.flush()


def admins(db: Session) -> list[User]:
    return list(db.scalars(select(User).where(User.is_admin.is_(True)).order_by(User.id)))
