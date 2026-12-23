"""The Shop add-on: shops with stock, coins on hand, employees, a location and a buy list, and trades with them.

A shop reuses the shared objects: its stock is Items in its own Container (type "shop", hidden from players), each
Item's value_cp being the asking price per unit; its coins on hand are that Container's CoinBalances; employees are
campaign NPCs; the location is a campaign Location. Every coin or item movement goes through app.services.money, so
it writes a Transaction.

Trades: "buy" = a character buys stock from the shop, "sell" = a character sells one of their items to the shop.
The DM records trades directly, or players request them and the DM approves (which carries the trade out).
"""

from __future__ import annotations

import functools
import json
import random
import uuid
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain import currency as cur
from app.domain import loot, shopgen
from app.models import NPC, Container, Creature, Item, Location, Player, Shop, ShopTrade
from app.services import money, packaccess, views
from app.srd import catalog

TABLES_FILE = Path(__file__).resolve().parent.parent / "data" / "addons" / "shop" / "tables.json"

KEY = "shop"


# ---- Lookups -------------------------------------------------------------------------------------------------


def shop_or_404(db: Session, cid: int, sid: int) -> Shop:
    s = db.get(Shop, sid)
    if s is None or s.campaign_id != cid:
        raise HTTPException(404, "Shop not found")
    return s


def stock_container(db: Session, s: Shop) -> Container:
    c = db.get(Container, s.container_id) if s.container_id else None
    if c is None:
        c = Container(campaign_id=s.campaign_id, name=s.name, type="shop", hidden_from_players=True)
        db.add(c)
        db.flush()
        s.container_id = c.id
    return c


def stock_items(db: Session, s: Shop) -> list[Item]:
    if not s.container_id:
        return []
    return list(db.scalars(select(Item).where(Item.container_id == s.container_id).order_by(Item.name, Item.id)))


def stock_item(db: Session, s: Shop, item_id: int) -> Item:
    it = db.get(Item, item_id)
    if it is None or s.container_id is None or it.container_id != s.container_id:
        raise HTTPException(404, "That item isn't in this shop's stock")
    return it


def coins_ref(s: Shop) -> str:
    return f"container:{s.container_id}"


def check_location(db: Session, cid: int, location_id: int | None) -> None:
    if location_id is None:
        return
    loc = db.get(Location, location_id)
    if loc is None or loc.campaign_id != cid:
        raise HTTPException(422, "That location isn't in this campaign")


def check_employees(db: Session, cid: int, ids: list[int]) -> list[int]:
    out = list(dict.fromkeys(ids))
    for i in out:
        n = db.get(Creature, i)
        if not isinstance(n, NPC) or n.campaign_id != cid:
            raise HTTPException(422, f"Employee {i} isn't an NPC in this campaign")
    return out


def player_or_404(db: Session, cid: int, pid: int) -> Player:
    p = db.get(Player, pid)
    if p is None or p.campaign_id != cid:
        raise HTTPException(404, "Character not found")
    return p


# ---- Money ---------------------------------------------------------------------------------------------------


def values(db: Session, cid: int) -> dict[str, int]:
    return {a: c.value_in_copper for a, c in money.currencies(db, cid).items()}


def to_cp(db: Session, cid: int, amount: float, abbr: str) -> int:
    known = values(db, cid)
    if abbr not in known:
        raise HTTPException(422, f"This campaign has no currency {abbr!r}")
    if amount < 0:
        raise HTTPException(422, "A price can't be negative")
    return int(round(amount * known[abbr]))


def coins_for(db: Session, cid: int, cp: int) -> dict[str, int]:
    """A copper amount in the fewest standard coins (the same coins used when making change)."""
    known = {a: c.value_in_copper for a, c in money.currencies(db, cid).items() if c.convertible}
    allowed = money.change_coins(db, cid, {})
    try:
        return cur.make_change(cp, known, allowed)
    except cur.CurrencyError:
        return {"cp": cp}


def price_label(db: Session, cid: int, cp: int | None) -> str:
    if cp is None:
        return ""
    if cp == 0:
        return "Free"
    order = values(db, cid)
    # Prices read in gold and smaller coins ("29 gp", not "2 pp, 9 gp"), as shop prices usually are.
    gp = order.get("gp")
    known = {a: c.value_in_copper for a, c in money.currencies(db, cid).items() if c.convertible}
    allowed = [a for a in money.change_coins(db, cid, {}) if gp is None or known[a] <= gp]
    try:
        coins = cur.make_change(cp, known, allowed)
    except cur.CurrencyError:
        coins = coins_for(db, cid, cp)
    return ", ".join(f"{n} {a}" for a, n in sorted(coins.items(), key=lambda kv: -order.get(kv[0], 0)))


# ---- Buy list ------------------------------------------------------------------------------------------------


def new_entry_id() -> str:
    return uuid.uuid4().hex[:10]


def buy_price_for(s: Shop, item: Item) -> int | None:
    """What the shop pays per unit for this item, from its buy list (by Library key, else by name)."""
    name = item.name.strip().lower()
    for e in s.buy_list or []:
        if item.srd_key and e.get("srd_key") == item.srd_key:
            return int(e["price_cp"])
    for e in s.buy_list or []:
        if e.get("name", "").strip().lower() == name:
            return int(e["price_cp"])
    return None


# ---- Character side of a trade -------------------------------------------------------------------------------


def _owned_containers(db: Session, root_ids: list[int]) -> list[int]:
    out, todo = [], list(root_ids)
    while todo:
        cid_ = todo.pop()
        out.append(cid_)
        todo += list(db.scalars(select(Container.id).where(Container.parent_id == cid_)))
    return out


def holder_containers(db: Session, cid: int, player_id: int | None) -> list[int]:
    """Every container a character carries (or the party fund and what's in it, for player_id None)."""
    if player_id is None:
        roots = [money.party_fund(db, cid).id]
    else:
        roots = list(db.scalars(select(Container.id).where(Container.owner_creature_id == player_id)))
        if not roots:
            roots = [money.inventory_container(db, player_or_404(db, cid, player_id)).id]
    return _owned_containers(db, roots)


def holder_items(db: Session, cid: int, player_id: int | None) -> list[Item]:
    ids = holder_containers(db, cid, player_id)
    return list(db.scalars(select(Item).where(Item.container_id.in_(ids)).order_by(Item.name, Item.id)))


def holder_ref(db: Session, cid: int, player_id: int | None) -> str:
    return f"creature:{player_id}" if player_id else f"container:{money.party_fund(db, cid).id}"


def receive_container(db: Session, cid: int, player_id: int | None) -> int:
    if player_id is None:
        return money.party_fund(db, cid).id
    return money.inventory_container(db, player_or_404(db, cid, player_id)).id


def holder_name(db: Session, player_id: int | None) -> str:
    if player_id is None:
        return "The party"
    p = db.get(Player, player_id)
    return p.name if p else "A character"


# ---- Barter: building, pricing and carrying out an order -----------------------------------------------------


def _counts(picks: list[tuple[int, int]]) -> dict[int, int]:
    out: dict[int, int] = {}
    for item_id, qty in picks:
        if qty <= 0:
            raise HTTPException(422, "Quantities must be at least 1")
        out[item_id] = out.get(item_id, 0) + qty
    return out


def build_lines(
    db: Session, s: Shop, player_id: int | None, buy: list[tuple[int, int]], sell: list[tuple[int, int]]
) -> list[dict[str, Any]]:
    """Check an order against the shop's stock and the character's items, and price it. Buy lines cost the stock
    price; sell lines get the buy-list price, or None if the shop's buy list doesn't name the item."""
    cid = s.campaign_id
    lines: list[dict[str, Any]] = []
    for item_id, qty in _counts(buy).items():
        it = stock_item(db, s, item_id)
        if it.quantity < qty:
            raise HTTPException(409, f"The shop has only {it.quantity} {it.name}")
        lines.append({"side": "buy", "item_id": it.id, "name": it.name, "quantity": qty, "unit_price_cp": it.value_cp})
    mine = set(holder_containers(db, cid, player_id))
    for item_id, qty in _counts(sell).items():
        it = db.get(Item, item_id)
        if it is None or it.campaign_id != cid or it.container_id not in mine:
            raise HTTPException(404, f"{holder_name(db, player_id)} doesn't have item {item_id}")
        if it.quantity < qty:
            raise HTTPException(409, f"{holder_name(db, player_id)} has only {it.quantity} {it.name}")
        lines.append(
            {"side": "sell", "item_id": it.id, "name": it.name, "quantity": qty, "unit_price_cp": buy_price_for(s, it)}
        )
    if not lines:
        raise HTTPException(422, "Nothing to trade: pick something to buy or sell")
    return lines


def net_of(lines: list[dict[str, Any]]) -> int | None:
    """Copper the character pays (negative: the shop pays them); None while a sale has no price yet."""
    if any(ln["unit_price_cp"] is None for ln in lines):
        return None
    return sum((1 if ln["side"] == "buy" else -1) * ln["unit_price_cp"] * ln["quantity"] for ln in lines)


def spendable_cp(db: Session, cid: int, ref: str) -> int:
    """What a purse is worth in copper, counting only coins that can be changed (custom non-convertible ones can't)."""
    known = {a: c.value_in_copper for a, c in money.currencies(db, cid).items() if c.convertible}
    return sum(n * known[a] for a, n in money.balances(db, cid, ref).items() if a in known)


def signed_label(db: Session, cid: int, cp: int) -> str:
    return "0" if cp == 0 else f"{'+' if cp > 0 else '−'}{price_label(db, cid, abs(cp))}"


def quote(db: Session, s: Shop, player_id: int | None, lines: list[dict[str, Any]]) -> dict[str, Any]:
    """The barter screen's totals. `total` is from the character's side: negative = they pay, positive = they get."""
    cid = s.campaign_id
    net = net_of(lines)
    priced = [ln for ln in lines if ln["unit_price_cp"] is not None]
    buy_cp = sum(ln["unit_price_cp"] * ln["quantity"] for ln in priced if ln["side"] == "buy")
    sell_cp = sum(ln["unit_price_cp"] * ln["quantity"] for ln in priced if ln["side"] == "sell")
    known_net = buy_cp - sell_cp
    wallet = spendable_cp(db, cid, holder_ref(db, cid, player_id))
    till = spendable_cp(db, cid, coins_ref(s)) if s.container_id else 0
    short = max(0, known_net - wallet)
    shop_short = max(0, -known_net - till) if net is not None else 0
    return {
        "lines": [line_out(db, cid, ln) for ln in lines],
        "buy_total": price_label(db, cid, buy_cp) if buy_cp else "0",
        "sell_total": price_label(db, cid, sell_cp) if sell_cp else "0",
        "net_cp": net,
        "total_cp": -known_net,
        "total": signed_label(db, cid, -known_net),
        "unpriced": sum(1 for ln in lines if ln["unit_price_cp"] is None),
        "wallet": price_label(db, cid, wallet) or "Nothing",
        "can_afford": short == 0,
        "short_cp": short,
        "short": price_label(db, cid, short) if short else "",
        "shop_can_pay": shop_short == 0,
        "shop_short": price_label(db, cid, shop_short) if shop_short else "",
        "shop_has": price_label(db, cid, till) or "Nothing",
    }


def line_out(db: Session, cid: int, ln: dict[str, Any]) -> dict[str, Any]:
    p = ln["unit_price_cp"]
    return {
        **ln,
        "unit_price": price_label(db, cid, p),
        "line_total": price_label(db, cid, p * ln["quantity"]) if p is not None else "",
    }


def _stack(db: Session, s: Shop, moved: Item) -> None:
    """An item the shop just bought joins a matching stack already in stock (same name, Library entry and price)."""
    for it in stock_items(db, s):
        same = it.name == moved.name and it.srd_key == moved.srd_key and it.value_cp == moved.value_cp
        if it.id != moved.id and same:
            it.quantity += moved.quantity
            db.delete(moved)
            db.flush()
            return


def carry_out(db: Session, s: Shop, t: ShopTrade, settle: bool) -> None:
    """Move the items and settle the net amount. Lines are re-checked first, since stock and inventories change
    while an order waits. Caller commits (or rolls back on HTTPException)."""
    cid = s.campaign_id
    fresh = build_lines(
        db,
        s,
        t.player_id,
        [(ln["item_id"], ln["quantity"]) for ln in t.lines if ln["side"] == "buy"],
        [(ln["item_id"], ln["quantity"]) for ln in t.lines if ln["side"] == "sell"],
    )
    # Keep the prices the order was made at (and any the DM set).
    agreed = {(ln["side"], ln["item_id"]): ln["unit_price_cp"] for ln in t.lines}
    for ln in fresh:
        ln["unit_price_cp"] = agreed.get((ln["side"], ln["item_id"]), ln["unit_price_cp"])
    net = net_of(fresh)
    if net is None:
        raise HTTPException(422, "Give a price for everything the shop is buying")
    reason = f"Trade with {s.name}"
    gid = uuid.uuid4().hex
    shop_ref, them = coins_ref(s), holder_ref(db, cid, player_id=t.player_id)
    to_them, to_shop = receive_container(db, cid, t.player_id), stock_container(db, s).id
    settled = net if settle else 0
    try:
        if settle and net > 0:
            money.transfer_coins(db, cid, them, shop_ref, coins_for(db, cid, net), reason, group_id=gid)
        elif settle and net < 0:
            owed = -net
            if t.cap_to_shop:
                owed = min(owed, spendable_cp(db, cid, shop_ref))
            if owed:
                money.transfer_coins(db, cid, shop_ref, them, coins_for(db, cid, owed), reason, group_id=gid)
            settled = -owed
        for ln in fresh:
            it = db.get(Item, ln["item_id"])
            if ln["side"] == "sell":
                it.attuned_to_id = None
            moved = money.move_item(
                db,
                cid,
                it,
                to_them if ln["side"] == "buy" else to_shop,
                quantity=ln["quantity"],
                reason=reason,
                group_id=gid,
            )
            if ln["side"] == "sell":
                moved.shared = False
                _stack(db, s, moved)
    except money.MoneyError as e:
        raise HTTPException(422, str(e)) from e
    t.lines, t.net_cp, t.settled_cp = fresh, net, settled
    t.paid = bool(settle and settled)
    t.status = "completed"


# ---- Output --------------------------------------------------------------------------------------------------


def _names(db: Session, ids: list[int]) -> dict[int, Creature]:
    return {c.id: c for c in db.scalars(select(Creature).where(Creature.id.in_(ids)))} if ids else {}


def stock_out(db: Session, cid: int, it: Item, dm: bool) -> dict[str, Any]:
    d = views.columns(it) if dm else views.item_public(it)
    d["price_cp"] = it.value_cp
    d["price"] = price_label(db, cid, it.value_cp)
    d["user_created"] = it.source != "srd"
    d["srd_key"] = it.srd_key
    return d


def buy_list_out(db: Session, cid: int, s: Shop) -> list[dict[str, Any]]:
    return [
        {**e, "price": price_label(db, cid, int(e["price_cp"])), "user_created": not e.get("srd_key")}
        for e in (s.buy_list or [])
    ]


def trade_out(db: Session, cid: int, t: ShopTrade, s: Shop | None = None) -> dict[str, Any]:
    """An order. For a pending one, `live` re-checks what the character can afford now (the DM's red flag)."""
    net = t.net_cp if t.net_cp is not None else net_of(t.lines)
    d: dict[str, Any] = {
        "id": t.id,
        "shop_id": t.shop_id,
        "player_id": t.player_id,
        "player": holder_name(db, t.player_id),
        "requested_by_player": t.requested_by_player,
        "lines": [line_out(db, cid, ln) for ln in t.lines],
        "net_cp": net,
        "total": signed_label(db, cid, -net) if net is not None else "",
        "short_cp": t.short_cp,
        "cap_to_shop": t.cap_to_shop,
        "settled": signed_label(db, cid, -t.settled_cp) if t.status == "completed" else "",
        "short": price_label(db, cid, t.short_cp) if t.short_cp else "",
        "paid": t.paid,
        "status": t.status,
        "note": t.note,
        "dm_note": t.dm_note,
        "created_at": t.created_at.isoformat() if t.created_at else None,
    }
    if t.status == "pending" and s is not None:
        q = quote(db, s, t.player_id, t.lines)
        d["live"] = {k: q[k] for k in ("can_afford", "short", "wallet", "shop_can_pay", "shop_short", "unpriced")}
    return d


def shop_dm(db: Session, s: Shop, full: bool = True) -> dict[str, Any]:
    cid = s.campaign_id
    loc = db.get(Location, s.location_id) if s.location_id else None
    staff = _names(db, s.employee_ids or [])
    items = stock_items(db, s)
    d: dict[str, Any] = {
        "id": s.id,
        "name": s.name,
        "description": s.description,
        "dm_notes": s.dm_notes,
        "location_id": s.location_id,
        "location": loc.name if loc else None,
        "employee_ids": [i for i in (s.employee_ids or []) if i in staff],
        "employees": [{"id": i, "name": staff[i].name} for i in (s.employee_ids or []) if i in staff],
        "visible_to_players": s.visible_to_players,
        "show_coins": s.show_coins,
        "generator": s.generator,
        "coins": money.balances(db, cid, coins_ref(s)) if s.container_id else {},
        "stock_count": sum(i.quantity for i in items),
        "buy_list_count": len(s.buy_list or []),
    }
    if full:
        d["stock"] = [stock_out(db, cid, i, dm=True) for i in items]
        d["buy_list"] = buy_list_out(db, cid, s)
    return d


def shop_player(db: Session, s: Shop, full: bool = True) -> dict[str, Any]:
    """What players see: no DM notes, only NPCs they have met, the location only if it is revealed, and the coins
    on hand only if the DM shows them."""
    cid = s.campaign_id
    loc = db.get(Location, s.location_id) if s.location_id else None
    staff = _names(db, s.employee_ids or [])
    met = [staff[i] for i in (s.employee_ids or []) if i in staff and getattr(staff[i], "revealed", False)]
    items = stock_items(db, s)
    d: dict[str, Any] = {
        "id": s.id,
        "name": s.name,
        "description": s.description,
        "location_id": loc.id if loc and loc.revealed else None,
        "location": loc.name if loc and loc.revealed else None,
        "employees": [{"id": n.id, "name": n.name} for n in met],
        "show_coins": s.show_coins,
        "coins": money.balances(db, cid, coins_ref(s)) if s.show_coins and s.container_id else None,
        "stock_count": sum(i.quantity for i in items),
        "buy_list_count": len(s.buy_list or []),
    }
    if full:
        d["stock"] = [stock_out(db, cid, i, dm=False) for i in items]
        d["buy_list"] = buy_list_out(db, cid, s)
    return d


def delete_shop(db: Session, s: Shop) -> None:
    c = db.get(Container, s.container_id) if s.container_id else None
    db.delete(s)
    if c is not None:
        db.delete(c)  # its items and coins go with it (cascade)


# ---- Inventory generator -------------------------------------------------------------------------------------


@functools.cache
def tables() -> dict[str, Any]:
    """The built-in shop tables ("shop-tables/1", original writing). Every item they name must be an SRD 5.2.1
    Compendium key or one of the app's built-in foods (app/content/foods.py); checked when they load."""
    data = json.loads(TABLES_FILE.read_text(encoding="utf-8"))
    if data.get("schema") != "shop-tables/1":
        raise ValueError(f"{TABLES_FILE} is not a shop-tables/1 file")
    items = catalog.items_catalog()
    for t in data["shop_types"]:
        for key in [e["item"] for e in t["entries"] if "item" in e] + list(t.get("staples") or []):
            if key not in items or catalog.is_user_created(items[key]):
                raise ValueError(f"Shop type {t['id']!r} names an unknown SRD or built-in food item {key!r}")
    return data


def generator_options() -> dict[str, Any]:
    t = tables()
    return {
        "shop_types": [{"id": x["id"], "name": x["name"], "rarity": x.get("rarity", "None")} for x in t["shop_types"]],
        "wealth": [
            {"id": x["id"], "name": x["name"], "cash_gp": x["cash_gp"], "stock_gp": x["stock_gp"]} for x in t["wealth"]
        ],
        "location_types": [{"id": x["id"], "name": x["name"]} for x in t["location_types"]],
        "cultures": [
            {"id": x["id"], "name": x["name"], "description": x["description"]} for x in t.get("cultures", [])
        ],
        "rarities": list(shopgen.RARITIES),
        "about": t["about"],
    }


def generate(
    db: Session,
    cid: int,
    *,
    shop_type: str,
    wealth: str,
    location_type: str,
    max_rarity: str | None,
    mix_packs: bool,
    culture: str | None = None,
    culture_prices: bool = True,
    seed: int | None = None,
) -> dict[str, Any]:
    from app.services import lootdrops

    rng = random.Random(seed) if seed is not None else random.Random()
    try:
        out = shopgen.stock_shop(
            tables(),
            shop_type=shop_type,
            wealth=wealth,
            location_type=location_type,
            max_rarity=max_rarity,
            currencies=lootdrops.campaign_currencies(db, cid),
            rng=rng,
            extra_items=lootdrops.pack_item_keys(packaccess.of_campaign(db, cid)) if mix_packs else (),
            culture=culture,
            culture_prices=culture_prices,
        )
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    lines = [ln.as_dict() for ln in out.lines]
    items = catalog.items_catalog()
    cult = culture_of(culture)
    for ln in lines:
        base = loot.unit_value_cp(items[ln["key"]], items) or 0
        ln["library_price"] = price_label(db, cid, base) if base != ln["unit_value_cp"] else ""
    return {
        "lines": [{**ln, "price": price_label(db, cid, ln["unit_value_cp"])} for ln in lines],
        "culture": cult["name"] if cult else None,
        "coins": out.coins,
        "max_rarity": out.max_rarity,
        "stock_value": price_label(db, cid, sum(ln["unit_value_cp"] * ln["quantity"] for ln in lines)) or "0",
        "target_value": price_label(db, cid, out.target_cp) or "0",
    }


def culture_of(culture: str | None) -> dict[str, Any] | None:
    if not culture:
        return None
    try:
        return shopgen.by_id(tables().get("cultures") or [], culture, "culture")
    except ValueError as e:
        raise HTTPException(422, str(e)) from e


def stock_from_keys(
    db: Session,
    s: Shop,
    lines: list[tuple[str, int]],
    reason: str,
    culture: str | None = None,
    culture_prices: bool = True,
) -> None:
    """Put Compendium items into the shop's stock at their Compendium value, or the culture's price for it
    (stacking with a matching line)."""
    items = catalog.items_catalog()
    cult = culture_of(culture) if culture_prices else None
    box = stock_container(db, s)
    for key, qty in lines:
        entry = items.get(key)
        unit = loot.unit_value_cp(entry, items) if entry else None
        if entry is None or not unit:
            raise HTTPException(422, f"Unknown or unpriced Compendium item {key!r}")
        if cult:
            unit = shopgen.culture_price(cult, key, entry, unit)
        name = loot._name(entry.get("name"))
        same = next((i for i in stock_items(db, s) if i.srd_key == key and i.value_cp == unit), None)
        if same is not None:
            same.quantity += qty
            it = same
        else:
            magic = loot.is_magic(entry)
            it = Item(
                campaign_id=s.campaign_id,
                container_id=box.id,
                name=name,
                quantity=qty,
                value_cp=unit,
                type=loot._name(entry.get("category")) or "gear",
                weight=float(entry.get("weight") or 0),
                rarity=loot._name(entry.get("rarity")),
                description="" if magic else entry.get("desc", ""),
                magic_properties=entry.get("desc", "") if magic else "",
                requires_attunement=bool(entry.get("requires_attunement")),
                source=catalog.item_source(entry),
                srd_key=key,
            )
            db.add(it)
        db.flush()
        money._log(
            db,
            s.campaign_id,
            kind="item",
            item_id=it.id,
            item_name=it.name,
            amount=qty,
            from_ref="world",
            to_ref=coins_ref(s),
            from_label="World",
            to_label=s.name,
            reason=reason,
        )
