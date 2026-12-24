"""Last-resort DM access, for the person who runs the server (no sign-in needed, it works on the database file).

    uv run python -m app.recover                      # list campaigns and their DMs
    uv run python -m app.recover 3 someone@example.com  # make that email a DM of campaign 3

The email gets an account if it has none; its owner signs in with it as usual (and picks a user name if new).
"""

from __future__ import annotations

import sys

from sqlalchemy import select

from app.auth import service
from app.db import SessionLocal, init_db
from app.models import Campaign, Membership, User


def main(argv: list[str]) -> int:
    init_db()
    with SessionLocal() as db:
        if not argv:
            for c in db.scalars(select(Campaign).order_by(Campaign.id)):
                dms = db.scalars(
                    select(User)
                    .join(Membership, Membership.user_id == User.id)
                    .where(Membership.campaign_id == c.id, Membership.role == "dm")
                )
                names = ", ".join(f"{u.username or '(no user name)'} <{u.email}>" for u in dms) or "none"
                print(f"{c.id}: {c.name}  DMs: {names}")
            return 0
        if len(argv) != 2 or not argv[0].isdigit() or "@" not in argv[1]:
            print(__doc__)
            return 2
        campaign = db.get(Campaign, int(argv[0]))
        if campaign is None:
            print(f"No campaign {argv[0]}. Run without arguments to list them.")
            return 1
        user = service.get_or_create_user(db, service.normalize_email(argv[1]))
        m = db.scalar(select(Membership).where(Membership.campaign_id == campaign.id, Membership.user_id == user.id))
        if m is None:
            db.add(Membership(campaign_id=campaign.id, user_id=user.id, role="dm"))
        else:
            m.role, m.player_id = "dm", None
        user.is_dm = True  # the server's owner decides, like an Admin
        db.commit()
        print(f"{user.email} is now a DM of {campaign.name}.")
        return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
