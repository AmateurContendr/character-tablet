"""List and delete accounts on this server, for the person who runs it (no sign-in needed; it works on the file).
On Windows, double-click delete-accounts.bat in the main folder, which runs this.

    uv run python -m app.accounts            # list every account, then ask which to delete
    uv run python -m app.accounts list       # just list them
    uv run python -m app.accounts link <email>   # print a one-time sign-in link for that email, even if sign-ups are
                                             # off (go-online.sh uses it for the server owner's first sign-in)

This deletes at once (no 10-day wait, unlike "Delete my account" in the app). Deleting an account deletes the
campaigns where it is the only DM. Campaigns with another DM stay, and its characters in other people's campaigns
stay with their DM (see app/services/account_delete.py).
"""

from __future__ import annotations

import re
import sys

from sqlalchemy import select

from app.auth import service as auth
from app.db import SessionLocal, init_db
from app.models import User
from app.services import account_delete


def describe(u: User) -> str:
    name = u.username or "(no user name yet)"
    pending = f"  (deleting itself on {u.delete_after:%Y-%m-%d} unless they sign in)" if u.delete_after else ""
    return f"#{u.id}  {u.email}  {name}  created {u.created_at:%Y-%m-%d}{pending}"


def list_accounts(db) -> list[User]:
    users = list(db.scalars(select(User).order_by(User.id)))
    if not users:
        print("There are no accounts on this server.")
    for u in users:
        print("  " + describe(u))
    return users


def show_plan(p: dict) -> None:
    gone = p["campaigns_deleted"]
    print("  Campaigns DELETED with it (it is their only DM): " + (", ".join(c["name"] for c in gone) or "none"))
    left = p["campaigns_left"]
    if left:
        print("  Campaigns it leaves (another DM keeps them): " + ", ".join(c["name"] for c in left))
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
        pick = input("\nType the # number of an account to delete (or press Enter to finish): ").strip().lstrip("#")
        if not pick:
            return 0
        user = db.get(User, int(pick)) if pick.isdigit() else None
        if user is None:
            print(f"There is no account #{pick}.")
            continue
        print(f"\nDelete account {describe(user)}?")
        show_plan(account_delete.plan(db, user))
        if input("Type DELETE to delete it for good, or anything else to keep it: ").strip() != "DELETE":
            print("Kept. Nothing was deleted.")
            continue
        account_delete.delete_account(db, user)
        print("Deleted.")


def print_link(db, email: str) -> int:
    base = auth.link_base(None)
    if base is None:
        print("Set PUBLIC_URL first: links have to point at this server's address.")
        return 1
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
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
        if len(argv) == 2 and argv[0] == "link":
            return print_link(db, argv[1])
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
