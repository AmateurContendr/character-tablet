"""Compendium (spells, weapons, creatures, potions): one shape for SRD 5.2.1 and pack entries, with search and filters.

Everything shown comes from the SRD snapshot or the user's own packs (app/content/packs.py); nothing is written
here. `source` says which: "SRD 5.2.1" or the pack's name (the UI labels pack entries "User-created").
"""

from __future__ import annotations

from typing import Any

from app.content import foods
from app.domain import rules
from app.srd import catalog

SRD_SOURCE = "SRD 5.2.1"
APP_SOURCE = foods.APP_SOURCE


def _source(entry: dict[str, Any]) -> str:
    if catalog.is_srd(entry):
        return SRD_SOURCE
    if catalog.is_app_made(entry):
        return APP_SOURCE
    return entry.get("pack") or "User-created"


def _name(v: Any) -> str:
    return (v.get("name") or "") if isinstance(v, dict) else (v or "")


def _components(s: dict[str, Any]) -> str:
    parts = [p for p, on in (("V", s.get("verbal")), ("S", s.get("somatic")), ("M", s.get("material"))) if on]
    text = ", ".join(parts)
    if s.get("material") and s.get("material_specified"):
        text += f" ({s['material_specified']})"
    return text


def spell_summary(s: dict[str, Any]) -> dict[str, Any]:
    return {
        "key": s["key"],
        "name": s["name"],
        "level": s["level"],
        "school": _name(s.get("school")),
        "classes": sorted(_name(c) for c in s.get("classes") or []),
        "casting_time": s.get("casting_time") or "",
        "range": s.get("range_text") or "",
        "duration": s.get("duration") or "",
        "concentration": bool(s.get("concentration")),
        "ritual": bool(s.get("ritual")),
        "source": _source(s),
        "user_created": catalog.is_user_created(s),
        "origin": catalog.item_source(s),
        "homebrew_id": s.get("homebrew_id"),
    }


def spell_detail(s: dict[str, Any]) -> dict[str, Any]:
    return {
        **spell_summary(s),
        "components": _components(s),
        "description": s.get("desc") or "",
        "higher_levels": s.get("higher_level") or "",
        "damage": s.get("damage_roll") or "",
        "damage_types": [str(d).capitalize() for d in s.get("damage_types") or []],
        "saving_throw": (s.get("saving_throw_ability") or "").capitalize(),
        "attack_roll": bool(s.get("attack_roll")),
    }


def search_spells(
    q: str = "",
    level: int | None = None,
    school: str = "",
    cls: str = "",
    concentration: bool | None = None,
    ritual: bool | None = None,
    source: str = "",
) -> list[dict[str, Any]]:
    out = []
    ql = q.strip().lower()
    for s in catalog.spells().values():
        row = spell_summary(s)
        if ql and ql not in row["name"].lower():
            continue
        if level is not None and row["level"] != level:
            continue
        if school and row["school"].lower() != school.lower():
            continue
        if cls and cls.lower() not in (c.lower() for c in row["classes"]):
            continue
        if concentration is not None and row["concentration"] != concentration:
            continue
        if ritual is not None and row["ritual"] != ritual:
            continue
        if source and row["source"] != source:
            continue
        out.append(row)
    return sorted(out, key=lambda r: (r["level"], r["name"]))


def _properties(w: dict[str, Any]) -> list[dict[str, Any]]:
    defs = catalog.weapon_properties()
    out = []
    for p in w.get("properties") or []:
        prop = p.get("property") or {}
        name = prop.get("name") or ""
        desc = prop.get("desc") or (defs.get(name) or {}).get("desc") or ""
        out.append(
            {"name": name, "detail": p.get("detail") or "", "mastery": prop.get("type") == "Mastery", "desc": desc}
        )
    return out


def weapon_summary(w: dict[str, Any]) -> dict[str, Any]:
    props = _properties(w)
    cost = w.get("cost")
    return {
        "key": w["key"],
        "name": w["name"],
        "category": "Simple" if w.get("is_simple") else "Martial",
        "damage": w.get("damage_dice") or "",
        "damage_type": _name(w.get("damage_type")),
        "properties": [p["name"] + (f" ({p['detail']})" if p["detail"] else "") for p in props if not p["mastery"]],
        "mastery": next((p["name"] for p in props if p["mastery"]), ""),
        "range": f"{w['range']}/{w['long_range']}" if w.get("range") else "",
        "cost_gp": float(cost) if cost not in (None, "") else None,
        "weight": float(w["weight"]) if w.get("weight") not in (None, "") else None,
        "source": _source(w),
        "user_created": catalog.is_user_created(w),
        "origin": catalog.item_source(w),
        "homebrew_id": w.get("homebrew_id"),
    }


def weapon_detail(w: dict[str, Any]) -> dict[str, Any]:
    return {**weapon_summary(w), "property_details": _properties(w), "description": w.get("desc") or ""}


def search_weapons(
    q: str = "", category: str = "", prop: str = "", mastery: str = "", source: str = ""
) -> list[dict[str, Any]]:
    out = []
    ql = q.strip().lower()
    for w in catalog.weapons().values():
        row = weapon_summary(w)
        names = [p["name"].lower() for p in _properties(w) if not p["mastery"]]
        if ql and ql not in row["name"].lower():
            continue
        if category and row["category"].lower() != category.lower():
            continue
        if prop and prop.lower() not in names:
            continue
        if mastery and row["mastery"].lower() != mastery.lower():
            continue
        if source and row["source"] != source:
            continue
        out.append(row)
    return sorted(out, key=lambda r: (r["category"] != "Simple", r["name"]))


def _is_potion(i: dict[str, Any]) -> bool:
    # Open5e srd-2024 files potions, oils and philters under the equipment/magic item category "Potion".
    return _name(i.get("category")).lower() == "potion"


def _price(v: Any) -> float | None:
    """Open5e uses 0 for "no price listed" (most magic items), so 0 is shown as no price."""
    try:
        return float(v) or None
    except (TypeError, ValueError):
        return None


def potion_summary(i: dict[str, Any]) -> dict[str, Any]:
    return {
        "key": i["key"],
        "name": i["name"],
        "rarity": _name(i.get("rarity")),
        "cost_gp": _price(i.get("cost")),
        "weight": _price(i.get("weight")),
        "requires_attunement": bool(i.get("requires_attunement")),
        "source": _source(i),
        "user_created": catalog.is_user_created(i),
        "origin": catalog.item_source(i),
        "homebrew_id": i.get("homebrew_id"),
    }


# Items: the SRD equipment list ("mundane") and the SRD magic items, with "Wondrous Item" (the category Open5e's
# srd-2024 copy gives them) apart from the other magic items. Content-pack items with a rarity count as magic.
ITEM_KINDS = {"mundane": "Mundane", "wondrous": "Wondrous item", "magic": "Other magic item"}


def item_kind(i: dict[str, Any]) -> str:
    if _name(i.get("category")).lower() == "wondrous item":
        return "wondrous"
    if i["key"] in catalog.equipment_keys() or not i.get("rarity"):
        return "mundane"
    return "magic"


# Library › Food. The SRD 5.2.1 snapshot has one food item, Rations ("travel-ready food", SRD 5.2.1 › Equipment ›
# Adventuring Gear, key srd-2024_rations). The app adds its own built-in food and drink (app/content/foods.py,
# labelled App-made; some prices come from the SRD 5.2.1 Food, Drink, and Lodging table). Content-pack items count
# as food when their type is one of FOOD_TYPES.
FOOD_SRD_KEYS = frozenset({"srd-2024_rations"})
FOOD_TYPES = frozenset({"food", "drink", "food and drink", "food & drink", "food/drink", "meal", "provisions"})


def is_food(i: dict[str, Any]) -> bool:
    return i["key"] in FOOD_SRD_KEYS or _name(i.get("category")).strip().lower() in FOOD_TYPES


def item_summary(i: dict[str, Any]) -> dict[str, Any]:
    kind = item_kind(i)
    row = {**potion_summary(i), "kind": kind, "kind_label": ITEM_KINDS[kind], "category": _name(i.get("category"))}
    row["app_made"] = catalog.is_app_made(i)
    food = i.get("food")
    row["food"] = (
        {
            "storage": food["storage"],
            "storage_label": food["storage_label"],
            "tags": list(food["tags"]),
            "price": food["price"],
        }
        if isinstance(food, dict)
        else None
    )
    return row


def item_detail(i: dict[str, Any]) -> dict[str, Any]:
    return {
        **item_summary(i),
        "attunement_detail": i.get("attunement_detail") or "",
        "description": i.get("desc") or "",
        "storage_detail": (i.get("food") or {}).get("storage_detail", ""),
        "price_basis": (i.get("food") or {}).get("price_basis", ""),
        "picture": i.get("picture") or "",
    }


def search_items(
    q: str = "",
    kind: str = "",
    category: str = "",
    rarity: str = "",
    source: str = "",
    food: bool = False,
    storage: str = "",
    tag: str = "",
) -> list[dict[str, Any]]:
    ql = q.strip().lower()
    out = []
    for i in catalog.items_catalog().values():
        if food and not is_food(i):
            continue
        row = item_summary(i)
        if ql and ql not in row["name"].lower():
            continue
        if kind and row["kind"] != kind:
            continue
        if category and row["category"].lower() != category.lower():
            continue
        if rarity and row["rarity"].lower() != rarity.lower():
            continue
        if source and row["source"] != source:
            continue
        if storage and (row["food"] or {}).get("storage") != storage:
            continue
        if tag and tag not in (row["food"] or {}).get("tags", []):
            continue
        out.append(row)
    return sorted(out, key=lambda r: (r["name"].lower(), r["key"]))


def potion_detail(i: dict[str, Any]) -> dict[str, Any]:
    return {
        **potion_summary(i),
        "attunement_detail": i.get("attunement_detail") or "",
        "description": i.get("desc") or "",
    }


def potions() -> dict[str, dict[str, Any]]:
    return {k: i for k, i in catalog.items_catalog().items() if _is_potion(i)}


def search_potions(q: str = "", rarity: str = "", source: str = "") -> list[dict[str, Any]]:
    ql = q.strip().lower()
    out = []
    for i in potions().values():
        row = potion_summary(i)
        if ql and ql not in row["name"].lower():
            continue
        if rarity and row["rarity"].lower() != rarity.lower():
            continue
        if source and row["source"] != source:
            continue
        out.append(row)
    return sorted(out, key=lambda r: r["name"])


# Size names in the order SRD 5.2.1 stat blocks use them, for sorting the size filter (labels only, no rule).
_SIZE_ORDER = ("Tiny", "Small", "Medium", "Large", "Huge", "Gargantuan")
_ACTION_GROUPS = (
    ("actions", "ACTION"),
    ("bonus_actions", "BONUS_ACTION"),
    ("reactions", "REACTION"),
    ("legendary_actions", "LEGENDARY_ACTION"),
)


def _cr_label(cr: Any) -> str:
    v = catalog.cr_value(cr)
    return str(v.numerator) if v.denominator == 1 else f"{v.numerator}/{v.denominator}"


def _signed(n: int) -> str:
    return f"+{n}" if n >= 0 else str(n)


def creature_summary(c: dict[str, Any]) -> dict[str, Any]:
    return {
        "key": c["key"],
        "name": c["name"],
        "cr": _cr_label(c.get("challenge_rating")),
        "cr_value": float(catalog.cr_value(c.get("challenge_rating"))),
        "type": _name(c.get("type")),
        "size": _name(c.get("size")),
        "alignment": c.get("alignment") or "",
        "armor_class": c.get("armor_class"),
        "hit_points": c.get("hit_points"),
        "xp": catalog.creature_xp(c["key"]),
        "source": _source(c),
        "user_created": catalog.is_user_created(c),
        "origin": catalog.item_source(c),
        "homebrew_id": c.get("homebrew_id"),
    }


def _speed(sp: dict[str, Any]) -> str:
    unit = "ft." if (sp.get("unit") or "feet") == "feet" else sp.get("unit")
    parts = [f"{sp.get('walk') or 0} {unit}"]
    for mode in ("burrow", "climb", "fly", "swim"):
        if sp.get(mode):
            hover = " (hover)" if mode == "fly" and sp.get("hover") else ""
            parts.append(f"{mode.capitalize()} {sp[mode]} {unit}{hover}")
    return ", ".join(parts)


def _senses(c: dict[str, Any]) -> str:
    parts = [
        f"{s.capitalize()} {c[f'{s}_range']} ft."
        for s in ("blindsight", "darkvision", "tremorsense", "truesight")
        if c.get(f"{s}_range")
    ]
    return ", ".join(parts)


def _usage(a: dict[str, Any]) -> str:
    """Label for the Open5e `usage_limits` field, unless the SRD name already carries it."""
    u = a.get("usage_limits") or {}
    name = a.get("name") or ""
    if not u or "(" in name:
        return ""
    if u.get("type") in ("RECHARGE", "RECHARGE_ON_ROLL"):
        n = u.get("param")
        return f"Recharge {n}" if n == 6 else f"Recharge {n}–6"
    if u.get("type") == "PER_DAY":
        return f"{u.get('param')}/Day"
    return ""


def creature_detail(c: dict[str, Any]) -> dict[str, Any]:
    scores = c.get("ability_scores") or {}
    mods = rules.modifiers(scores)
    saves = c.get("saving_throws_all") or c.get("saving_throws") or {}
    ri = c.get("resistances_and_immunities") or {}
    skills = c.get("skill_bonuses") or {}
    skill_names = {s.key: s.name for s in catalog.rules().skills}
    actions = sorted(c.get("actions") or [], key=lambda a: a.get("order_in_statblock") or 0)
    groups: dict[str, list[dict[str, str]]] = {g: [] for g, _ in _ACTION_GROUPS}
    for g, t in _ACTION_GROUPS:
        for a in actions:
            if (a.get("action_type") or "ACTION") == t:
                groups[g].append({"name": a["name"], "usage": _usage(a), "desc": a.get("desc") or ""})
    return {
        **creature_summary(c),
        "portrait": c.get("portrait") or "",
        "armor_detail": c.get("armor_detail") or "",
        "hit_dice": c.get("hit_dice") or "",
        "speed": _speed(c.get("speed") or {}),
        "initiative": _signed(
            c.get("initiative_bonus") if c.get("initiative_bonus") is not None else mods["dexterity"]
        ),
        "abilities": [
            {
                "ability": a,
                "abbr": catalog.ABILITY_ABBR[a].upper(),
                "score": scores.get(a, 10),
                "mod": _signed(mods[a]),
                "save": _signed(saves.get(a, mods[a])),
            }
            for a in catalog.ABILITIES
        ],
        "skills": [f"{skill_names.get(k, k)} {_signed(v)}" for k, v in sorted(skills.items())],
        "vulnerabilities": ri.get("damage_vulnerabilities_display") or "",
        "resistances": ri.get("damage_resistances_display") or "",
        "immunities": "; ".join(
            x for x in (ri.get("damage_immunities_display"), ri.get("condition_immunities_display")) if x
        ),
        "senses": _senses(c),
        "passive_perception": c.get("passive_perception"),
        "languages": (c.get("languages") or {}).get("as_string") or "",
        "experience_points": c.get("experience_points"),
        "proficiency_bonus": _signed(rules.proficiency_bonus_for_cr(c.get("challenge_rating"))),
        "traits": [{"name": t["name"], "desc": t.get("desc") or ""} for t in c.get("traits") or []],
        **groups,
    }


def search_creatures(
    q: str = "", cr_min: str = "", cr_max: str = "", type: str = "", size: str = "", source: str = ""
) -> list[dict[str, Any]]:
    lo = catalog.cr_value(cr_min) if cr_min else None
    hi = catalog.cr_value(cr_max) if cr_max else None
    ql = q.strip().lower()
    out = []
    for c in catalog.creatures().values():
        row = creature_summary(c)
        cr = catalog.cr_value(c.get("challenge_rating"))
        if ql and ql not in row["name"].lower():
            continue
        if lo is not None and cr < lo or hi is not None and cr > hi:
            continue
        if type and row["type"].lower() != type.lower():
            continue
        if size and row["size"].lower() != size.lower():
            continue
        if source and row["source"] != source:
            continue
        out.append(row)
    return sorted(out, key=lambda r: r["name"])


# --- Library tables: the Source filter (origin) and column sorting, shared by every list. ---------------------------

# origin: "srd" (SRD 5.2.1), "app" (App-made, the built-in food) or "custom" (User-created: packs and homebrew).
ORIGINS = ("srd", "app", "custom")
# Sortable columns: sort=<column> sorts low to high (A to Z), sort=-<column> high to low. Entries with no value for the
# column (an item with no listed price, say) always come last.
SORT_FIELDS = {
    "name": "name",
    "value": "cost_gp",
    "weight": "weight",
    "level": "level",
    "cr": "cr_value",
    "ac": "armor_class",
    "hp": "hit_points",
    "keeps": "food",
    "type": "type",  # creature type (Aberration, Beast, ...), A to Z
}


def _keeps_order() -> dict[str, int]:
    # The built-in food list gives its storage kinds from longest-lasting to shortest (foods.json "storage").
    return {s["id"]: n for n, s in enumerate(foods.attribute_options()["storage"])}


def _sort_value(row: dict[str, Any], column: str) -> Any:
    if column == "name":
        return row["name"].lower()
    if column == "type":
        return (row.get("type") or "").lower() or None
    if column == "keeps":
        return _keeps_order().get((row.get("food") or {}).get("storage", ""))
    return row.get(SORT_FIELDS[column])


def arrange(rows: list[dict[str, Any]], origin: str = "", sort: str = "") -> list[dict[str, Any]]:
    """Keep only rows from one origin and sort them by a column (each if given). ValueError on a bad one."""
    if origin and origin not in ORIGINS:
        raise ValueError(f"Unknown source {origin!r}")
    if origin:
        rows = [r for r in rows if r.get("origin") == origin]
    if not sort:
        return rows
    desc = sort.startswith("-")
    column = sort.lstrip("-")
    if column not in SORT_FIELDS:
        raise ValueError(f"Can't sort by {column!r}")
    by_name = sorted(rows, key=lambda r: (r["name"].lower(), r["key"]))
    have = [r for r in by_name if _sort_value(r, column) is not None]
    missing = [r for r in by_name if _sort_value(r, column) is None]
    # Stable sort: rows with equal values stay A to Z by name, in either direction.
    return sorted(have, key=lambda r: _sort_value(r, column), reverse=desc) + missing


def search_conditions(q: str = "") -> list[dict[str, Any]]:
    """SRD 5.2.1 conditions (Open5e srd-2024 conditions), with their full text. Packs don't add conditions."""
    ql = q.strip().lower()
    out = [
        {"key": c["key"], "name": c["name"], "description": c.get("desc") or "", "source": SRD_SOURCE}
        for c in catalog.conditions().values()
        if not ql or ql in c["name"].lower() or ql in (c.get("desc") or "").lower()
    ]
    return sorted(out, key=lambda r: r["name"])


def filters(extra_sources: list[str] | None = None, packs: set[str] | None = None) -> dict[str, Any]:
    """Filter choices. `packs`: the content-pack keys this viewer sees (None = all)."""
    spells = [spell_summary(s) for s in catalog.spells().values()]
    weapons = list(catalog.weapons().values())
    props = sorted({p["name"] for w in weapons for p in _properties(w) if not p["mastery"] and p["name"]})
    masteries = sorted({p["name"] for w in weapons for p in _properties(w) if p["mastery"] and p["name"]})
    pack_names = [p["name"] for p in catalog.packs().packs if packs is None or p["key"] in packs]
    sources = [SRD_SOURCE] + pack_names + sorted(set(extra_sources or []))
    creatures = list(catalog.creatures().values())
    sizes = {_name(c.get("size")) for c in creatures}
    crs = sorted({catalog.cr_value(c.get("challenge_rating")) for c in creatures})
    # Rarities in the SRD's own order: Open5e gives each rarity a `rank`.
    ranks = {_name(i.get("rarity")): (i["rarity"].get("rank") or 99) for i in potions().values() if i.get("rarity")}
    items = list(catalog.items_catalog().values())
    item_ranks = {_name(i["rarity"]): (i["rarity"].get("rank") or 99) for i in items if i.get("rarity")}
    return {
        "spell_levels": sorted({s["level"] for s in spells}),
        "schools": sorted({s["school"] for s in spells if s["school"]}),
        "classes": sorted({c for s in spells for c in s["classes"]}),
        "weapon_properties": props,
        "masteries": masteries,
        "creature_types": sorted({_name(c.get("type")) for c in creatures}),
        "sizes": [x for x in _SIZE_ORDER if x in sizes] + sorted(sizes - set(_SIZE_ORDER)),
        "challenge_ratings": [_cr_label(v) for v in crs],
        "potion_rarities": sorted(ranks, key=lambda r: (ranks[r], r)),
        "item_kinds": [{"value": k, "label": v} for k, v in ITEM_KINDS.items()],
        "item_categories": sorted({_name(i.get("category")) for i in items if i.get("category")}),
        "item_rarities": sorted(item_ranks, key=lambda r: (item_ranks[r], r)),
        "sources": sources,
        "food_storage": foods.attribute_options()["storage"],
        "food_tags": foods.attribute_options()["tags"],
    }
