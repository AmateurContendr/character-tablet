"""Manage the accounts on this server, for the person who runs it (no sign-in needed; it works on the file). This is
the only way to make someone an Admin (app/services/roles.py).
On Windows, double-click manage-accounts.bat in the main folder, which runs this. On a Linux server, use
deploy/linux/accounts.sh with the same words after it.

    uv run python -m app.accounts                    # list every account, then pick one to change its role or delete it
    uv run python -m app.accounts list               # just list them
    uv run python -m app.accounts admin <email or user name>         # make that account an Admin
    uv run python -m app.accounts remove-admin <email or user name>  # it can still create campaigns
    uv run python -m app.accounts add <email>        # make room for that email's account, even if sign-ups are off;
                                                     # its owner picks a user name on their first visit
    uv run python -m app.accounts link <email>       # print a one-time sign-in link for that email, even if sign-ups
                                                     # are off (go-online.sh uses it for the owner's first sign-in)

An Admin chooses which accounts can create campaigns, in the app under Account settings > Admin.

Deleting here is at once (no 10-day wait, unlike "Delete my account" in the app). Deleting an account deletes the
campaigns it runs with no Co-DM. Campaigns with a Co-DM stay (the first becomes the DM), and
its characters in other people's campaigns stay with their DM (see app/services/account_delete.py).
"""

from __future__ import annotations

import re
import sys

from sqlalchemy import select

from app.auth import service as auth
from app.db import SessionLocal, init_db
from app.models import User
from app.services import account_delete, roles

EMAIL_RE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")


def describe(u: User) -> str:
    name = u.username or "(no user name yet)"
    pending = f"  (deleting itself on {u.delete_after:%Y-%m-%d} unless they sign in)" if u.delete_after else ""
    role = "Admin" if u.is_admin else "can create campaigns" if u.can_create else "player"
    return f"#{u.id}  {u.email}  {name}  [{role}]  created {u.created_at:%Y-%m-%d}{pending}"


def list_accounts(db) -> list[User]:
    users = list(db.scalars(select(User).order_by(User.id)))
    if not users:
        print("There are no accounts on this server.")
    for u in users:
        print("  " + describe(u))
    if users and not roles.admins(db):
        print("No account is an Admin yet, so nobody can let accounts create campaigns.")
    return users


def find_account(db, who: str) -> User | None:
    return auth.email_owner(db, who) if "@" in who else auth.find_by_username(db, who)


def set_admin(db, user: User, admin: bool) -> None:
    user.is_admin = admin
    user.can_create = True  # stays after they stop being an Admin
    if admin:
        auth.claim_unowned_campaigns(db, user)
    db.commit()
    if admin:
        print(f"{user.email} is now an Admin.")
        print("They choose who can create campaigns in the app, under Account settings > Admin.")
    else:
        print(f"{user.email} is no longer an Admin. They can still create campaigns.")


def show_plan(p: dict) -> None:
    gone = p["campaigns_deleted"]
    print("  Campaigns DELETED with it (it runs them with no Co-DM): " + (", ".join(c["name"] for c in gone) or "none"))
    left = p["campaigns_left"]
    if left:
        print("  Campaigns it leaves (a Co-DM keeps them): " + ", ".join(c["name"] for c in left))
    kept = p["characters_kept"]
    if kept:
        print("  Characters that stay with their DM: " + ", ".join(f"{c['name']} ({c['campaign']})" for c in kept))


def interactive(db) -> int:
    if n := account_delete.purge_due(db):
        print(f"Finished deleting {n} account(s) whose 10 days were over.")
    while True:
        print("\nAccounts on this server:")
        if not list_accounts(db):
            return 0
        pick = input("\nType the # number of an account to change it (or press Enter to finish): ").strip().lstrip("#")
        if not pick:
            return 0
        user = db.get(User, int(pick)) if pick.isdigit() else None
        if user is None:
            print(f"There is no account #{pick}.")
            continue
        print(f"\n{describe(user)}")
        swap = "stop being an Admin" if user.is_admin else "make this account an Admin"
        what = input(f"Type A to {swap}, X to delete the account, or press Enter to go back: ").strip().upper()
        if what == "A":
            set_admin(db, user, not user.is_admin)
        if what != "X":
            continue
        print(f"\nDelete account {describe(user)}?")
        show_plan(account_delete.plan(db, user))
        if input("Type DELETE to delete it for good, or anything else to keep it: ").strip() != "DELETE":
            print("Kept. Nothing was deleted.")
            continue
        account_delete.delete_account(db, user)
        print("Deleted.")


def add_account(db, email: str) -> int:
    if not EMAIL_RE.fullmatch(email):
        print(f"{email!r} doesn't look like an email address.")
        return 1
    auth.get_or_create_user(db, auth.normalize_email(email))
    db.commit()
    return 0


def print_link(db, email: str) -> int:
    base = auth.link_base(None)
    if base is None:
        print("Set PUBLIC_URL first: links have to point at this server's address.")
        return 1
    if not EMAIL_RE.fullmatch(email):
        print(f"{email!r} doesn't look like an email address.")
        return 1
    token = auth.issue_login_token(db, email, invited=True)
    if token is None:
        print("Too many sign-in links were made for that email. Wait 15 minutes and try again.")
        return 1
    db.commit()
    print(auth.build_link(base, token))
    return 0


def main(argv: list[str]) -> int:
    init_db()
    with SessionLocal() as db:
        if argv == ["list"]:
            list_accounts(db)
            return 0
        if len(argv) == 2 and argv[0] == "add":
            return add_account(db, argv[1])
        if len(argv) == 2 and argv[0] == "link":
            return print_link(db, argv[1])
        if len(argv) == 2 and argv[0] in ("admin", "remove-admin"):
            user = find_account(db, argv[1])
            if user is None:
                print(f"No account here uses {argv[1]!r}. Sign in with it once first, or check the spelling with: list")
                return 1
            set_admin(db, user, argv[0] == "admin")
            return 0
        if argv:
            print(__doc__)
            return 2
        try:
            return interactive(db)
        except (EOFError, KeyboardInterrupt):
            print()
            return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
