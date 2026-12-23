"""Personal content packs.

A pack is a JSON file in CONTENT_PACKS_DIR (default: backend/var/packs/, which git ignores). It holds the user's
own spells, weapons, items and creatures, for example content from books they own. Packs are never committed, never sent
anywhere, and are shown in the app as "User-created" with the pack's name, apart from the SRD.

A pack imported from a .tabletpack file (app.services.tabletfiles) can also carry pictures (item pictures, creature
portraits), maps (map packs), shard trackers, factions and commission menus that a DM adds to a campaign. Its files
sit next to the JSON in "<name>.files/": pictures under the path pack.json names, and each map or tracker folder as
one ZIP ("maps/faerun/" -> "maps/faerun.zip").

Pack entries are written in a simple format (see content-packs.example/ in the repository) and converted here
into the same shapes the SRD snapshot uses, so the rest of the app treats them like SRD entries.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from app.db import DATA_DIR
from app.storage import write_atomic

PACKS_DIR = Path(os.environ.get("CONTENT_PACKS_DIR", DATA_DIR / "packs"))
ABILITY_NAMES = ("strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


def check_path(v: str, folder: bool = False) -> str:
    """A file or folder inside the pack: relative, "/" separated, no "..", no drive letters or control characters."""
    if not v:
        return v
    raw = v.rstrip("/") if folder else v
    parts = raw.split("/")
    if (
        not raw
        or len(raw) > 200
        or "\\" in raw
        or ":" in raw
        or raw.startswith("/")
        or any(p in ("", ".", "..") for p in parts)
        or any(ord(ch) < 32 for ch in raw)
        or len(parts) > 6
    ):
        raise ValueError("must be a path inside the pack, like pictures/name.png")
    if raw == "pack.json" or raw.endswith(".files"):
        raise ValueError("that name is reserved")
    return raw + "/" if folder else raw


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
    picture: str = ""  # an image inside a .tabletpack, e.g. "pictures/lantern.png"

    @field_validator("picture")
    @classmethod
    def _picture(cls, v: str) -> str:
        return check_path(v)


class PackTrait(_Strict):
    name: str = Field(min_length=1, max_length=120)
    description: str = ""


class PackAction(PackTrait):
    kind: Literal["action", "bonus_action", "reaction", "legendary_action"] = "action"


class PackAbilities(_Strict):
    strength: int = Field(default=10, ge=1, le=30)
    dexterity: int = Field(default=10, ge=1, le=30)
    constitution: int = Field(default=10, ge=1, le=30)
    intelligence: int = Field(default=10, ge=1, le=30)
    wisdom: int = Field(default=10, ge=1, le=30)
    charisma: int = Field(default=10, ge=1, le=30)


SIZES = ("tiny", "small", "medium", "large", "huge", "gargantuan")
SENSES = ("blindsight", "darkvision", "tremorsense", "truesight")
SPEEDS = ("walk", "burrow", "climb", "fly", "swim")


class PackCreature(_Strict):
    """A stat block. Bonuses (saving throws, skills, initiative) are the totals printed in the stat block; any
    left out are the plain ability modifier. Modifiers and passive Perception are worked out by the app."""

    name: str = Field(min_length=1, max_length=120)
    size: Literal["tiny", "small", "medium", "large", "huge", "gargantuan"] = "medium"
    type: str = Field(default="Humanoid", min_length=1, max_length=40)
    alignment: str = ""
    armor_class: int = Field(default=10, ge=0, le=40)
    armor_detail: str = ""
    hit_points: int = Field(default=1, ge=1, le=9999)
    hit_dice: str = ""
    speed: dict[str, int] = {"walk": 30}
    hover: bool = False
    challenge_rating: str = Field(default="0", pattern=r"^(0|1/8|1/4|1/2|[1-9]\d?)$")
    experience_points: int | None = Field(default=None, ge=0)
    abilities: PackAbilities = PackAbilities()
    saving_throws: dict[str, int] = {}
    skills: dict[str, int] = {}
    initiative: int | None = None
    senses: dict[str, int] = {}
    languages: str = ""
    damage_vulnerabilities: str = ""
    damage_resistances: str = ""
    damage_immunities: str = ""
    condition_immunities: str = ""
    traits: list[PackTrait] = []
    actions: list[PackAction] = []
    portrait: str = ""  # an image inside a .tabletpack; NPCs made from this creature get it as their portrait

    @field_validator("portrait")
    @classmethod
    def _portrait(cls, v: str) -> str:
        return check_path(v)

    @field_validator("speed")
    @classmethod
    def _speed(cls, v: dict[str, int]) -> dict[str, int]:
        bad = sorted(set(v) - set(SPEEDS))
        if bad:
            raise ValueError(f"Unknown speed {bad}; use {', '.join(SPEEDS)}")
        return v

    @field_validator("senses")
    @classmethod
    def _senses(cls, v: dict[str, int]) -> dict[str, int]:
        bad = sorted(set(v) - set(SENSES))
        if bad:
            raise ValueError(f"Unknown sense {bad}; use {', '.join(SENSES)}")
        return v

    @field_validator("saving_throws")
    @classmethod
    def _saves(cls, v: dict[str, int]) -> dict[str, int]:
        bad = sorted(set(v) - set(ABILITY_NAMES))
        if bad:
            raise ValueError(f"Unknown ability {bad}; use full names such as 'dexterity'")
        return v

    @field_validator("skills")
    @classmethod
    def _skills(cls, v: dict[str, int]) -> dict[str, int]:
        from app.srd import catalog

        known = {s.key for s in catalog.rules().skills}
        out = {k.strip().lower().replace(" ", "_"): b for k, b in v.items()}
        bad = sorted(set(out) - known)
        if bad:
            raise ValueError(f"Unknown skill {bad}; use names such as 'perception' or 'sleight_of_hand'")
        return out


class PackMonth(_Strict):
    name: str = Field(min_length=1, max_length=60)
    days: int = Field(ge=1, le=400)


class PackHoliday(_Strict):
    """A named day that comes round every year (a festival, a solstice): month and day count from 1."""

    month: int = Field(ge=1, le=40)
    day: int = Field(ge=1, le=400)
    name: str = Field(min_length=1, max_length=80)


class PackCalendar(_Strict):
    """A calendar for the Calendar add-on: its months (a one-day festival can be a month of 1 day), the year it
    starts on when chosen, an optional label after the year (an era) and optional named days (holidays)."""

    name: str = Field(min_length=1, max_length=80)
    months: list[PackMonth] = Field(min_length=1, max_length=40)
    default_year: int = Field(default=1, ge=-99999, le=99999)
    year_label: str = Field(default="", max_length=20)
    holidays: list[PackHoliday] = Field(default=[], max_length=400)

    @model_validator(mode="after")
    def _holidays_fit(self):
        for h in self.holidays:
            if h.month > len(self.months) or h.day > self.months[h.month - 1].days:
                raise ValueError(f"Holiday {h.name!r} is on day {h.day} of month {h.month}, which this calendar lacks")
        return self


class PackFolder(_Strict):
    """A map (a map pack, "map-pack/1") or a shard tracker (a tracker pack) kept in a folder of the .tabletpack."""

    name: str = Field(min_length=1, max_length=200)
    folder: str = Field(min_length=1, max_length=201)

    @field_validator("folder")
    @classmethod
    def _folder(cls, v: str) -> str:
        return check_path(v, folder=True)


class PackMenu(_Strict):
    """An item commission menu (the Item Commission add-on's menu format)."""

    name: str = Field(min_length=1, max_length=120)
    menu: dict[str, Any]


class PackBastionRules(_Strict):
    """Bastion rules (the Bastion add-on's `bastion-rules/1` format)."""

    name: str = Field(min_length=1, max_length=120)
    rules: dict[str, Any]


class PackLocation(_Strict):
    """A place the pack adds to a campaign (a campaign template's destinations, or "Add the pack's places")."""

    name: str = Field(min_length=1, max_length=200)
    details: str = Field(default="", max_length=20000)
    dm_notes: str = Field(default="", max_length=20000)
    parent: str = Field(default="", max_length=200)  # the name of another location of the same pack
    nicknames: list[str] = Field(default=[], max_length=20)
    population: str = Field(default="", max_length=80)
    revealed: bool = False


class PackTemplateAddon(_Strict):
    key: str = Field(min_length=1, max_length=40)
    visible_to_players: bool = False


class PackTemplate(_Strict):
    """A campaign template offered on Create New Campaign when the pack is installed. Choosing it makes the campaign
    run on this pack (and the packs it includes), switches the add-ons on, picks the calendar, sets the coins in use
    and adds the pack's locations."""

    name: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=2000)
    addons: list[PackTemplateAddon] = Field(default=[], max_length=30)
    calendar: str = Field(default="", max_length=80)  # the name of a calendar in this pack or a pack it includes
    calendar_year: int | None = Field(default=None, ge=-99999, le=99999)
    coins: list[str] = Field(default=[], max_length=10)  # empty: the coins the campaign's packs give
    locations: bool = True


class PackFile(_Strict):
    name: str = Field(min_length=1, max_length=80)
    description: str = ""
    # Stable internal identity for same-name variants; old files default to their original name key.
    pack_id: str | None = Field(default=None, pattern=r"^pack-[a-z0-9-]{1,90}$")
    include_keys: list[str] = Field(default=[], max_length=10)
    # The Library entries of a book pack (app/services/books.py): for the owner's account only. Its entries never show
    # to players, even in a campaign that runs on it, and it is never handed to other accounts or put in a campaign
    # file.
    private: bool = False
    # Other packs this one is built on, by name. A .tabletpack may carry them inside (includes/<name>.tabletpack);
    # otherwise they must already be on the account. A campaign that picks this pack runs on them too.
    includes: list[str] = Field(default=[], max_length=10)
    # Add-ons that only campaigns running on a pack that unlocks them can switch on (see addons.CATALOG "needs_pack").
    addons: list[str] = Field(default=[], max_length=30)
    # Standard coins a new campaign on this pack uses (abbreviations, e.g. ["pp", "gp", "ep", "sp", "cp"]).
    coins: list[str] = Field(default=[], max_length=10)
    locations: list[PackLocation] = Field(default=[], max_length=500)
    templates: list[PackTemplate] = Field(default=[], max_length=10)
    spells: list[PackSpell] = []
    weapons: list[PackWeapon] = []
    items: list[PackItem] = []
    creatures: list[PackCreature] = []
    # Full stat blocks in the shape app/srd/catalog.py uses for creatures (the Open5e v2 creature shape), each with
    # its own Library key, kept as given. This is how a creature pack (scripts/creature_pack.py) brings stat blocks
    # with every detail: attacks, ranges, initiative, senses. One with the key of a built-in SRD 5.2.1 creature is
    # skipped (the built-in one shows).
    statblocks: list[dict[str, Any]] = Field(default=[], max_length=5000)
    calendars: list[PackCalendar] = []
    maps: list[PackFolder] = Field(default=[], max_length=50)
    trackers: list[PackFolder] = Field(default=[], max_length=20)
    factions: list[dict[str, Any]] = Field(default=[], max_length=200)  # the Faction reputation add-on's format
    commission_menus: list[PackMenu] = Field(default=[], max_length=20)
    bastion_rules: list[PackBastionRules] = Field(default=[], max_length=10)
    # Pictures for creatures this pack doesn't define (SRD stat blocks, or another pack's creatures), by Library
    # key or by creature name in slug form: {"goblin-warrior": "creatures/goblin-warrior.webp"}. The user's own
    # files; a creature's own portrait wins, then the first pack (in the viewer's or campaign's packs) with one.
    creature_pictures: dict[str, str] = Field(default={}, max_length=5000)

    @field_validator("creature_pictures")
    @classmethod
    def _creature_pictures(cls, v: dict[str, str]) -> dict[str, str]:
        for key, path in v.items():
            if not re.fullmatch(r"[a-z0-9][a-z0-9_:-]{0,199}", key):
                raise ValueError(f"creature_pictures: {key!r} isn't a creature key or name slug, like 'goblin'")
            try:
                if not check_path(path):
                    raise ValueError("needs a picture path, like creatures/goblin.webp")
            except ValueError as e:
                raise ValueError(f"creature_pictures[{key!r}]: {e}") from None
        return v

    @field_validator("statblocks")
    @classmethod
    def _statblocks(cls, v: list[dict[str, Any]]) -> list[dict[str, Any]]:
        keys: set[str] = set()
        for i, sb in enumerate(v):
            key = sb.get("key")
            if not isinstance(key, str) or not re.fullmatch(r"[a-z0-9][a-z0-9_:-]{0,199}", key):
                raise ValueError(f"statblocks[{i}]: needs a key, like 'srd-2024_goblin-warrior'")
            if key in keys:
                raise ValueError(f"statblocks: two stat blocks use the key {key!r}")
            keys.add(key)
            problems = statblock_problems(sb)
            if problems:
                raise ValueError(f"statblocks[{key!r}]: {problems[0]}")
        return v

    @model_validator(mode="after")
    def _addon_parts(self) -> PackFile:
        from fastapi import HTTPException

        from app.services import addons, factions
        from app.srd import catalog

        coins = set(catalog.rules().coin_values_cp)
        for where, keys in [("addons", self.addons)] + [
            (f"template {t.name!r} addons", [a.key for a in t.addons]) for t in self.templates
        ]:
            # Accept legacy packs that listed Combat before it became a core feature.
            bad = sorted(set(keys) - addons.KEYS - {"combat"})
            if bad:
                raise ValueError(f"{where}: unknown add-on {bad}; use {', '.join(sorted(addons.KEYS))}")
        for where, keys in [("coins", self.coins)] + [(f"template {t.name!r} coins", t.coins) for t in self.templates]:
            bad = sorted(set(keys) - coins)
            if bad:
                raise ValueError(f"{where}: unknown coin {bad}; use {', '.join(sorted(coins))}")
        if slug(self.name) in {slug(n) for n in self.includes}:
            raise ValueError("a pack can't include itself")
        names = [loc.name for loc in self.locations]
        if len(names) != len(set(names)):
            raise ValueError("two locations have the same name")
        for loc in self.locations:
            if loc.parent and (loc.parent not in names or loc.parent == loc.name):
                raise ValueError(f"location {loc.name!r}: parent {loc.parent!r} isn't another location of this pack")
        tnames = [t.name for t in self.templates]
        if len(tnames) != len(set(tnames)):
            raise ValueError("two templates have the same name")

        try:
            self.factions = [
                factions.FactionImport.model_validate(f).model_dump() for f in self.factions
            ]  # checked like a factions file
        except ValidationError as e:
            first = e.errors()[0]
            raise ValueError(f"factions: {'.'.join(str(x) for x in first['loc'])}: {first['msg']}") from None
        for m in self.commission_menus:
            try:
                m.menu = addons.check_menu(m.menu)
            except HTTPException as e:
                raise ValueError(f"commission menu {m.name!r}: {e.detail}") from None
        from app.services import bastion_rules

        for r in self.bastion_rules:
            try:
                r.rules = bastion_rules.check(r.rules)
            except bastion_rules.RulesError as e:
                raise ValueError(f"bastion rules {r.name!r}: {e}") from None
        for kind, rows in (("map", self.maps), ("tracker", self.trackers)):
            names = [r.folder for r in rows]
            if len(names) != len(set(names)):
                raise ValueError(f"two {kind}s use the same folder")
        return self

    def files(self) -> list[str]:
        """Pictures this pack names."""
        return sorted(
            {x.picture for x in self.items if x.picture}
            | {c.portrait for c in self.creatures if c.portrait}
            | set(self.creature_pictures.values())
        )


def statblock_problems(sb: dict[str, Any]) -> list[str]:
    """What a full stat block (PackFile.statblocks) lacks that the app reads without checking: empty if usable."""
    out: list[str] = []
    if not isinstance(sb.get("name"), str) or not sb["name"].strip():
        out.append("needs a name")
    cr = sb.get("challenge_rating")
    if isinstance(cr, bool) or not isinstance(cr, (int, float, str)):
        out.append("needs a challenge_rating")
    scores = sb.get("ability_scores")
    if not isinstance(scores, dict) or any(not isinstance(scores.get(a), int) for a in ABILITY_NAMES):
        out.append("needs ability_scores with all six abilities")
    for f in ("hit_points", "armor_class"):
        if isinstance(sb.get(f), bool) or not isinstance(sb.get(f), int):
            out.append(f"needs {f} (a whole number)")
    for f in ("type", "size"):
        if not isinstance(sb.get(f), dict) or not isinstance(sb[f].get("name"), str):
            out.append(f"needs {f} with a name, like {{'name': 'Beast', 'key': 'beast'}}")
    for f in ("actions", "traits"):
        rows = sb.get(f, [])
        named = isinstance(rows, list) and all(isinstance(r, dict) and isinstance(r.get("name"), str) for r in rows)
        if not named:
            out.append(f"{f} must be a list of entries with a name")
    return out


def _built_in_creature_keys() -> set[str]:
    from app.srd import catalog

    return {c["key"] for c in catalog.raw("creatures")}


def _statblock(pack: str, doc: str, sb: dict[str, Any]) -> dict[str, Any]:
    """A full stat block from a pack: as given, with the pack as its source (its key stays as written)."""
    return {**sb, "document": doc, "pack": pack, "speed": sb.get("speed") or {"walk": 30, "unit": "feet"}}


@dataclass
class Packs:
    packs: list[dict[str, Any]] = field(default_factory=list)
    errors: list[dict[str, str]] = field(default_factory=list)
    spells: list[dict[str, Any]] = field(default_factory=list)
    weapons: list[dict[str, Any]] = field(default_factory=list)
    items: list[dict[str, Any]] = field(default_factory=list)
    creatures: list[dict[str, Any]] = field(default_factory=list)
    calendars: list[dict[str, Any]] = field(default_factory=list)
    # pack key -> (its JSON file, the parsed pack); the pack's files are in files_dir(path)
    sources: dict[str, tuple[Path, PackFile]] = field(default_factory=dict)

    def creature_picture(self, key: str, pack_keys: set[str], name: str = "") -> tuple[str, str] | None:
        """(pack key, file) of the picture a creature shows to someone using these packs: the first such pack
        (by name order) whose creature_pictures names it, by its Library key or else by its name ("goblin-warrior"
        matches every creature called Goblin Warrior, so pictures still fit when stat blocks move between packs).
        None if none does."""
        wanted = [key] + ([slug(name)] if name else [])
        for want in wanted:
            for doc, (_, data) in self.sources.items():
                if doc not in pack_keys:
                    continue
                if want in data.creature_pictures:
                    return doc, data.creature_pictures[want]
                # A same-name variant retains the original picture manifest's statblock keys.
                if data.pack_id and want == key:
                    for raw in data.statblocks:
                        original = raw.get("key", "")
                        if original in data.creature_pictures and statblock_key(data, original) == key:
                            return doc, data.creature_pictures[original]
        return None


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
    if i.picture:
        out["picture"] = file_url(doc, i.picture)
    return out


def file_url(doc: str, path: str) -> str:
    """Where the app serves a picture of a pack (signed-in users only, like the rest of the Library)."""
    return f"/api/compendium/packs/{doc}/files/{path}"


def _creature(pack: str, doc: str, c: PackCreature) -> dict[str, Any]:
    """Convert to the Open5e creature shape the SRD snapshot uses, so stat block code treats both alike."""
    from app.domain import rules

    scores = c.abilities.model_dump()
    mods = rules.modifiers(scores)
    saves = {a: c.saving_throws.get(a, mods[a]) for a in ABILITY_NAMES}
    perception = c.skills.get("perception", mods["wisdom"])
    action_types = {"action": "ACTION", "bonus_action": "BONUS_ACTION", "reaction": "REACTION"}
    action_types["legendary_action"] = "LEGENDARY_ACTION"

    def named(text: str) -> list[dict[str, str]]:
        return [{"name": n.strip(), "key": slug(n)} for n in text.split(",") if n.strip()]

    speed: dict[str, Any] = {"walk": 0, "unit": "feet", **c.speed}
    if c.hover:
        speed["hover"] = True
    return {
        "key": f"{doc}_{slug(c.name)}",
        "document": doc,
        "pack": pack,
        "name": c.name,
        "type": {"name": c.type, "key": slug(c.type)},
        "size": {"name": c.size.capitalize(), "key": c.size},
        "challenge_rating": c.challenge_rating,
        "speed": speed,
        "alignment": c.alignment,
        "languages": {"as_string": c.languages, "data": []},
        "armor_class": c.armor_class,
        "armor_detail": c.armor_detail,
        "hit_points": c.hit_points,
        "hit_dice": c.hit_dice,
        "experience_points": c.experience_points,
        "ability_scores": scores,
        "modifiers": mods,
        "initiative_bonus": c.initiative if c.initiative is not None else mods["dexterity"],
        "saving_throws": saves,
        "saving_throws_all": saves,
        "skill_bonuses": dict(c.skills),
        "passive_perception": rules.passive_score(perception),
        "resistances_and_immunities": {
            "damage_vulnerabilities_display": c.damage_vulnerabilities,
            "damage_vulnerabilities": named(c.damage_vulnerabilities),
            "damage_resistances_display": c.damage_resistances,
            "damage_resistances": named(c.damage_resistances),
            "damage_immunities_display": c.damage_immunities,
            "damage_immunities": named(c.damage_immunities),
            "condition_immunities_display": c.condition_immunities,
            "condition_immunities": named(c.condition_immunities),
        },
        **{f"{s}_range": c.senses.get(s) for s in SENSES},
        "traits": [{"name": t.name, "desc": t.description} for t in c.traits],
        "actions": [
            {"name": a.name, "desc": a.description, "action_type": action_types[a.kind], "order_in_statblock": i}
            for i, a in enumerate(c.actions)
        ],
        **({"portrait": file_url(doc, c.portrait), "portrait_file": c.portrait} if c.portrait else {}),
    }


def document_key(pack: PackFile) -> str:
    return pack.pack_id or f"pack-{slug(pack.name)}"


def statblock_key(pack: PackFile, key: str) -> str:
    """Keep legacy explicit keys; namespace new same-name variants so they cannot shadow another owner's entries."""
    if pack.pack_id and key not in _built_in_creature_keys():
        import hashlib

        return f"{pack.pack_id}_sb-{hashlib.sha256(key.encode()).hexdigest()[:20]}"
    return key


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
        doc = document_key(data)
        if doc in seen:
            out.errors.append({"file": path.name, "error": f"Another pack already uses identity {doc!r}"})
            continue
        seen.add(doc)
        spells = [_spell(data.name, doc, s) for s in data.spells]
        weapons = [_weapon(data.name, doc, w) for w in data.weapons]
        items = [_item(data.name, doc, i) for i in data.items]
        creatures = [_creature(data.name, doc, c) for c in data.creatures]
        # A stat block the app already has built in (an SRD 5.2.1 creature, same key) is left out: the built-in one
        # shows, once, so a pack that still carries SRD creatures doesn't make duplicates.
        built_in = _built_in_creature_keys()
        statblocks = [sb for sb in data.statblocks if sb["key"] not in built_in]
        creatures += [_statblock(data.name, doc, {**sb, "key": statblock_key(data, sb["key"])}) for sb in statblocks]
        keys = [x["key"] for x in spells] + [x["item"]["key"] for x in weapons] + [x["key"] for x in items]
        dupes = sorted({k for k in keys if keys.count(k) > 1})
        ckeys = [x["key"] for x in creatures]
        dupes += sorted({k for k in ckeys if ckeys.count(k) > 1})
        if dupes:
            out.errors.append({"file": path.name, "error": f"Duplicate names in pack: {', '.join(dupes)}"})
            continue
        out.spells += spells
        out.weapons += [w["weapon"] for w in weapons]
        out.items += [w["item"] for w in weapons] + items
        out.creatures += creatures
        out.calendars += [
            {"key": f"{doc}_{slug(c.name)}", "source": data.name, **c.model_dump()} for c in data.calendars
        ]
        out.sources[doc] = (path, data)
        out.packs.append(
            {
                "key": doc,
                "name": data.name,
                "description": data.description,
                "private": data.private,
                "file": path.name,
                "counts": {
                    "spells": len(spells),
                    "weapons": len(weapons),
                    "items": len(items),
                    "creatures": len(creatures),
                    "statblocks": len(statblocks),
                    "statblocks_built_in": len(data.statblocks) - len(statblocks),
                    "calendars": len(data.calendars),
                    "maps": len(data.maps),
                    "trackers": len(data.trackers),
                    "factions": len(data.factions),
                    "commission_menus": len(data.commission_menus),
                    "bastion_rules": len(data.bastion_rules),
                    "creature_pictures": len(data.creature_pictures),
                    "locations": len(data.locations),
                    "templates": len(data.templates),
                },
                "includes": data.include_keys or [f"pack-{slug(n)}" for n in data.includes],
                "addons": list(data.addons),
                "coins": list(data.coins),
                "templates": [
                    {"key": f"{doc}:{i}", "name": t.name, "description": t.description}
                    for i, t in enumerate(data.templates)
                ],
                # What a DM can add to a campaign from this pack (by index).
                "maps": [{"index": i, "name": m.name} for i, m in enumerate(data.maps)],
                "trackers": [{"index": i, "name": t.name} for i, t in enumerate(data.trackers)],
                "factions": [f["name"] for f in data.factions],
                "commission_menus": [{"index": i, "name": m.name} for i, m in enumerate(data.commission_menus)],
                "bastion_rules": [{"index": i, "name": r.name} for i, r in enumerate(data.bastion_rules)],
            }
        )
    return out


def files_dir(path: Path) -> Path:
    """The folder holding a pack's pictures, maps and trackers: "<name>.files" next to "<name>.json"."""
    return path.with_name(path.stem + ".files")


def folder_zip(folder: str) -> str:
    """Where a map or tracker folder of a .tabletpack is kept in files_dir: "maps/faerun/" -> "maps/faerun.zip"."""
    return folder.rstrip("/") + ".zip"


def read_file(path: Path, rel: str) -> bytes | None:
    """A file of a pack, only if it is inside the pack's files folder."""
    root = files_dir(path).resolve()
    try:
        p = (root / check_path(rel)).resolve()
    except ValueError:
        return None
    if root not in p.parents or not p.is_file():
        return None
    return p.read_bytes()


def save(pack: PackFile, directory: Path | None = None, files: dict[str, bytes] | None = None) -> Path:
    """Write a validated pack as <slug>.json, replacing the file of an existing pack with the same name, and its
    files (relative path -> bytes) into <slug>.files/ (any earlier files of that pack are replaced)."""
    d = directory or PACKS_DIR
    d.mkdir(parents=True, exist_ok=True)
    doc = document_key(pack)
    existing = next((p["file"] for p in load(d).packs if p["key"] == doc), None)
    path = d / (existing or f"{doc.removeprefix('pack-')}.json")
    target = files_dir(path)
    old = target.with_name(f"{target.name}.old-{uuid.uuid4().hex[:8]}")
    if files:
        new = target.with_name(f"{target.name}.new-{uuid.uuid4().hex[:8]}")
        for rel, data in files.items():
            dest = new / check_path(rel)
            dest.parent.mkdir(parents=True, exist_ok=True)
            write_atomic(dest, data)
        if target.exists():
            target.rename(old)
        new.rename(target)
    elif target.exists():
        target.rename(old)
    data = json.dumps(pack.model_dump(exclude_defaults=True), indent=2, ensure_ascii=False).encode("utf-8")
    write_atomic(path, data)
    shutil.rmtree(old, ignore_errors=True)
    return path


def delete_file(name: str, directory: Path | None = None) -> None:
    d = (directory or PACKS_DIR).resolve()
    path = (d / name).resolve()
    if path.parent != d or path.suffix != ".json":
        raise ValueError("Not a pack file")
    path.unlink(missing_ok=True)
    shutil.rmtree(files_dir(path), ignore_errors=True)
