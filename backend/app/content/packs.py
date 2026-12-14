"""Personal content packs.

A pack is a JSON file in CONTENT_PACKS_DIR (default: backend/var/packs/, which git ignores). It holds the user's
own spells, weapons and items, for example content from books they own. Packs are never committed, never sent
anywhere, and are shown in the app as "User-created" with the pack's name, apart from the SRD.

Pack entries are written in a simple format (see content-packs.example/ in the repository) and converted here
into the same shapes the SRD snapshot uses, so the rest of the app treats them like SRD entries.
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.db import DATA_DIR

PACKS_DIR = Path(os.environ.get("CONTENT_PACKS_DIR", DATA_DIR / "packs"))
ABILITY_NAMES = ("strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class PackSpell(_Strict):
    name: str = Field(min_length=1, max_length=120)
    level: int = Field(ge=0, le=9)
    school: str = ""
    classes: list[str] = []
    casting_time: str = ""
    range: str = ""
    components: str = ""
    duration: str = ""
    concentration: bool = False
    ritual: bool = False
    description: str = ""
    higher_levels: str = ""
    damage: str = ""
    damage_types: list[str] = []
    saving_throw: str = ""
    attack_roll: bool = False


class PackWeapon(_Strict):
    name: str = Field(min_length=1, max_length=120)
    category: Literal["simple", "martial"] = "simple"
    kind: Literal["melee", "ranged"] = "melee"
    damage: str = Field(default="", pattern=r"^$|^\d+d\d+$|^\d+$")
    damage_type: str = ""
    properties: list[str] = []
    mastery: str = ""
    range: str = ""
    cost_gp: float = Field(default=0, ge=0)
    weight: float = Field(default=0, ge=0)
    description: str = ""


class PackItem(_Strict):
    name: str = Field(min_length=1, max_length=120)
    type: str = "Gear"
    rarity: str = ""
    requires_attunement: bool = False
    cost_gp: float = Field(default=0, ge=0)
    weight: float = Field(default=0, ge=0)
    description: str = ""


class PackFile(_Strict):
    name: str = Field(min_length=1, max_length=80)
    description: str = ""
    spells: list[PackSpell] = []
    weapons: list[PackWeapon] = []
    items: list[PackItem] = []


@dataclass
class Packs:
    packs: list[dict[str, Any]] = field(default_factory=list)
    errors: list[dict[str, str]] = field(default_factory=list)
    spells: list[dict[str, Any]] = field(default_factory=list)
    weapons: list[dict[str, Any]] = field(default_factory=list)
    items: list[dict[str, Any]] = field(default_factory=list)


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "x"


def _components(text: str) -> dict[str, Any]:
    m = re.search(r"M\s*\(([^)]*)\)", text)
    letters = set(re.findall(r"\b([VSM])\b", re.sub(r"\([^)]*\)", "", text)))
    return {
        "verbal": "V" in letters,
        "somatic": "S" in letters,
        "material": "M" in letters or bool(m),
        "material_specified": m.group(1).strip() if m else "",
    }


def _spell(pack: str, doc: str, s: PackSpell) -> dict[str, Any]:
    save = s.saving_throw.lower()
    return {
        "key": f"{doc}_{slug(s.name)}",
        "document": doc,
        "pack": pack,
        "name": s.name,
        "level": s.level,
        "school": {"name": s.school, "key": slug(s.school)} if s.school else None,
        "classes": [{"name": c, "key": slug(c)} for c in s.classes],
        "casting_time": s.casting_time,
        "range_text": s.range,
        "duration": s.duration,
        "concentration": s.concentration,
        "ritual": s.ritual,
        "desc": s.description,
        "higher_level": s.higher_levels,
        "damage_roll": s.damage,
        "damage_types": [d.lower() for d in s.damage_types],
        "saving_throw_ability": save if save in ABILITY_NAMES else "",
        "attack_roll": s.attack_roll,
        **_components(s.components),
    }


def _weapon(pack: str, doc: str, w: PackWeapon) -> dict[str, Any]:
    props: list[dict[str, Any]] = []
    for p in w.properties:
        m = re.fullmatch(r"([^()]+?)\s*(?:\((.*)\))?", p)
        name, detail = (m.group(1), m.group(2)) if m else (p, None)
        props.append({"property": {"name": name.strip(), "type": None, "desc": ""}, "detail": detail})
    if w.mastery:
        props.append({"property": {"name": w.mastery, "type": "Mastery", "desc": ""}, "detail": None})
    rng = [int(x) for x in re.findall(r"\d+", w.range)]
    key = f"{doc}_{slug(w.name)}"
    weapon = {
        "key": key,
        "document": doc,
        "pack": pack,
        "name": w.name,
        "damage_dice": w.damage,
        "damage_type": {"name": w.damage_type, "key": slug(w.damage_type)} if w.damage_type else None,
        "properties": props,
        "is_simple": w.category == "simple",
        "is_martial": w.category == "martial",
        "kind": w.kind,
        "range": rng[0] if rng else 0,
        "long_range": rng[1] if len(rng) > 1 else 0,
        "desc": w.description,
    }
    item = {
        "key": key,
        "document": doc,
        "pack": pack,
        "name": w.name,
        "desc": w.description,
        "category": {"name": "Weapon", "key": "weapon"},
        "cost": str(w.cost_gp),
        "weight": str(w.weight),
        "weapon": weapon,
    }
    return {"weapon": weapon, "item": item}


def _item(pack: str, doc: str, i: PackItem) -> dict[str, Any]:
    out: dict[str, Any] = {
        "key": f"{doc}_{slug(i.name)}",
        "document": doc,
        "pack": pack,
        "name": i.name,
        "desc": i.description,
        "category": {"name": i.type, "key": slug(i.type)},
        "cost": str(i.cost_gp),
        "weight": str(i.weight),
        "requires_attunement": i.requires_attunement,
    }
    if i.rarity:
        out["rarity"] = {"name": i.rarity, "key": slug(i.rarity)}
    return out


def load(directory: Path | None = None) -> Packs:
    """Read every *.json pack in the directory. A broken pack is reported, not fatal."""
    d = directory or PACKS_DIR
    out = Packs()
    if not d.is_dir():
        return out
    seen: set[str] = set()
    for path in sorted(d.glob("*.json")):
        try:
            data = PackFile.model_validate(json.loads(path.read_text(encoding="utf-8")))
        except (OSError, json.JSONDecodeError, ValidationError) as e:
            out.errors.append({"file": path.name, "error": str(e)[:2000]})
            continue
        doc = f"pack-{slug(data.name)}"
        if doc in seen:
            out.errors.append({"file": path.name, "error": f"Another pack is already named {data.name!r}"})
            continue
        seen.add(doc)
        spells = [_spell(data.name, doc, s) for s in data.spells]
        weapons = [_weapon(data.name, doc, w) for w in data.weapons]
        items = [_item(data.name, doc, i) for i in data.items]
        keys = [x["key"] for x in spells] + [x["item"]["key"] for x in weapons] + [x["key"] for x in items]
        dupes = sorted({k for k in keys if keys.count(k) > 1})
        if dupes:
            out.errors.append({"file": path.name, "error": f"Duplicate names in pack: {', '.join(dupes)}"})
            continue
        out.spells += spells
        out.weapons += [w["weapon"] for w in weapons]
        out.items += [w["item"] for w in weapons] + items
        out.packs.append(
            {
                "key": doc,
                "name": data.name,
                "description": data.description,
                "file": path.name,
                "counts": {"spells": len(spells), "weapons": len(weapons), "items": len(items)},
            }
        )
    return out
