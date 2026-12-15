"""Demo players: fake accounts that play the characters of a campaign, so a DM can try Scrying, notifications and
the player view without inviting real people.

Every demo account uses an address at `demo.invalid` (a domain reserved so it can never receive mail), which is how
they are told apart from real accounts: they are labelled "Demo" in Campaign settings and removed together. Nothing
about them is stored in the repository; they are made from the characters already in the campaign."""

from __future__ import annotations

import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import service
from app.models import Campaign, Membership, Player, User
from app.services import notify

DEMO_DOMAIN = "demo.invalid"
MAX_DEMO_PLAYERS = 5


def is_demo(user: User | None) -> bool:
    return bool(user and user.email.endswith("@" + DEMO_DOMAIN))


def _slug(name: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return (s or "player")[:12]


def _free_username(db: Session, base: str) -> str:
    base = base[:20]
    name, n = base, 1
    while service.find_by_username(db, name) is not None:
        n += 1
        name = f"{base[: 20 - len(str(n))]}{n}"
    return name


def add_demo_players(db: Session, cid: int, limit: int = MAX_DEMO_PLAYERS) -> list[Membership]:
    """One demo account for each character nobody plays yet, up to `limit` characters (oldest first)."""
    camp = db.get(Campaign, cid)
    taken = set(
        db.scalars(select(Membership.player_id).where(Membership.campaign_id == cid, Membership.player_id.is_not(None)))
    )
    made: list[Membership] = []
    players = db.scalars(select(Player).where(Player.campaign_id == cid).order_by(Player.id)).all()
    for p in players:
        if len(made) >= limit:
            break
        if p.id in taken:
            continue
        slug = _slug(p.name)
        user = service.get_or_create_user(db, f"{slug}-{cid}-{p.id}@{DEMO_DOMAIN}")
        if not user.username:
            service.set_username(db, user, _free_username(db, f"demo-{slug}"))
        user.display_name = (p.player_name or "").strip() or f"{p.name.split(',')[0].split(' ')[0]}'s player (demo)"
        m = Membership(campaign_id=cid, user_id=user.id, role="player", player_id=p.id)
        db.add(m)
        db.flush()
        where = camp.name if camp else "the campaign"
        link = notify.player_link(cid, p.id, "sheet")
        notify.to_users(db, [user.id], cid, "invited", f"You were added to {where} as the player of {p.name}.", link)
        notify.to_users(
            db,
            [user.id],
            cid,
            "shared",
            f"Demo notification: the DM shared a note with {p.name}.",
            notify.player_link(cid, p.id, "notes"),
        )
        made.append(m)
    return made


def remove_demo_players(db: Session, cid: int) -> int:
    """Take every demo account out of this campaign; a demo account left in no campaign is deleted."""
    rows = db.execute(
        select(Membership, User).join(User, User.id == Membership.user_id).where(Membership.campaign_id == cid)
    ).all()
    removed = 0
    for m, u in rows:
        if not is_demo(u):
            continue
        db.delete(m)
        removed += 1
        db.flush()
        if db.scalar(select(Membership.id).where(Membership.user_id == u.id).limit(1)) is None:
            db.delete(u)
    return removed
