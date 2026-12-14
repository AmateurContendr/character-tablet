"""Typed access to the SRD 5.1 snapshot (Open5e `srd-2014`, CC-BY-4.0).

This module is the ONLY code that reads app/srd/data/*.json. Every rule table below is parsed from
snapshot text and names its SRD source, so no rule number is typed in from memory. If parsing fails
(the snapshot changed shape), import fails loudly instead of silently using a wrong number.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from fractions import Fraction
from functools import cache
from pathlib import Path
from typing import Any

DATA = Path(__file__).resolve().parent / "data"
DOC_KEY = "srd-2014"

ABILITIES = ("strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma")
ABILITY_ABBR = {a: a[:3] for a in ABILITIES}


def _load(name: str) -> list[dict[str, Any]]:
    return json.loads((DATA / f"{name}.json").read_text(encoding="utf-8"))


@cache
def raw(name: str) -> list[dict[str, Any]]:
    """Raw snapshot entries for one endpoint (species, classes, creatures, items, ...)."""
    return _load(name)


def _rule(key: str) -> str:
    for r in raw("rules"):
        if r["key"] == key:
            return r["desc"]
    raise LookupError(f"SRD rule {key} missing from snapshot")


def _must(m: re.Match[str] | None, what: str) -> re.Match[str]:
    if not m:
        raise ValueError(f"Could not parse {what} from the SRD snapshot")
    return m


def _table_rows(md: str) -> list[list[str]]:
    rows = []
    for line in md.splitlines():
        line = line.strip()
        if line.startswith("|") and not re.match(r"^\|[\s\-:|]+\|$", line):
            rows.append([c.strip() for c in line.strip("|").split("|")])
    return rows


_FRACTIONS = {"⅛": Fraction(1, 8), "¼": Fraction(1, 4), "½": Fraction(1, 2)}


def _num(s: str) -> Fraction:
    s = s.strip().replace(",", "")
    if s in _FRACTIONS:
        return _FRACTIONS[s]
    return Fraction(s)


@dataclass(frozen=True)
class Skill:
    key: str
    name: str
    ability: str


@dataclass(frozen=True)
class ClassInfo:
    key: str
    name: str
    hit_die: int
    saving_throws: tuple[str, ...]
    spellcasting_ability: str | None
    # class level -> max slots for spell levels 1..9 (index 0 = 1st level)
    slots: dict[int, tuple[int, ...]]
    pact_slots: dict[int, int]
    subclasses: tuple[tuple[str, str], ...]
    features: tuple[dict[str, Any], ...] = field(repr=False)


@dataclass(frozen=True)
class Rules:
    # SRD 5.1 › Using Ability Scores › Ability Scores and Modifiers:
    # "subtract 10 from the ability score and then divide the total by 2 (round down)".
    modifier_base: int
    modifier_divisor: int
    # SRD 5.1 › Classes › every class table "Proficiency Bonus" column (identical across classes).
    pb_by_level: dict[int, int]
    # SRD 5.1 › Monsters › "Proficiency Bonus by Challenge Rating" table.
    pb_by_cr: dict[Fraction, int]
    # SRD 5.1 › Using Ability Scores › Passive Checks: "10 + all modifiers that normally apply to the check".
    passive_base: int
    # SRD 5.1 › Classes › Spellcasting: "Spell save DC = 8 + your proficiency bonus + your <ability> modifier".
    spell_dc_base: int
    # SRD 5.1 › Spellcasting › Duration › Concentration: "The DC equals 10 or half the damage you take,
    # whichever number is higher."
    concentration_dc_floor: int
    # SRD 5.1 › Equipment › Coins › Standard Exchange Rates table: value of each coin in copper pieces.
    coin_values_cp: dict[str, int]
    coin_names: dict[str, str]
    skills: tuple[Skill, ...]
    # SRD 5.1 › Using Ability Scores › Saving Throws: expertise is not a save concept; the Proficiency
    # Bonus rules say a bonus may be "doubled" (e.g. Expertise), which is the only multiplier used.
    expertise_multiplier: int


def _parse_rules() -> Rules:
    mods = _rule("srd_abilities_ability-scores-and-modifiers")
    m = _must(
        re.search(r"subtract (\d+) from the ability score and then divide the total by (\d+) \(round down\)", mods),
        "ability modifier formula",
    )
    modifier_base, modifier_divisor = int(m.group(1)), int(m.group(2))

    wizard = next(c for c in raw("classes") if c["key"] == "srd_wizard")
    pb_col = next(f for f in wizard["features"] if f["feature_type"] == "PROFICIENCY_BONUS")
    pb_by_level = {int(r["level"]): int(r["column_value"]) for r in pb_col["data_for_class_table"]}
    for cls in raw("classes"):
        for f in cls["features"]:
            if f["feature_type"] == "PROFICIENCY_BONUS":
                other = {int(r["level"]): int(r["column_value"]) for r in f["data_for_class_table"]}
                if other != pb_by_level:
                    raise ValueError(f"{cls['key']} proficiency bonus column differs")
    if sorted(pb_by_level) != list(range(1, 21)):
        raise ValueError("Proficiency bonus column must cover levels 1-20")

    cr_rows = _table_rows(_rule("srd_monsters_prof-bonus-by-cr"))
    pb_by_cr = {_num(r[0]): int(r[1]) for r in cr_rows[1:]}

    passive = _rule("srd_abilities_passive-checks")
    passive_base = int(
        _must(re.search(r"(\d+) \+ all modifiers that normally apply to the check", passive), "passive base").group(1)
    )

    dc_texts = [f["desc"] or "" for c in raw("classes") for f in c["features"]]
    dc = _must(
        next(
            (
                re.search(r"Spell save DC\W*=\s*(\d+)", t)
                for t in dc_texts
                if re.search(r"Spell save DC\W*=\s*(\d+)", t)
            ),
            None,
        ),
        "spell save DC formula",
    )
    spell_dc_base = int(dc.group(1))

    duration = _rule("srd_spellcasting_duration")
    conc = int(
        _must(
            re.search(r"The DC equals (\d+) or half the damage you take, whichever number is higher", duration),
            "concentration DC",
        ).group(1)
    )

    coin_rows = _table_rows(_rule("srd_coins_exchange-rates"))
    header = coin_rows[0]
    cp_col = header.index("CP")
    coin_values_cp: dict[str, int] = {}
    coin_names: dict[str, str] = {}
    for row in coin_rows[1:]:
        cm = _must(re.match(r"(\w+) \((\w+)\)", row[0]), "coin row")
        abbr = cm.group(2).lower()
        coin_values_cp[abbr] = int(_num(row[cp_col]))
        coin_names[abbr] = cm.group(1)

    skills_md = _rule("srd_abilities_skills")
    skills: list[Skill] = []
    current: str | None = None
    for line in skills_md.splitlines():
        line = line.strip()
        hm = re.fullmatch(r"\*\*(\w+)\*\*", line)
        if hm and hm.group(1).lower() in ABILITIES:
            current = hm.group(1).lower()
        elif line.startswith("- ") and current:
            name = line[2:].strip()
            skills.append(Skill(key=name.lower().replace(" ", "_"), name=name, ability=current))
    if len(skills) < 10:
        raise ValueError("Skill list parse failed")

    prof = _rule("srd_abilities_proficiency-bonus")
    _must(re.search(r"Expertise feature doubles the proficiency bonus", prof), "expertise doubling")

    return Rules(
        modifier_base=modifier_base,
        modifier_divisor=modifier_divisor,
        pb_by_level=pb_by_level,
        pb_by_cr=pb_by_cr,
        passive_base=passive_base,
        spell_dc_base=spell_dc_base,
        concentration_dc_floor=conc,
        coin_values_cp=coin_values_cp,
        coin_names=coin_names,
        skills=tuple(skills),
        expertise_multiplier=2,
    )


@cache
def rules() -> Rules:
    return _parse_rules()


_ORDINAL = {"1st": 1, "2nd": 2, "3rd": 3, **{f"{n}th": n for n in range(4, 10)}}


@cache
def multiclass_slot_table() -> tuple[dict[int, tuple[int, ...]], frozenset[str]]:
    """SRD 5.1 › Multiclassing › Spellcasting (rules srd_multiclassing_spellcasting): the "Multiclass Spellcaster:
    Spell Slots per Spell Level" table, plus the classes whose levels count in full ("adding together all your
    levels in the bard, cleric, druid, sorcerer, and wizard classes").

    For a single-class full caster this table gives the same slots as the class's own table (level-for-level), and
    it is used for those classes because the Open5e copy of their "2nd" slot column is missing the 3rd-level row
    (see KNOWN_LIMITATIONS.md). Each class column is still cross-checked against it in tests.
    """
    text = _rule("srd_multiclassing_spellcasting")
    m = _must(re.search(r"adding together all your levels in the ([a-z ,]+?) classes", text), "full-caster list")
    names = re.split(r",\s*(?:and\s+)?|\s+and\s+", m.group(1))
    full = frozenset(f"srd_{n.strip()}" for n in names if n.strip())
    table_md = text[text.index("Multiclass Spellcaster: Spell Slots per Spell Level") :]
    rows = _table_rows(table_md)
    table: dict[int, tuple[int, ...]] = {}
    for r in rows[1:]:
        lv = int(re.match(r"(\d+)", r[0]).group(1))  # type: ignore[union-attr]
        table[lv] = tuple(int(v) if v.isdigit() else 0 for v in r[1:10])
    if sorted(table) != list(range(1, 21)):
        raise ValueError("Multiclass spell slot table parse failed")
    return table, full


@cache
def classes() -> dict[str, ClassInfo]:
    out: dict[str, ClassInfo] = {}
    all_classes = raw("classes")
    mc_table, full_casters = multiclass_slot_table()
    for c in all_classes:
        if c.get("subclass_of"):
            continue
        ability = None
        for f in c["features"]:
            m = re.search(r"(\w+) is your spellcasting ability", f["desc"] or "")
            if m and m.group(1).lower() in ABILITIES:
                ability = m.group(1).lower()
        slots_by_level: dict[int, list[int]] = {lvl: [0] * 9 for lvl in range(1, 21)}
        for f in c["features"]:
            if f["feature_type"] == "SPELL_SLOTS":
                spell_level = _ORDINAL[f["name"]]
                for r in f["data_for_class_table"]:
                    v = r["column_value"].strip()
                    slots_by_level[int(r["level"])][spell_level - 1] = int(v) if v.isdigit() else 0
        if c["key"] in full_casters:
            slots_by_level = {lvl: list(mc_table[lvl]) for lvl in range(1, 21)}
        pact: dict[int, int] = {}
        for f in c["features"]:
            # SRD 5.1 › Warlock › class table "Spell Slots" column (Pact Magic). The slot level column is not
            # in the snapshot; see KNOWN_LIMITATIONS.md.
            if f["feature_type"] == "CLASS_TABLE_DATA" and f["name"] == "Spell Slots":
                pact = {int(r["level"]): int(r["column_value"]) for r in f["data_for_class_table"]}
        subs = tuple((s["key"], s["name"]) for s in all_classes if (s.get("subclass_of") or {}).get("key") == c["key"])
        out[c["key"]] = ClassInfo(
            key=c["key"],
            name=c["name"],
            hit_die=int(str(c["hit_dice"]).upper().lstrip("D")),
            saving_throws=tuple(s["name"].lower() for s in c.get("saving_throws") or []),
            spellcasting_ability=ability,
            slots={lvl: tuple(v) for lvl, v in slots_by_level.items()},
            pact_slots=pact,
            subclasses=subs,
            features=tuple(f for f in c["features"] if f["feature_type"] == "CLASS_LEVEL_FEATURE"),
        )
    return out


def class_by_name(name: str) -> ClassInfo | None:
    return next((c for c in classes().values() if c.name.lower() == name.lower()), None)


@cache
def species() -> dict[str, dict[str, Any]]:
    """SRD races (2014 terminology). Subraces carry `subspecies_of`."""
    return {s["key"]: s for s in raw("species")}


@cache
def conditions() -> dict[str, dict[str, Any]]:
    return {c["key"]: c for c in raw("conditions")}


def condition_names() -> list[str]:
    return sorted(c["name"] for c in raw("conditions"))


@cache
def creatures() -> dict[str, dict[str, Any]]:
    return {c["key"]: c for c in raw("creatures")}


@cache
def items_catalog() -> dict[str, dict[str, Any]]:
    """SRD equipment and magic items keyed by Open5e key."""
    out = {i["key"]: i for i in raw("items")}
    out.update({i["key"]: i for i in raw("magicitems")})
    return out


@cache
def spells() -> dict[str, dict[str, Any]]:
    return {s["key"]: s for s in raw("spells")}


def cr_value(cr: float | str | Fraction | None) -> Fraction:
    if cr is None:
        return Fraction(0)
    if isinstance(cr, Fraction):
        return cr
    if isinstance(cr, str):
        return _num(cr) if cr.strip() in _FRACTIONS else Fraction(cr)
    return Fraction(cr).limit_denominator(8)


def meta() -> dict[str, Any]:
    return json.loads((DATA / "meta.json").read_text(encoding="utf-8"))
