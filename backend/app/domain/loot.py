"""Pure rules of the Loot Drops add-on: what a Compendium item is worth, and filling a Loot Drop to a gold value.

The loot tables (which items fit which foe) are original writing for this app, not SRD text
(app/data/addons/loot-drops/tables.json). Prices come from the SRD 5.2.1 Compendium: an equipment item's own cost,
and for a magic item SRD 5.2.1 › Magic Items › Magic Item Rarity › "Magic Item Rarities and Values" (page 205):
the rarity's value, halved for a consumable item other than a Spell Scroll, plus the cost of an incorporated item
that has a purchase cost in "Equipment" (e.g. the armor of +1 Armor).

How a drop is filled (the weights, the coin share and the coin mix) is this app's own house method; see
DECISIONS.md. The app rolls nothing: every table roll is the DM's own, asked for through app.domain.tablerolls, and
the DM edits the result before saving it.
"""

from __future__ import annotations

import math
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from typing import Any

from app.domain.tablerolls import RollStopped, TableRolls
from app.srd import catalog

RARITY_ORDER = ("Common", "Uncommon", "Rare", "Very Rare", "Legendary")
MAX_LINES = 8


def gp_in_cp() -> int:
    # SRD 5.2.1 › Equipment › Coins › Coin Values table (parsed by catalog.rules()).
    return catalog.rules().coin_values_cp["gp"]


def _name(v: Any) -> str:
    return (v.get("name") if isinstance(v, dict) else v) or ""


def is_magic(entry: dict[str, Any]) -> bool:
    return bool(entry.get("rarity"))


def is_consumable(entry: dict[str, Any]) -> bool:
    """Potions (and oils) and magic ammunition are the consumables the SRD's footnote halves."""
    return _name(entry.get("category")) == "Potion" or _name(entry.get("name")).startswith("Ammunition")


def group_of(entry: dict[str, Any]) -> str:
    """How a line is grouped on the table: Potion, Weapon, Armor, Magic item or Gear."""
    cat = _name(entry.get("category"))
    if cat == "Potion":
        return "Potion"
    if is_magic(entry):
        return "Magic item"
    if cat in ("Weapon", "Ammunition"):
        return "Weapon"
    if cat == "Armor":
        return "Armor"
    return "Gear"


def unit_value_cp(entry: dict[str, Any], items: dict[str, dict[str, Any]] | None = None) -> int | None:
    """Value of one of this Compendium item in copper; None when it has no value (an Artifact, or no price)."""
    gp = gp_in_cp()
    if is_magic(entry):
        rarity = _name(entry.get("rarity"))
        base = catalog.magic_item_values_gp().get(rarity)
        if base is None:
            return None
        value = base * gp
        if is_consumable(entry):
            value //= 2  # "*Halve the value for a consumable item other than a Spell Scroll."
        items = items if items is not None else catalog.items_catalog()
        for part in ("armor", "weapon"):
            key = (entry.get(part) or {}).get("key") if isinstance(entry.get(part), dict) else None
            if key and key in items and not is_magic(items[key]):
                value += unit_value_cp(items[key], items) or 0
        return value
    cost = entry.get("cost")
    try:
        cp = round(float(cost) * gp) if cost not in (None, "") else 0
    except (TypeError, ValueError):
        cp = 0
    return cp or None


@dataclass
class Line:
    key: str | None
    name: str
    group: str
    quantity: int
    unit_value_cp: int
    rarity: str = ""
    user_created: bool = False
    table: str = ""

    def as_dict(self) -> dict[str, Any]:
        return {
            "key": self.key,
            "name": self.name,
            "group": self.group,
            "quantity": self.quantity,
            "unit_value_cp": self.unit_value_cp,
            "rarity": self.rarity,
            "user_created": self.user_created,
            "table": self.table,
        }


@dataclass
class Drop:
    lines: list[Line] = field(default_factory=list)
    coins: dict[str, int] = field(default_factory=dict)
    tables: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class Currency:
    abbreviation: str
    value_in_copper: int


def _norm(values: Iterable[str]) -> set[str]:
    return {v.strip().lower() for v in values if v and v.strip()}


def matching_tables(
    tables: Sequence[dict[str, Any]], races: Iterable[str], classes: Iterable[str], factions: Iterable[str]
) -> list[tuple[dict[str, Any], float]]:
    """Tables that fit the attributes, each with a weight (how many of race / class / faction it matched). The
    general table (no attributes of its own) always joins in: fully when nothing else fits, at half weight else."""
    want = {"races": _norm(races), "classes": _norm(classes), "factions": _norm(factions)}
    out: list[tuple[dict[str, Any], float]] = []
    general: list[dict[str, Any]] = []
    for t in tables:
        if not (t.get("races") or t.get("classes") or t.get("factions")):
            general.append(t)
            continue
        hits = sum(1 for k, w in want.items() if w & _norm(t.get(k) or []))
        if hits:
            out.append((t, float(hits)))
    out += [(t, 0.5 if out else 1.0) for t in general]
    return out


def _magic_candidates(spec: dict[str, Any], items: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    cat = spec.get("category")
    names = [n.lower() for n in spec.get("names") or []]
    top = RARITY_ORDER.index(spec["max_rarity"]) if spec.get("max_rarity") in RARITY_ORDER else len(RARITY_ORDER) - 1
    out = []
    for key, e in items.items():
        if not is_magic(e) or not catalog.is_srd(e):
            continue
        if cat and _name(e.get("category")) != cat:
            continue
        r = _name(e.get("rarity"))
        if r not in RARITY_ORDER or RARITY_ORDER.index(r) > top:
            continue
        if names and not any(n in _name(e.get("name")).lower() for n in names):
            continue
        out.append({**e, "key": key})
    return out


def split_coins(total_cp: int, currencies: Sequence[Currency]) -> dict[str, int]:
    """Share coins out over the campaign's coins: mostly gold, some silver and copper, and platinum in big
    hauls. Exact: the coins add up to total_cp (the smallest coin takes any remainder)."""
    if total_cp <= 0 or not currencies:
        return {}
    by = sorted(currencies, key=lambda c: -c.value_in_copper)
    abbr = {c.abbreviation.lower(): c for c in by}
    gp = gp_in_cp()
    gold = total_cp / gp
    shares: dict[str, float] = {}
    if gold >= 1000 and "pp" in abbr:
        shares = {"pp": 0.3, "gp": 0.55, "sp": 0.1, "cp": 0.05}
    elif gold >= 10:
        shares = {"gp": 0.7, "sp": 0.2, "cp": 0.1}
    else:
        shares = {"gp": 0.4, "sp": 0.4, "cp": 0.2}
    shares = {k: v for k, v in shares.items() if k in abbr}
    norm = sum(shares.values()) or 1.0
    out: dict[str, int] = {}
    left = total_cp
    for c in by:
        k = c.abbreviation.lower()
        if k not in shares:
            continue
        n = int(total_cp * shares[k] / norm) // c.value_in_copper
        if n > 0:
            out[c.abbreviation] = n
            left -= n * c.value_in_copper
    # Whatever is left goes to the biggest coins that fit, then the smallest coin.
    for c in by:
        if left <= 0:
            break
        n = left // c.value_in_copper
        if n:
            out[c.abbreviation] = out.get(c.abbreviation, 0) + n
            left -= n * c.value_in_copper
    return out


def generate(
    tables: Sequence[dict[str, Any]],
    *,
    races: Iterable[str] = (),
    classes: Iterable[str] = (),
    factions: Iterable[str] = (),
    value_cp: int,
    currencies: Sequence[Currency],
    rolls: TableRolls,
    extra_items: Sequence[str] = (),
    items: dict[str, dict[str, Any]] | None = None,
) -> Drop:
    """Fill a Loot Drop worth about value_cp from the tables that fit. extra_items are more Compendium keys (the
    DM's content-pack items) mixed in at a low weight. Each item takes a roll on the pooled tables, then one for which
    magic item or how many when that is open; only entries the value still covers are on the table, so no roll is
    wasted. The DM may stop before any item: what is left becomes coins."""
    items = items if items is not None else catalog.items_catalog()
    chosen = matching_tables(tables, races, classes, factions)
    drop = Drop(tables=[t["name"] for t, _ in chosen])
    if value_cp <= 0:
        return drop
    weight_sum = sum(w for _, w in chosen) or 1.0
    coin_share = sum(float(t.get("coin_share", 0.65)) * w for t, w in chosen) / weight_sum

    # The pool: (weight, table name, entry).
    pool: list[tuple[float, str, dict[str, Any]]] = []
    for t, w in chosen:
        for e in t.get("entries") or []:
            if float(e.get("weight", 1)) > 0:
                pool.append((float(e.get("weight", 1)) * w, t["name"], e))
    for key in extra_items:
        if key in items:
            pool.append((0.5, "Your content packs", {"item": key}))

    left = value_cp
    goods_left = int(value_cp * (1 - coin_share))
    magic = {i: _magic_candidates(e["magic"], items) for i, (_, _, e) in enumerate(pool) if "magic" in e}
    by_key: dict[str, Line] = {}

    def magic_fits(i: int) -> list[dict[str, Any]]:
        # Magic may use most of the whole value (not just the goods' share), but not all of it.
        most = min(left, int(value_cp * 0.75))
        return [c for c in magic[i] if c["key"] not in by_key and (v := unit_value_cp(c, items)) and v <= most]

    def in_reach(i: int, e: dict[str, Any]) -> bool:
        if "magic" in e:
            return bool(magic_fits(i))
        unit = unit_value_cp(items[e["item"]], items) if e["item"] in items else None
        return bool(unit) and unit <= goods_left and e["item"] not in by_key

    while len(by_key) < MAX_LINES and goods_left > 0:
        n = len(by_key) + 1
        table = [(w, (i, tname, e)) for i, (w, tname, e) in enumerate(pool) if in_reach(i, e)]
        if not table:
            break
        try:
            i, tname, e = rolls.weighted(f"item-{n}", f"Item {n}: roll on the loot tables", table, can_stop=True)
        except RollStopped:
            break
        if "magic" in e:
            kind = e["magic"].get("category")
            rolls.outcome(f"A magic item ({kind})" if kind else "A magic item")
            entry = rolls.pick(
                f"item-{n}-magic-{i}", "Which magic item is it?", magic_fits(i), lambda c: _name(c["name"])
            )
            key, qty, unit = entry["key"], 1, unit_value_cp(entry, items) or 0
        else:
            key, entry = e["item"], items[e["item"]]
            name = _name(entry.get("name"))
            rolls.outcome(name)
            unit = unit_value_cp(entry, items) or 1
            lo, hi = (int(x) for x in (e.get("qty") or [1, 1])[:2])
            hi = max(1, min(hi, goods_left // unit))
            qty = rolls.pick(
                f"item-{n}-count-{key}",
                f"How many? ({name})",
                range(max(1, min(lo, hi)), hi + 1),
                lambda q, name=name: f"{q} × {name}",
            )
        by_key[key] = Line(
            key=key,
            name=_name(entry.get("name")),
            group=group_of(entry),
            quantity=qty,
            unit_value_cp=unit,
            rarity=_name(entry.get("rarity")),
            user_created=catalog.is_user_created(entry),
            table=tname,
        )
        left -= qty * unit
        goods_left -= qty * unit
    drop.lines = list(by_key.values())
    drop.coins = split_coins(max(0, left), currencies)
    return drop


def total_cp(lines: Iterable[dict[str, Any]], coins: dict[str, int], currencies: Sequence[Currency]) -> int:
    rate = {c.abbreviation: c.value_in_copper for c in currencies}
    goods = sum(int(x.get("unit_value_cp") or 0) * int(x.get("quantity") or 0) for x in lines)
    return goods + sum(int(n) * rate.get(a, 0) for a, n in coins.items())


def suggest_value_gp(enemy_xp: int, gp_per_xp: float) -> int:
    """House formula (not from the SRD, which has no treasure-by-XP table): enemy XP × gold per XP, rounded to a
    tidy number. The DM sets the rate per campaign and can override every suggestion."""
    raw = max(0.0, enemy_xp * gp_per_xp)
    if raw < 10:
        return math.ceil(raw)
    step = 10 ** max(0, int(math.log10(raw)) - 1)
    return int(round(raw / step) * step)
