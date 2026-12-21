"""Notifications: who gets told when something is shared, added to an inventory, or changes on their character.

Callers add notifications inside their own transaction and commit as usual. Damage and healing never notify (they
show on the character sheet)."""

from __future__ import annotations

from collections.abc import Iterable

from sqlalchemy import event, select
from sqlalchemy.orm import Session

from app.models import Container, Creature, Membership, Notification, Player, Transaction
from app.services import money

KINDS = ("invited", "shared", "inventory", "level", "addon", "friend", "character_edit")


def player_link(cid: int, pid: int, page: str) -> str:
    return f"/c/{cid}/p/{pid}/{page}"


def users_of_player(db: Session, cid: int, pid: int) -> list[int]:
    """Accounts that play this character (normally one)."""
    return list(
        db.scalars(
            select(Membership.user_id).where(
                Membership.campaign_id == cid, Membership.role == "player", Membership.player_id == pid
            )
        )
    )


def to_users(db: Session, user_ids: Iterable[int], cid: int | None, kind: str, text: str, link: str = "") -> None:
    for uid in dict.fromkeys(user_ids):
        db.add(Notification(user_id=uid, campaign_id=cid, kind=kind, text=text[:500], link=link[:300]))


def to_players(
    db: Session, cid: int, pids: Iterable[int], kind: str, text: str, page: str, skip_user: int | None = None
) -> None:
    """Tell the people playing these characters, each with a link into their own player view."""
    for pid in dict.fromkeys(pids):
        users = [u for u in users_of_player(db, cid, pid) if u != skip_user]
        to_users(db, users, cid, kind, text, player_link(cid, pid, page))


def _player_of_ref(db: Session, ref: str) -> tuple[Player | None, bool]:
    """The player character a holder belongs to (the character, or a container they carry), and whether a container
    on the way is hidden from players."""
    try:
        kind, hid = money.parse_ref(ref)
    except money.MoneyError:
        return None, False
    if kind == "creature":
        c = db.get(Creature, hid)
        return (c if isinstance(c, Player) else None), False
    hidden = False
    cont = db.get(Container, hid) if kind == "container" else None
    while cont is not None:
        hidden = hidden or cont.hidden_from_players
        if cont.owner_creature_id:
            c = db.get(Creature, cont.owner_creature_id)
            return (c if isinstance(c, Player) else None), hidden
        cont = db.get(Container, cont.parent_id) if cont.parent_id else None
    return None, hidden


@event.listens_for(Session, "before_flush")
def _on_flush(session: Session, _ctx, _instances) -> None:
    """Every coin or item movement writes a Transaction; a new one that lands with a player character (from someone
    else) tells that player. One notification per player per save, listing everything that arrived."""
    arrivals: dict[tuple[int, int], list[str]] = {}
    with session.no_autoflush:
        for t in [o for o in session.new if isinstance(o, Transaction)]:
            if not t.amount or t.amount <= 0:
                continue
            to, hidden = _player_of_ref(session, t.to_ref)
            if to is None or hidden:
                continue
            frm, _ = _player_of_ref(session, t.from_ref) if t.from_ref else (None, False)
            if frm is not None and frm.id == to.id:
                continue  # moving things around your own inventory
            what = (
                f"{t.amount} {t.currency_abbr}"
                if t.kind == "coin"
                else (f"{t.amount} × {t.item_name}" if t.amount > 1 else t.item_name)
            )
            arrivals.setdefault((t.campaign_id, to.id), []).append(what)
        for (cid, pid), things in arrivals.items():
            to_players(session, cid, [pid], "inventory", f"Added to your inventory: {', '.join(things)}.", "inventory")
