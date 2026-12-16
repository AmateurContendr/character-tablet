"""Homebrew: creatures, spells, weapons and items a user makes in the Library, from blank or from a Library entry.

Homebrew rows (models.HomebrewEntry) hold the content-pack shapes (app/content/packs.py), so they are checked by the
same rules and converted by the same code into the Open5e shapes the rest of the app reads. They live in the
database (backend/var, never committed), belong to the account that made them, and show in the Library labelled
"User-created".

The catalog (app/srd/catalog.py) must not read the database, so this module keeps the converted entries in memory:
`refresh(db)` rebuilds them at start-up and after every change, and catalog.homebrew() returns them.

Keys are `homebrew_<id>`, so renaming an entry keeps every campaign link to it.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.content import packs

KINDS = ("creatures", "spells", "weapons", "items")
MODELS: dict[str, type[BaseModel]] = {
    "creatures": packs.PackCreature,
    "spells": packs.PackSpell,
    "weapons": packs.PackWeapon,
    "items": packs.PackItem,
}
PREFIX = "homebrew_"


@dataclass
class Homebrew:
    spells: list[dict[str, Any]] = field(default_factory=list)
    weapons: list[dict[str, Any]] = field(default_factory=list)
    items: list[dict[str, Any]] = field(default_factory=list)
    creatures: list[dict[str, Any]] = field(default_factory=list)
    owners: dict[str, int] = field(default_factory=dict)  # Library key -> owner's user id


_current = Homebrew()


def current() -> Homebrew:
    return _current


def key_for(entry_id: int) -> str:
    return f"{PREFIX}{entry_id}"


def source_name(username: str | None) -> str:
    return f"Homebrew ({username})" if username else "Homebrew"


def validate(kind: str, data: dict[str, Any]) -> dict[str, Any]:
    """Check the fields with the content-pack rules; returns the cleaned data (raises pydantic.ValidationError)."""
    return MODELS[kind].model_validate(data).model_dump()


def convert(kind: str, entry_id: int, owner_id: int, source: str, data: dict[str, Any]) -> dict[str, Any]:
    """One homebrew row in the Library's Open5e shape (for weapons: {"weapon", "item"})."""
    doc = f"homebrew-u{owner_id}"
    key = key_for(entry_id)
    model = MODELS[kind].model_validate(data)
    out: dict[str, Any]
    if kind == "spells":
        out = packs._spell(source, doc, model)  # type: ignore[arg-type]
    elif kind == "items":
        out = packs._item(source, doc, model)  # type: ignore[arg-type]
    elif kind == "creatures":
        out = packs._creature(source, doc, model)  # type: ignore[arg-type]
    else:
        pair = packs._weapon(source, doc, model)  # type: ignore[arg-type]
        for part in pair.values():
            part.update(key=key, homebrew_id=entry_id, homebrew_owner=owner_id)
        return pair
    out.update(key=key, homebrew_id=entry_id, homebrew_owner=owner_id)
    return out


def refresh(db: Session) -> Homebrew:
    """Rebuild the in-memory homebrew from the database and clear the catalog caches that merge it."""
    from app.models import HomebrewEntry, User
    from app.srd import catalog

    global _current
    hb = Homebrew()
    rows = db.execute(
        select(HomebrewEntry, User.username).join(User, User.id == HomebrewEntry.owner_id).order_by(HomebrewEntry.id)
    ).all()
    for row, username in rows:
        if row.kind not in MODELS:
            continue
        try:
            entry = convert(row.kind, row.id, row.owner_id, source_name(username), row.data or {})
        except Exception:  # an entry saved by an older version that no longer validates: leave it out
            continue
        hb.owners[key_for(row.id)] = row.owner_id
        if row.kind == "weapons":
            hb.weapons.append(entry["weapon"])
            hb.items.append(entry["item"])
        else:
            getattr(hb, row.kind).append(entry)
    _current = hb
    catalog.reload_packs()
    return hb


def clear() -> None:
    """Forget all homebrew (tests use this between databases)."""
    global _current
    from app.srd import catalog

    _current = Homebrew()
    catalog.reload_packs()


def owner_of(key: str) -> int | None:
    return _current.owners.get(key)


# --- Templates: turn any Library entry (SRD, pack or homebrew) into the editable fields. ---


def _name(v: Any) -> str:
    return (v.get("name") or "") if isinstance(v, dict) else (v or "")


def _num(v: Any) -> float:
    try:
        return max(0.0, float(v or 0))
    except (TypeError, ValueError):
        return 0.0


def _spell_fields(s: dict[str, Any]) -> dict[str, Any]:
    letters = [x for x, on in (("V", s.get("verbal")), ("S", s.get("somatic")), ("M", s.get("material"))) if on]
    comps = ", ".join(letters)
    if s.get("material") and s.get("material_specified"):
        comps = comps.replace("M", f"M ({s['material_specified']})")
    return {
        "name": s.get("name", ""),
        "level": int(s.get("level") or 0),
        "school": _name(s.get("school")),
        "classes": [_name(c) for c in s.get("classes") or []],
        "casting_time": s.get("casting_time") or "",
        "range": s.get("range_text") or "",
        "components": comps,
        "duration": s.get("duration") or "",
        "concentration": bool(s.get("concentration")),
        "ritual": bool(s.get("ritual")),
        "description": s.get("desc") or "",
        "higher_levels": s.get("higher_level") or "",
        "damage": s.get("damage_roll") or "",
        "damage_types": [str(d).capitalize() for d in s.get("damage_types") or []],
        "saving_throw": (s.get("saving_throw_ability") or "").capitalize(),
        "attack_roll": bool(s.get("attack_roll")),
    }


def _weapon_fields(w: dict[str, Any]) -> dict[str, Any]:
    props, mastery = [], ""
    for p in w.get("properties") or []:
        prop = p.get("property") or {}
        if prop.get("type") == "Mastery":
            mastery = prop.get("name") or ""
            continue
        detail = p.get("detail")
        props.append(f"{prop.get('name', '')} ({detail})" if detail else prop.get("name", ""))
    rng = int(w.get("range") or 0)
    long_rng = int(w.get("long_range") or 0)
    thrown = any(_name(p.get("property")).lower() == "thrown" for p in w.get("properties") or [])
    kind = w.get("kind") or ("ranged" if rng and not thrown else "melee")
    dice = w.get("damage_dice") or ""
    return {
        "name": w.get("name", ""),
        "category": "simple" if w.get("is_simple") else "martial",
        "kind": kind if kind in ("melee", "ranged") else "melee",
        "damage": dice if re.fullmatch(r"\d+d\d+|\d+", dice) else "",
        "damage_type": _name(w.get("damage_type")),
        "properties": [p for p in props if p],
        "mastery": mastery,
        "range": f"{rng}/{long_rng}" if rng and long_rng else (str(rng) if rng else ""),
        "cost_gp": _num(w.get("cost")),
        "weight": _num(w.get("weight")),
        "description": w.get("desc") or "",
    }


def _item_fields(i: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": i.get("name", ""),
        "type": _name(i.get("category")) or "Gear",
        "rarity": _name(i.get("rarity")),
        "requires_attunement": bool(i.get("requires_attunement")),
        "cost_gp": _num(i.get("cost")),
        "weight": _num(i.get("weight")),
        "description": i.get("desc") or "",
    }


_ACTION_KINDS = {"ACTION": "action", "BONUS_ACTION": "bonus_action", "REACTION": "reaction"}
_ACTION_KINDS["LEGENDARY_ACTION"] = "legendary_action"


def _creature_fields(c: dict[str, Any]) -> dict[str, Any]:
    from app.domain import rules
    from app.services import compendium

    scores = {a: int((c.get("ability_scores") or {}).get(a, 10)) for a in packs.ABILITY_NAMES}
    mods = rules.modifiers(scores)
    saves_all = c.get("saving_throws_all") or c.get("saving_throws") or {}
    saves = {a: v for a, v in saves_all.items() if a in mods and v != mods[a]}
    init = c.get("initiative_bonus")
    speed = c.get("speed") or {}
    ri = c.get("resistances_and_immunities") or {}
    actions = []
    for a in sorted(c.get("actions") or [], key=lambda a: a.get("order_in_statblock") or 0):
        usage = compendium._usage(a)
        actions.append(
            {
                "name": f"{a['name']} ({usage})" if usage else a["name"],
                "description": a.get("desc") or "",
                "kind": _ACTION_KINDS.get(a.get("action_type") or "ACTION", "action"),
            }
        )
    xp = c.get("experience_points")
    return {
        "name": c.get("name", ""),
        "size": (_name(c.get("size")) or "medium").lower(),
        "type": _name(c.get("type")) or "Humanoid",
        "alignment": c.get("alignment") or "",
        "armor_class": int(c.get("armor_class") or 10),
        "armor_detail": c.get("armor_detail") or "",
        "hit_points": max(1, int(c.get("hit_points") or 1)),
        "hit_dice": c.get("hit_dice") or "",
        "speed": {m: int(speed[m]) for m in packs.SPEEDS if speed.get(m)},
        "hover": bool(speed.get("hover")),
        "challenge_rating": compendium._cr_label(c.get("challenge_rating")),
        "experience_points": int(xp) if xp is not None else None,
        "abilities": scores,
        "saving_throws": saves,
        "skills": dict(c.get("skill_bonuses") or {}),
        "initiative": init if init is not None and init != mods["dexterity"] else None,
        "senses": {s: int(c[f"{s}_range"]) for s in packs.SENSES if c.get(f"{s}_range")},
        "languages": (c.get("languages") or {}).get("as_string") or "",
        "damage_vulnerabilities": ri.get("damage_vulnerabilities_display") or "",
        "damage_resistances": ri.get("damage_resistances_display") or "",
        "damage_immunities": ri.get("damage_immunities_display") or "",
        "condition_immunities": ri.get("condition_immunities_display") or "",
        "traits": [{"name": t["name"], "description": t.get("desc") or ""} for t in c.get("traits") or []],
        "actions": actions,
    }


def template(kind: str, entry: dict[str, Any] | None) -> dict[str, Any]:
    """Editable fields for a new homebrew entry: blank (the pack defaults) or copied from a Library entry."""
    if entry is None:
        blank = {"name": "New " + kind.removesuffix("s")}
        if kind == "spells":
            blank["level"] = 0
        return MODELS[kind].model_validate(blank).model_dump()
    fields = {
        "creatures": _creature_fields,
        "spells": _spell_fields,
        "weapons": _weapon_fields,
        "items": _item_fields,
    }[kind](entry)
    return MODELS[kind].model_validate(fields).model_dump()
