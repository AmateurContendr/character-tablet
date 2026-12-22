"""Money and item movement between holders, always written to the Transaction ledger.

A holder ref is "creature:<id>" (a wallet), "container:<id>" (chest, loot, party fund), or "world" (money or
items entering or leaving play, e.g. a reward or a purchase from a shop).
"""

from __future__ import annotations

import uuid
from collections.abc import Mapping

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain import currency as cur
from app.models import CoinBalance, Container, Creature, Currency, Item, Transaction


class MoneyError(ValueError):
    pass


def currencies(db: Session, campaign_id: int) -> dict[str, Currency]:
    return {c.abbreviation: c for c in db.scalars(select(Currency).where(Currency.campaign_id == campaign_id))}


def is_active(c: Currency) -> bool:
    """Whether the campaign uses this coin (shows it in purses and forms). NULL on rows from before the setting."""
    return c.active is not False


def active_coins(db: Session, campaign_id: int) -> list[str]:
    return [a for a, c in currencies(db, campaign_id).items() if is_active(c)]


def whole_coins(db: Session, campaign_id: int, amounts: Mapping[str, float]) -> dict[str, int]:
    """Amounts as whole coins. A campaign that hides its smaller coins (a gold-only campaign, owner's choice
    2026-12-16) still keeps small change exactly: 2.5 gp is 2 gp and 5 sp, and purses show it as 2.5 gp again."""
    from fractions import Fraction

    known = currencies(db, campaign_id)
    out: dict[str, int] = {}
    for a, n in amounts.items():
        if a not in known:
            raise MoneyError(f"Unknown currency {a!r}")
        q = Fraction(str(n))
        if q < 0:
            raise MoneyError("Amounts must be positive")
        whole = int(q)
        if whole:
            out[a] = out.get(a, 0) + whole
        rest = q - whole
        if not rest:
            continue
        c = known[a]
        if not c.convertible:
            raise MoneyError(f"{c.name} comes in whole coins only")
        rest_cp = rest * c.value_in_copper
        if rest_cp.denominator != 1:
            raise MoneyError(f"{n} {a} isn't a whole number of copper pieces")
        smaller = {x: k.value_in_copper for x, k in known.items() if k.convertible}
        try:
            change = cur.make_change(int(rest_cp), smaller, change_coins(db, campaign_id, {}, below=c.value_in_copper))
        except cur.CurrencyError as e:
            raise MoneyError(str(e)) from e
        for x, k in change.items():
            out[x] = out.get(x, 0) + k
    return out


def worth(db: Session, campaign_id: int, amount: float, abbr: str) -> list[dict]:
    """The Currency add-on's converter: what `amount` of one currency is worth in every other one the campaign
    uses (exact, shown to 4 decimals), and how many whole coins that is with the copper left over."""
    from fractions import Fraction

    known = currencies(db, campaign_id)
    if abbr not in known:
        raise MoneyError(f"Unknown currency {abbr!r}")
    q = Fraction(str(amount))
    if q < 0:
        raise MoneyError("Amount must not be negative")
    total = q * known[abbr].value_in_copper
    out = []
    for a, c in sorted(known.items(), key=lambda kv: -kv[1].value_in_copper):
        if a == abbr or not is_active(c) or (not c.convertible and a != abbr):
            continue
        exact = total / c.value_in_copper
        whole = int(exact)
        out.append(
            {
                "abbreviation": a,
                "name": c.name,
                "amount": f"{float(exact):.4f}".rstrip("0").rstrip("."),
                "whole": whole,
                "leftover_cp": str(total - whole * c.value_in_copper),
            }
        )
    return out


def parse_ref(ref: str) -> tuple[str, int | None]:
    if ref == "world":
        return "world", None
    kind, _, raw_id = ref.partition(":")
    if kind not in ("creature", "container") or not raw_id.isdigit():
        raise MoneyError(f"Bad holder {ref!r}; use creature:<id>, container:<id> or world")
    return kind, int(raw_id)


def holder_label(db: Session, campaign_id: int, ref: str) -> str:
    kind, hid = parse_ref(ref)
    if kind == "world":
        return "Outside the party"
    obj = db.get(Creature if kind == "creature" else Container, hid)
    if obj is None or obj.campaign_id != campaign_id:
        raise MoneyError(f"{ref} not found in this campaign")
    return obj.name


def _balance_rows(db: Session, ref: str) -> list[CoinBalance]:
    kind, hid = parse_ref(ref)
    col = CoinBalance.creature_id if kind == "creature" else CoinBalance.container_id
    return list(db.scalars(select(CoinBalance).where(col == hid)))


def balances(db: Session, campaign_id: int, ref: str) -> dict[str, int]:
    if ref == "world":
        return {}
    by_id = {c.id: c.abbreviation for c in currencies(db, campaign_id).values()}
    return {by_id[b.currency_id]: b.amount for b in _balance_rows(db, ref) if b.currency_id in by_id and b.amount}


def _set_balance(db: Session, campaign_id: int, ref: str, abbr: str, amount: int) -> None:
    if amount < 0:
        raise MoneyError("Balance can't go below zero")
    kind, hid = parse_ref(ref)
    c = currencies(db, campaign_id)[abbr]
    row = next((b for b in _balance_rows(db, ref) if b.currency_id == c.id), None)
    if row is None:
        row = CoinBalance(
            currency_id=c.id, amount=0, **({"creature_id": hid} if kind == "creature" else {"container_id": hid})
        )
        db.add(row)
    row.amount = amount
    db.flush()


def _log(db: Session, campaign_id: int, **kw) -> Transaction:
    t = Transaction(campaign_id=campaign_id, **kw)
    db.add(t)
    db.flush()
    return t


def _values(db: Session, campaign_id: int, convertible_only: bool = False) -> dict[str, int]:
    return {
        a: c.value_in_copper for a, c in currencies(db, campaign_id).items() if c.convertible or not convertible_only
    }


def transfer_coins(
    db: Session,
    campaign_id: int,
    from_ref: str,
    to_ref: str,
    amounts: Mapping[str, int],
    reason: str = "",
    allow_change: bool = True,
    group_id: str | None = None,
) -> list[Transaction]:
    """Move coins. If the payer lacks the exact coins and allow_change is set, their convertible coins are
    re-counted (making change) first; the exchange is logged too."""
    known = currencies(db, campaign_id)
    for a, n in amounts.items():
        if a in known and n < 0:
            raise MoneyError("Amounts must be positive")
    amounts = {a: n for a, n in whole_coins(db, campaign_id, amounts).items() if n != 0}
    for a, n in amounts.items():
        if a not in known:
            raise MoneyError(f"Unknown currency {a!r}")
        if n < 0:
            raise MoneyError("Amounts must be positive")
    if not amounts:
        raise MoneyError("Nothing to transfer")
    if from_ref == to_ref:
        raise MoneyError("Payer and payee are the same")
    group_id = group_id or uuid.uuid4().hex
    out: list[Transaction] = []
    from_label, to_label = holder_label(db, campaign_id, from_ref), holder_label(db, campaign_id, to_ref)
    if from_ref != "world":
        have = balances(db, campaign_id, from_ref)
        short = {a: n for a, n in amounts.items() if have.get(a, 0) < n}
        if short:
            if not allow_change or any(not known[a].convertible for a in short):
                raise MoneyError(f"{from_label} doesn't have {', '.join(f'{n} {a}' for a, n in short.items())}")
            out += _make_exact(db, campaign_id, from_ref, from_label, amounts, group_id)
            have = balances(db, campaign_id, from_ref)
        for a, n in amounts.items():
            _set_balance(db, campaign_id, from_ref, a, have.get(a, 0) - n)
    if to_ref != "world":
        recv = balances(db, campaign_id, to_ref)
        for a, n in amounts.items():
            _set_balance(db, campaign_id, to_ref, a, recv.get(a, 0) + n)
    for a, n in amounts.items():
        out.append(
            _log(
                db,
                campaign_id,
                kind="coin",
                currency_id=known[a].id,
                currency_abbr=a,
                amount=n,
                from_ref=from_ref,
                to_ref=to_ref,
                from_label=from_label,
                to_label=to_label,
                reason=reason,
                group_id=group_id,
            )
        )
    return out


def change_coins(db: Session, campaign_id: int, purse: Mapping[str, int], below: int | None = None) -> list[str]:
    """Coins used when making change: the standard SRD coins, but electrum only if the purse already holds some
    (a project choice; electrum is rarely handed out as change at the table). Coins the campaign doesn't use are left
    out, except ones smaller than every coin it uses: those keep small change exact (shown as decimals)."""
    known = currencies(db, campaign_id)
    used = [c.value_in_copper for c in known.values() if is_active(c) and c.standard]
    smallest = min(used) if used else 1
    return [
        a
        for a, c in known.items()
        if c.standard
        and (a != "ep" or purse.get("ep"))
        and (is_active(c) or c.value_in_copper < smallest)
        and (below is None or c.value_in_copper < below)
    ]


def _make_exact(db, campaign_id, ref, label, needed: Mapping[str, int], group_id) -> list[Transaction]:
    """Re-count a purse's convertible coins so it holds at least `needed` of each currency."""
    values = _values(db, campaign_id, convertible_only=True)
    have = balances(db, campaign_id, ref)
    convertible = {a: n for a, n in have.items() if a in values}
    total = cur.to_copper(convertible, values)
    need_cp = cur.to_copper({a: n for a, n in needed.items() if a in values}, values)
    if need_cp > total:
        raise MoneyError(f"{label} doesn't have enough money ({total} cp worth, needs {need_cp} cp)")
    rest = cur.make_change(total - need_cp, values, change_coins(db, campaign_id, convertible))
    target = {a: needed.get(a, 0) + rest.get(a, 0) for a in set(rest) | {a for a in needed if a in values}}
    logs = []
    for a in set(convertible) | set(target):
        before, after = convertible.get(a, 0), target.get(a, 0)
        _set_balance(db, campaign_id, ref, a, after)
        if after != before:
            logs.append(
                _log(
                    db,
                    campaign_id,
                    kind="coin",
                    currency_abbr=a,
                    currency_id=currencies(db, campaign_id)[a].id,
                    amount=abs(after - before),
                    from_ref=ref if after < before else "world",
                    to_ref=ref if after > before else "world",
                    from_label=label if after < before else "Exchange",
                    to_label=label if after > before else "Exchange",
                    reason="Made change",
                    group_id=group_id,
                )
            )
    return logs


def exchange(db: Session, campaign_id: int, ref: str, from_abbr: str, to_abbr: str, amount: int) -> list[Transaction]:
    """Convert coins within one purse. Value that doesn't make a whole `to` coin comes back as smaller coins."""
    known = currencies(db, campaign_id)
    for a in (from_abbr, to_abbr):
        if a not in known:
            raise MoneyError(f"Unknown currency {a!r}")
        if not known[a].convertible:
            raise MoneyError(f"{known[a].name} is not convertible")
    have = balances(db, campaign_id, ref)
    if have.get(from_abbr, 0) < amount:
        raise MoneyError(f"Not enough {from_abbr}")
    got, leftover_cp = cur.convert(amount, known[from_abbr].value_in_copper, known[to_abbr].value_in_copper)
    values = _values(db, campaign_id, convertible_only=True)
    # Value that doesn't make a whole new coin comes back in coins no bigger than the ones handed in.
    small = [a for a in change_coins(db, campaign_id, {}) if values[a] <= known[from_abbr].value_in_copper]
    leftovers = cur.make_change(leftover_cp, values, small or None)
    label = holder_label(db, campaign_id, ref)
    gid = uuid.uuid4().hex
    _set_balance(db, campaign_id, ref, from_abbr, have.get(from_abbr, 0) - amount)
    have = balances(db, campaign_id, ref)
    for a, n in {to_abbr: got, **{k: v + (got if k == to_abbr else 0) for k, v in leftovers.items()}}.items():
        _set_balance(db, campaign_id, ref, a, have.get(a, 0) + n)
    logs = [
        _log(
            db,
            campaign_id,
            kind="coin",
            currency_abbr=from_abbr,
            currency_id=known[from_abbr].id,
            amount=amount,
            from_ref=ref,
            to_ref="world",
            from_label=label,
            to_label="Exchange",
            reason=f"Exchanged {amount} {from_abbr} for {to_abbr}",
            group_id=gid,
        )
    ]
    for a, n in {to_abbr: got, **leftovers}.items():
        if n:
            logs.append(
                _log(
                    db,
                    campaign_id,
                    kind="coin",
                    currency_abbr=a,
                    currency_id=known[a].id,
                    amount=n,
                    from_ref="world",
                    to_ref=ref,
                    from_label="Exchange",
                    to_label=label,
                    reason=f"Exchanged {amount} {from_abbr} for {to_abbr}",
                    group_id=gid,
                )
            )
    return logs


def split_evenly(
    db: Session, campaign_id: int, from_ref: str, to_refs: list[str], amounts: Mapping[str, int], reason: str = ""
) -> dict:
    """Split a sum evenly (by value) among recipients, paid in the fewest standard coins. Remainder stays."""
    if not to_refs:
        raise MoneyError("No recipients")
    values = _values(db, campaign_id, convertible_only=True)
    total = cur.to_copper(whole_coins(db, campaign_id, amounts), values)
    share, remainder = divmod(total, len(to_refs))
    gid = uuid.uuid4().hex
    coins = cur.make_change(share, values, change_coins(db, campaign_id, {}))
    logs = []
    if coins:
        for ref in to_refs:
            logs += transfer_coins(db, campaign_id, from_ref, ref, coins, reason=reason, group_id=gid)
    return {"share_cp": share, "remainder_cp": remainder, "coins_each": coins, "transactions": logs}


def move_item(
    db: Session,
    campaign_id: int,
    item: Item,
    to_container_id: int | None,
    to_location_id: int | None = None,
    quantity: int | None = None,
    reason: str = "",
    group_id: str | None = None,
    loot: str | None = None,
) -> Item:
    """Move (part of) an item stack to a container or to lie at a location. Logs an item Transaction. `loot` ("claimed"
    or "given") lists it as loot claimed at the current location if it goes from outside the party to a character."""
    from app.services import loot as loot_service

    if item.campaign_id != campaign_id:
        raise MoneyError("Item not in this campaign")
    qty = item.quantity if quantity is None else quantity
    if qty <= 0 or qty > item.quantity:
        raise MoneyError(f"Can't move {qty} of {item.quantity}")
    from_ref = f"container:{item.container_id}" if item.container_id else "world"
    to_ref = f"container:{to_container_id}" if to_container_id else "world"
    if to_container_id:
        target = db.get(Container, to_container_id)
        if target is None or target.campaign_id != campaign_id:
            raise MoneyError("Target container not found")
    was_held = loot_service.player_holding(db, item.container_id) is not None
    moving = item
    if qty < item.quantity:
        item.quantity -= qty
        cols = {c.key: getattr(item, c.key) for c in Item.__table__.columns if c.key not in ("id",)}
        moving = Item(**{**cols, "quantity": qty})
        db.add(moving)
    moving.container_id = to_container_id
    moving.location_id = to_location_id if not to_container_id else None
    moving.claimable = False
    db.flush()
    if not was_held:
        loot_service.obtained(db, moving, loot)
    elif moving is item and (to_location_id if not to_container_id else target.type == "vault"):
        loot_service.returned(db, moving)
    _log(
        db,
        campaign_id,
        kind="item",
        item_id=moving.id,
        item_name=moving.name,
        amount=qty,
        from_ref=from_ref,
        to_ref=to_ref,
        from_label=_container_label(db, from_ref),
        to_label=_container_label(db, to_ref, to_location_id),
        reason=reason,
        group_id=group_id,
    )
    return moving


def use_up_item(db: Session, campaign_id: int, item: Item, quantity: int = 1, reason: str = "") -> None:
    """One (or more) of an item stack is used up (a potion drunk): the stack shrinks or goes. Logs an item
    Transaction from its container to nowhere."""
    if item.campaign_id != campaign_id:
        raise MoneyError("Item not in this campaign")
    if quantity <= 0 or quantity > item.quantity:
        raise MoneyError(f"Can't use {quantity} of {item.quantity}")
    from_ref = f"container:{item.container_id}" if item.container_id else "world"
    _log(
        db,
        campaign_id,
        kind="item",
        item_id=item.id if quantity < item.quantity else None,
        item_name=item.name,
        amount=quantity,
        from_ref=from_ref,
        to_ref="used",
        from_label=_container_label(db, from_ref),
        to_label="Used up",
        reason=reason,
    )
    if quantity < item.quantity:
        item.quantity -= quantity
    else:
        db.delete(item)


def _container_label(db: Session, ref: str, location_id: int | None = None) -> str:
    if ref == "world":
        if location_id:
            from app.models import Location

            loc = db.get(Location, location_id)
            return f"Left at {loc.name}" if loc else "World"
        return "World"
    c = db.get(Container, int(ref.split(":")[1]))
    if c is None:
        return ref
    if c.owner_creature_id:
        owner = db.get(Creature, c.owner_creature_id)
        return f"{owner.name}: {c.name}" if owner else c.name
    return c.name


def trade(
    db: Session,
    campaign_id: int,
    a_ref: str,
    b_ref: str,
    a_coins: Mapping[str, int],
    b_coins: Mapping[str, int],
    a_items: list[tuple[int, int]],
    b_items: list[tuple[int, int]],
    a_receive_container: int | None,
    b_receive_container: int | None,
    reason: str = "",
) -> str:
    """Settle a two-sided trade atomically (caller commits or rolls back). Items are (item_id, quantity)."""
    gid = uuid.uuid4().hex
    if any(a_coins.values()):
        transfer_coins(db, campaign_id, a_ref, b_ref, a_coins, reason=reason, group_id=gid)
    if any(b_coins.values()):
        transfer_coins(db, campaign_id, b_ref, a_ref, b_coins, reason=reason, group_id=gid)
    for items, dest in ((a_items, b_receive_container), (b_items, a_receive_container)):
        for item_id, qty in items:
            it = db.get(Item, item_id)
            if it is None:
                raise MoneyError(f"Item {item_id} not found")
            move_item(db, campaign_id, it, dest, quantity=qty, reason=reason, group_id=gid)
    return gid


def inventory_container(db: Session, creature: Creature) -> Container:
    """Each creature's main inventory container (created on first use)."""
    c = db.scalar(select(Container).where(Container.owner_creature_id == creature.id, Container.type == "inventory"))
    if c is None:
        c = Container(
            campaign_id=creature.campaign_id, name="Inventory", type="inventory", owner_creature_id=creature.id
        )
        db.add(c)
        db.flush()
    return c


def vault(db: Session, campaign_id: int) -> Container:
    """The DM's Vault: items waiting to be revealed or handed to players. Hidden from players; one per campaign."""
    c = db.scalar(select(Container).where(Container.campaign_id == campaign_id, Container.type == "vault"))
    if c is None:
        c = Container(campaign_id=campaign_id, name="Vault", type="vault", hidden_from_players=True)
        db.add(c)
        db.flush()
    return c


def party_fund(db: Session, campaign_id: int) -> Container:
    c = db.scalar(select(Container).where(Container.campaign_id == campaign_id, Container.type == "party_fund"))
    if c is None:
        c = Container(campaign_id=campaign_id, name="Party fund", type="party_fund")
        db.add(c)
        db.flush()
    return c
