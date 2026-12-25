"""Deleting an account.

"Delete my account" (Account settings) only schedules it: the account is signed out everywhere and kept for
GRACE_DAYS days, and signing in again during that time cancels the deletion. After that `purge_due` deletes it (at
start-up, on sign-in requests and hourly). The person who runs the server can delete an account at once with
`python -m app.accounts` (manage-accounts.bat on Windows).

What happens to the account's things:
- Campaigns it runs with no Co-DM are deleted with everything in them (maps and pictures included).
- Campaigns that have a Co-DM stay; this account just leaves them. If it was the DM, the first Co-DM becomes the DM.
- Its characters in other people's campaigns stay with that campaign's DM, without a player account, so the DM can
  give them to someone else. Nothing in another person's campaign is deleted.
- Its sign-ins, sign-in links, bookmarks, notifications, homebrew, books and profile picture go with it.
"""

from __future__ import annotations

import shutil
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.content import homebrew
from app.models import AuthSession, Campaign, Membership, Player, User
from app.services import mappack, roles

GRACE_DAYS = 10


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(t: datetime) -> datetime:
    return t if t.tzinfo else t.replace(tzinfo=UTC)  # SQLite hands back naive datetimes


def schedule(db: Session, user: User) -> datetime:
    """Mark the account for deletion in GRACE_DAYS days and sign it out on every device. Commits."""
    user.delete_after = _now() + timedelta(days=GRACE_DAYS)
    db.execute(AuthSession.__table__.delete().where(AuthSession.user_id == user.id))
    db.commit()
    return user.delete_after


def cancel(user: User) -> bool:
    """Signing in again keeps the account. True if a deletion was waiting (the caller commits)."""
    if user.delete_after is None:
        return False
    user.delete_after = None
    return True


def purge_due(db: Session) -> int:
    """Delete every account whose waiting time is over. Returns how many."""
    waiting = db.scalars(select(User).where(User.delete_after.is_not(None)))
    due = [u for u in waiting if _aware(u.delete_after) <= _now()]
    for u in due:
        delete_account(db, u)
    return len(due)


def plan(db: Session, user: User) -> dict:
    """What deleting this account would do, to show before anyone confirms."""
    deleted, left, characters = [], [], []
    rows = db.execute(
        select(Membership, Campaign)
        .join(Campaign, Campaign.id == Membership.campaign_id)
        .where(Membership.user_id == user.id)
        .order_by(Campaign.id)
    ).all()
    for m, c in rows:
        if m.role == "dm":
            other_dms = db.scalar(
                select(func.count())
                .select_from(Membership)
                .where(Membership.campaign_id == c.id, Membership.role == "dm", Membership.user_id != user.id)
            )
            (left if other_dms else deleted).append({"id": c.id, "name": c.name})
        elif m.player_id:
            p = db.get(Player, m.player_id)
            if p:
                characters.append({"id": p.id, "name": p.name, "campaign": c.name})
    return {"campaigns_deleted": deleted, "campaigns_left": left, "characters_kept": characters}


def delete_account(db: Session, user: User) -> dict:
    """Delete the account as `plan` describes, commit, and return the plan that was carried out."""
    done = plan(db, user)
    for c in done["campaigns_deleted"]:
        campaign = db.get(Campaign, c["id"])
        if campaign is not None:
            db.delete(campaign)
    from app.services import books

    pack_keys = books.pack_keys(db, user.id)
    avatar = mappack.image_path(user.avatar_file) if user.avatar_file else None
    from app.services import cf_access

    cf_access.revoke(db, [user.email])  # off the Cloudflare gate's allow list, if the app put them there
    db.delete(user)  # memberships, sessions, links, notifications, homebrew, books go too (ON DELETE CASCADE)
    db.flush()
    for c in done["campaigns_left"]:
        roles.promote_if_needed(db, c["id"])
    db.commit()
    homebrew.refresh(db)
    books.delete_private_packs(db, pack_keys)
    root = mappack.UPLOAD_DIR.resolve()
    for c in done["campaigns_deleted"]:  # the campaign's maps, portraits and other pictures
        folder = (mappack.UPLOAD_DIR / f"campaign_{c['id']}").resolve()
        if folder.parent == root and folder.is_dir():
            shutil.rmtree(folder, ignore_errors=True)
    if avatar:
        avatar.unlink(missing_ok=True)
    return done
