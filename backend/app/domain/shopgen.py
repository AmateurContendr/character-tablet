"""Pure rules of the Shop add-on's inventory generator: filling a shop's stock and till from the shop tables.

The shop tables (which items each kind of shop sells, the location and wealth ranges, rarity access) are original
writing for this app, not SRD text (app/data/addons/shop/tables.json). Prices come from the SRD 5.2.1 Compendium the
same way as the Loot Drops add-on (app.domain.loot.unit_value_cp: equipment cost, or the SRD 5.2.1 "Magic Item
Rarities and Values" table for magic items).

How a shop is filled is this app's own house method (see DECISIONS.md). No dice are rolled: picking table entries is
like the NPC and Loot Drops generators' random tables, and the DM edits the result before it is stocked.
"""

from __future__ import annotations

import random
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any

from app.domain import loot
from app.srd import catalog

RARITIES = ("None", *loot.RARITY_ORDER)  # "None" = no magic items at all


@dataclass
class Stocked:
    lines: list[loot.Line] = field(default_factory=list)
    coins: dict[str, int] = field(default_factory=dict)
    max_rarity: str = "None"
    target_cp: int = 0


def by_id(rows: Sequence[dict[str, Any]], key: str, what: str) -> dict[str, Any]:
    for r in rows:
        if r["id"] == key:
            return r
    raise ValueError(f"Unknown {what} {key!r}")


def culture_factor(culture: dict[str, Any] | None, key: str, entry: dict[str, Any]) -> tuple[float, float]:
    """(stock, price) multipliers a culture puts on one item: every rule that names the item's key, or a word in its
    name, multiplies in. Stock 0 means a shop of that culture never has it."""
    if not culture:
        return 1.0, 1.0
    name = loot._name(entry.get("name")).lower()
    stock = price = 1.0
    for r in culture.get("rules") or []:
        if key in (r.get("items") or []) or any(n.lower() in name for n in r.get("names") or [] if n):
            stock *= float(r.get("stock", 1))
            price *= float(r.get("price", 1))
    return stock, price


def culture_price(culture: dict[str, Any] | None, key: str, entry: dict[str, Any], unit_cp: int) -> int:
    """The price of one item in a shop of this culture (at least 1 cp)."""
    return max(1, round(unit_cp * culture_factor(culture, key, entry)[1]))


def rarity_cap(shop_type: dict[str, Any], wealth: dict[str, Any], location: dict[str, Any]) -> str:
    """The rarest magic item the shop can have: the shop type's usual access, one step up or down for wealth and for
    the location, never below the type's floor (a curio vendor always may have something rare). Shops that sell no
    magic ("None") stay at None."""
    base = shop_type.get("rarity", "None")
    if base == "None":
        return "None"
    i = RARITIES.index(base) + int(wealth.get("rarity_shift", 0)) + int(location.get("rarity_shift", 0))
    floor = RARITIES.index(shop_type.get("min_rarity", "Common"))
    return RARITIES[max(floor, min(i, len(RARITIES) - 1))]


def stock_shop(
    tables: dict[str, Any],
    *,
    shop_type: str,
    wealth: str,
    location_type: str,
    max_rarity: str | None,
    currencies: Sequence[loot.Currency],
    rng: random.Random,
    extra_items: Sequence[str] = (),
    items: dict[str, dict[str, Any]] | None = None,
    culture: str | None = None,
    culture_prices: bool = True,
) -> Stocked:
    """Stock a shop. max_rarity None = from the tables (rarity_cap); else the DM's own cap ("None" = no magic).
    extra_items are the DM's content-pack items, mixed in at a low weight. culture (optional) changes how likely
    items are (and, with culture_prices, their prices) and adds the culture's extra entries for this shop type."""
    items = items if items is not None else catalog.items_catalog()
    st = by_id(tables["shop_types"], shop_type, "shop type")
    w = by_id(tables["wealth"], wealth, "wealth")
    loc = by_id(tables["location_types"], location_type, "location type")
    cult = by_id(tables.get("cultures") or [], culture, "culture") if culture else None
    cap = max_rarity if max_rarity in RARITIES else rarity_cap(st, w, loc)
    gp = loot.gp_in_cp()
    mult = float(loc.get("value_mult", 1))
    lo, hi = w["stock_gp"]
    target = int(rng.uniform(lo, hi) * mult * gp)
    want_lines = rng.randint(*w["lines"])
    out = Stocked(max_rarity=cap, target_cp=target)

    pool: list[tuple[float, dict[str, Any]]] = []
    for e in st.get("entries") or []:
        if "magic" in e and cap == "None":
            continue
        if float(e.get("weight", 1)) > 0:
            pool.append((float(e.get("weight", 1)), e))
    for key in extra_items:
        if key in items:
            pool.append((0.5, {"item": key, "qty": [1, 3]}))
    if cult:
        for e in cult.get("extra") or []:
            if "*" in e.get("shop_types", ["*"]) or shop_type in e.get("shop_types", []):
                pool.append((float(e.get("weight", 1)), e))
        # The culture's stock multipliers on mundane entries (magic items are weighed when one is picked).
        pool = [
            (wt * culture_factor(cult, e["item"], items.get(e["item"], {}))[0] if "item" in e else wt, e)
            for wt, e in pool
        ]
        pool = [(wt, e) for wt, e in pool if wt > 0]
    entry_of = {e["item"]: e for _, e in pool if "item" in e}

    left = target
    by_key: dict[str, loot.Line] = {}

    def add(key: str, entry: dict[str, Any], qty: int, unit: int) -> None:
        nonlocal left
        if cult and culture_prices:
            unit = culture_price(cult, key, entry, unit)
        if key in by_key:
            by_key[key].quantity += qty
        else:
            by_key[key] = loot.Line(
                key=key, name=loot._name(entry.get("name")), group=loot.group_of(entry), quantity=qty,
                unit_value_cp=unit, rarity=loot._name(entry.get("rarity")), user_created=catalog.is_user_created(entry),
                table=st["name"],
            )  # fmt: skip
        left -= qty * unit

    # Staples: what this kind of shop always has, if it is priced at all.
    for key in st.get("staples") or []:
        entry = items.get(key)
        unit = loot.unit_value_cp(entry, items) if entry else None
        if entry and cult and culture_factor(cult, key, entry)[0] == 0:
            continue  # this culture never sells it
        if entry and unit:
            q_lo, q_hi = (entry_of.get(key, {}).get("qty") or [1, 3])[:2]
            add(key, entry, max(1, rng.randint(int(q_lo), int(q_hi))), unit)

    magic_cache: dict[int, list[dict[str, Any]]] = {}
    for _ in range(200):
        if len(by_key) >= want_lines or left <= 0 or not pool:
            break
        idx = rng.choices(range(len(pool)), weights=[x for x, _ in pool])[0]
        e = pool[idx][1]
        if "magic" in e:
            cands = magic_cache.setdefault(idx, loot._magic_candidates({**e["magic"], "max_rarity": cap}, items))
            # One magic item may take most of what's left, but not more than 70% of the whole stock value.
            fits = [c for c in cands if (v := loot.unit_value_cp(c, items)) and v <= min(left, int(target * 0.7))]
            fits = [c for c in fits if c["key"] not in by_key]
            weights = [culture_factor(cult, c["key"], c)[0] for c in fits]
            if not fits or sum(weights) <= 0:
                continue
            pick = rng.choices(fits, weights=weights)[0]
            add(pick["key"], pick, 1, loot.unit_value_cp(pick, items) or 0)
        else:
            key = e["item"]
            entry = items.get(key)
            unit = loot.unit_value_cp(entry, items) if entry else None
            if not entry or not unit or unit > left:
                continue
            q_lo, q_hi = (e.get("qty") or [1, 1])[:2]
            add(key, entry, max(1, min(rng.randint(int(q_lo), int(q_hi)), left // unit)), unit)
    # A rare find: now and then one magic item beyond what the stock's value would allow (a poor curio vendor may
    # still have something rare). Drawn from the shop type's own magic entries, up to the rarity cap.
    magic_entries = [i for i, (_, e) in enumerate(pool) if "magic" in e]
    if magic_entries and rng.random() < float(st.get("rare_find", 0)):
        idx = rng.choice(magic_entries)
        cands = magic_cache.setdefault(idx, loot._magic_candidates({**pool[idx][1]["magic"], "max_rarity": cap}, items))
        cands = [
            c
            for c in cands
            if c["key"] not in by_key and loot.unit_value_cp(c, items) and culture_factor(cult, c["key"], c)[0] > 0
        ]
        if cands:
            # Lean towards the rarest items the shop can have: that is what makes it a find.
            top = max(loot.RARITY_ORDER.index(loot._name(c.get("rarity"))) for c in cands)
            best = [c for c in cands if loot.RARITY_ORDER.index(loot._name(c.get("rarity"))) == top]
            pick = rng.choice(best)
            add(pick["key"], pick, 1, loot.unit_value_cp(pick, items) or 0)
    out.lines = list(by_key.values())
    c_lo, c_hi = w["cash_gp"]
    out.coins = till_coins(int(rng.uniform(c_lo, c_hi) * mult * gp), currencies)
    return out


def till_coins(total_cp: int, currencies: Sequence[loot.Currency]) -> dict[str, int]:
    """A shop's coins on hand: mostly gold, some silver and a little copper for change (at most 500 sp and 200 cp; no
    platinum or electrum; the DM can change them). Exact: the coins add up to total_cp."""
    rate = {c.abbreviation: c.value_in_copper for c in currencies}
    if total_cp <= 0 or not rate:
        return {}
    out: dict[str, int] = {}
    left = total_cp
    for abbr, share, most in (("sp", 0.1, 500), ("cp", 0.02, 200)):
        if abbr in rate:
            n = min(most, int(total_cp * share) // rate[abbr])
            if n:
                out[abbr] = n
                left -= n * rate[abbr]
    for abbr, v in sorted(rate.items(), key=lambda kv: -kv[1]):
        if abbr in ("gp", "sp", "cp") and left >= v:
            n = left // v
            out[abbr] = out.get(abbr, 0) + n
            left -= n * v
    return out
