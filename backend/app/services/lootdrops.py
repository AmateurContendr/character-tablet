"""Loot Drops add-on: loot tables, attribute options, encounter-based suggestions, generating and saving drops.

The built-in loot tables are original writing (app/data/addons/loot-drops/tables.json, "loot-tables/1"); every item
they name is an SRD 5.2.1 Compendium key, checked when the tables load. Content-pack items can be mixed in. The pure
rules (prices, filling a drop) are in app.domain.loot.
"""

from __future__ import annotations

import functools
import json
import re
from collections.abc import Collection
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.domain import loot as rules
from app.domain.tablerolls import TableRolls
from app.models import NPC, Creature, LootDrop, Player
from app.services import encounters, money, packaccess
from app.srd import catalog

KEY = "loot-drops"
TABLES_FILE = Path(__file__).resolve().parent.parent / "data" / "addons" / KEY / "tables.json"
# House default for the gold suggestion (see DECISIONS.md): 0.2 gp per XP of the enemies. Not from the SRD.
DEFAULT_GP_PER_XP = 0.2
FORMULA_NOTE = (
    "House formula, not from the SRD (it has no treasure-by-XP table): enemy XP × gold per XP. "
    "Change the rate in the Loot Drops settings, or type your own value."
)

# Words in an enemy's name, role, faction or tags that point to a faction type. Our own list, not SRD text.
FACTION_WORDS: dict[str, tuple[str, ...]] = {
    "Military": ("guard", "soldier", "knight", "warrior", "veteran", "infantry", "army", "militia"),
    "Church": ("priest", "acolyte", "cult", "temple", "cleric", "fanatic", "monk", "zealot", "inquisitor"),
    "Village": ("commoner", "villager", "farmer", "peasant", "townsfolk", "miller", "innkeeper", "shepherd"),
    "Criminal": ("bandit", "thug", "tough", "pirate", "spy", "assassin", "thief", "smuggler", "brigand", "gang"),
    "Noble": ("noble", "lord", "lady", "courtier", "merchant", "baron", "duke", "count"),
    "Arcane": ("mage", "wizard", "sorcer", "warlock", "apprentice", "enchanter", "necromancer", "evoker"),
    "Wilderness": ("scout", "druid", "hunter", "ranger", "trapper", "berserker", "nomad", "tribe"),
}


@functools.cache
def tables() -> dict[str, Any]:
    data = json.loads(TABLES_FILE.read_text(encoding="utf-8"))
    if data.get("schema") != "loot-tables/1":
        raise ValueError(f"{TABLES_FILE} is not a loot-tables/1 file")
    items = catalog.items_catalog()
    for t in data["tables"]:
        for e in t["entries"]:
            if "item" in e and (e["item"] not in items or catalog.is_user_created(items[e["item"]])):
                raise ValueError(f"Loot table {t['id']!r} names an unknown SRD or built-in food item {e['item']!r}")
    return data


def creature_types() -> list[str]:
    seen = set()
    for c in catalog.creatures().values():
        t = c.get("type")
        name = t.get("name") if isinstance(t, dict) else t
        if name:
            seen.add(name)
    return sorted(seen)


def options(settings: dict[str, Any]) -> dict[str, Any]:
    data = tables()
    return {
        "species": sorted(s["name"] for s in catalog.species().values()),
        "creature_types": creature_types(),
        "classes": sorted(c.name for c in catalog.classes().values()),
        "factions": data["factions"],
        "gp_per_xp": gp_per_xp(settings),
        "default_gp_per_xp": DEFAULT_GP_PER_XP,
        "formula": FORMULA_NOTE,
        "tables": [
            {k: t.get(k) for k in ("id", "name", "description", "races", "classes", "factions")} for t in data["tables"]
        ],
        "pack_items": len(pack_item_keys()),
    }


def gp_per_xp(settings: dict[str, Any]) -> float:
    try:
        v = float(settings.get("gp_per_xp", DEFAULT_GP_PER_XP))
    except (TypeError, ValueError):
        v = DEFAULT_GP_PER_XP
    return v if v >= 0 else DEFAULT_GP_PER_XP


def pack_item_keys(campaign_packs: Collection[str] = ()) -> list[str]:
    """Content-pack items with a price. Homebrew is left out: it belongs to one account, and loot and shops are
    generated without knowing whose homebrew the campaign may use. A book pack's items (private to one account) are
    in only when the campaign runs on it."""
    hidden = packaccess.private_keys() - set(campaign_packs)
    return [
        k
        for k, e in catalog.items_catalog().items()
        if catalog.is_user_created(e)
        and "homebrew_id" not in e
        and e.get("document") not in hidden
        and rules.unit_value_cp(e)
    ]


def _type_of(statblock_key: str | None) -> str:
    sb = catalog.creatures().get(statblock_key or "") or {}
    t = sb.get("type")
    return (t.get("name") if isinstance(t, dict) else t) or ""


def _factions_in(text: str) -> set[str]:
    low = text.lower()
    return {f for f, words in FACTION_WORDS.items() if any(re.search(rf"\b{w}", low) for w in words)}


def suggest(enemies: list[Creature], plan: list[dict[str, Any]], enemy_xp: int, settings: dict[str, Any]) -> dict:
    """Loot attributes for an encounter's enemies: races (species and creature types), classes, faction types, and
    a gold value from the house formula."""
    species = {s.lower(): s for s in (x["name"] for x in catalog.species().values())}
    class_names = {c.name.lower(): c.name for c in catalog.classes().values()}
    races: list[str] = []
    classes: list[str] = []
    factions: set[str] = set()

    def add(lst: list[str], v: str) -> None:
        if v and v not in lst:
            lst.append(v)

    for c in enemies:
        if isinstance(c, Player):
            continue
        race = (c.race or "").strip().lower()
        for low, name in species.items():
            if low in race:
                add(races, name)
        if isinstance(c, NPC):
            add(races, _type_of(c.statblock_key))
            for low, name in class_names.items():
                if low in (c.npc_class or "").lower():
                    add(classes, name)
            sb_name = (catalog.creatures().get(c.statblock_key or "") or {}).get("name", "")
            factions |= _factions_in(" ".join([c.name, c.role or "", c.faction or "", " ".join(c.tags or []), sb_name]))
    for p in plan:
        if p.get("side", "enemy") != "enemy":
            continue
        add(races, _type_of(p["statblock_key"]))
        factions |= _factions_in((catalog.creatures().get(p["statblock_key"]) or {}).get("name", ""))
    rate = gp_per_xp(settings)
    order = tables()["factions"]
    return {
        "races": races,
        "classes": classes,
        "factions": [f for f in order if f in factions],
        "enemy_xp": enemy_xp,
        "gp_per_xp": rate,
        "value_gp": rules.suggest_value_gp(enemy_xp, rate),
        "formula": FORMULA_NOTE,
    }


def campaign_currencies(db: Session, cid: int) -> list[rules.Currency]:
    """The coins generated loot and shop tills can hold. Electrum only where the campaign uses it (from a pack)."""
    return [
        rules.Currency(c.abbreviation, c.value_in_copper)
        for c in money.currencies(db, cid).values()
        if c.standard and (c.abbreviation != "ep" or money.is_active(c))
    ]


def generate(
    db: Session,
    cid: int,
    *,
    races: list[str],
    classes: list[str],
    factions: list[str],
    value_gp: float,
    include_pack_items: bool,
    rolls: TableRolls,
) -> dict[str, Any]:
    cur = campaign_currencies(db, cid)
    drop = rules.generate(
        tables()["tables"],
        races=races,
        classes=classes,
        factions=factions,
        value_cp=int(round(value_gp * rules.gp_in_cp())),
        currencies=cur,
        rolls=rolls,
        extra_items=pack_item_keys(packaccess.of_campaign(db, cid)) if include_pack_items else (),
    )
    lines = [x.as_dict() for x in drop.lines]
    return {
        "lines": lines,
        "coins": drop.coins,
        "tables": drop.tables,
        **totals(db, cid, lines, drop.coins),
    }


GROUPS = ("Gear", "Weapon", "Armor", "Potion", "Magic item")


def clean_lines(lines: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Price and describe each line from the Compendium (never trusting the client's numbers for Compendium items).
    A line without a Compendium key is the DM's own item: its name, group and value are what the DM typed."""
    items = catalog.items_catalog()
    out = []
    for ln in lines:
        qty = max(1, min(int(ln.get("quantity") or 1), 100000))
        key = ln.get("key")
        if key:
            e = items.get(key)
            if e is None:
                raise HTTPException(422, f"Unknown Compendium item {key!r}")
            out.append(
                {
                    "key": key,
                    "name": e["name"],
                    "group": rules.group_of(e),
                    "quantity": qty,
                    "unit_value_cp": rules.unit_value_cp(e, items) or 0,
                    "rarity": (e.get("rarity") or {}).get("name", "") if isinstance(e.get("rarity"), dict) else "",
                    "user_created": catalog.is_user_created(e),
                    "table": str(ln.get("table") or "")[:120],
                    "description": "",
                }
            )
        else:
            name = str(ln.get("name") or "").strip()[:200]
            if not name:
                raise HTTPException(422, "Your own item needs a name")
            group = ln.get("group") if ln.get("group") in GROUPS else "Gear"
            out.append(
                {
                    "key": None,
                    "name": name,
                    "group": group,
                    "quantity": qty,
                    "unit_value_cp": max(0, min(_own_value_cp(ln), 10**10)),
                    "rarity": "",
                    "user_created": True,
                    "table": "",
                    "description": str(ln.get("description") or "")[:2000],
                }
            )
    return out


def _own_value_cp(ln: dict[str, Any]) -> int:
    if ln.get("unit_value_gp") is not None:
        return int(round(float(ln["unit_value_gp"]) * rules.gp_in_cp()))
    return int(ln.get("unit_value_cp") or 0)


def clean_coins(db: Session, cid: int, coins: dict[str, Any]) -> dict[str, int]:
    have = money.currencies(db, cid)
    out = {}
    for a, n in (coins or {}).items():
        n = int(n or 0)
        if n < 0:
            raise HTTPException(422, "Coins can't be negative")
        if n and a not in have:
            raise HTTPException(422, f"This campaign has no coin {a!r}")
        if n:
            out[a] = n
    return out


def totals(db: Session, cid: int, lines: list[dict[str, Any]], coins: dict[str, int]) -> dict[str, Any]:
    cur = [rules.Currency(c.abbreviation, c.value_in_copper) for c in money.currencies(db, cid).values()]
    total = rules.total_cp(lines, coins, cur)
    goods = rules.total_cp(lines, {}, cur)
    return {"total_cp": total, "goods_cp": goods, "coins_cp": total - goods, "total_gp": total / rules.gp_in_cp()}


def drop_out(db: Session, d: LootDrop) -> dict[str, Any]:
    from app.models import Encounter

    enc = db.get(Encounter, d.encounter_id) if d.encounter_id else None
    return {
        "id": d.id,
        "name": d.name,
        "attributes": d.attributes or {},
        "lines": d.lines or [],
        "coins": d.coins or {},
        "tables": d.tables or [],
        "notes": d.notes or "",
        "encounter_id": d.encounter_id,
        "encounter_name": enc.name if enc else None,
        "created_at": d.created_at,
        "updated_at": d.updated_at,
        **totals(db, d.campaign_id, d.lines or [], d.coins or {}),
    }


def enemies_of(db: Session, cid: int, roster) -> tuple[list[Creature], list[dict[str, Any]], int]:
    friendly, enemy, plan = encounters.check_roster(db, cid, roster)
    d = encounters.difficulty(friendly, enemy, plan)
    return enemy, plan, d["enemy_xp"]
