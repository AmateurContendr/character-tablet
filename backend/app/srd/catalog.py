"""Typed access to the SRD 5.2.1 snapshot (Open5e `srd-2024`, CC-BY-4.0).

This module is the ONLY code that reads app/srd/data/*.json. Every rule table below is parsed from
snapshot text and names its SRD source, so no rule number is typed in from memory. If parsing fails
(the snapshot changed shape), import fails loudly instead of silently using a wrong number.

Two numbers are not in Open5e's srd-2024 copy (it has no Equipment "Coins" table and no Rules Glossary):
coin values and the concentration DC. Those come from SRD 5.1 rules saved in srd51_supplement.json.
Personal content packs (app/content/packs.py) are merged on top of the SRD lists by the functions below.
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
DOC_KEY = "srd-2024"
SUPPLEMENT_DOC_KEY = "srd-2014"

ABILITIES = ("strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma")
ABILITY_ABBR = {a: a[:3] for a in ABILITIES}


def _load(name: str) -> list[dict[str, Any]]:
    return json.loads((DATA / f"{name}.json").read_text(encoding="utf-8"))


@cache
def raw(name: str) -> list[dict[str, Any]]:
    """Raw SRD snapshot entries for one endpoint (species, classes, creatures, items, ...)."""
    return _load(name)


def _rule(key: str) -> str:
    for r in raw("rules") + raw("srd51_supplement"):
        if r["key"] == key:
            return r["desc"]
    raise LookupError(f"SRD rule {key} missing from snapshot")


def rule_text(key: str) -> str:
    """Text of one SRD rule entry by Open5e key."""
    return _rule(key)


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
    s = s.strip().replace(",", "").replace("−", "-").replace("+", "")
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
    pact_slot_level: dict[int, int]
    subclasses: tuple[tuple[str, str], ...]
    features: tuple[dict[str, Any], ...] = field(repr=False)


@dataclass(frozen=True)
class Rules:
    # SRD 5.2.1 › The Six Abilities › Ability Modifiers table (rules srd-2024_the-six-abilities_ability-modifiers).
    modifier_table: dict[int, int]
    # SRD 5.2.1 › Classes › every class table "Proficiency Bonus" column (identical across classes).
    pb_by_level: dict[int, int]
    # SRD 5.2.1 › Monsters: the snapshot has no "Proficiency Bonus by CR" table, so it is read back from the stat
    # blocks themselves (saving throw bonus minus ability modifier, which must agree for every creature of a CR).
    pb_by_cr: dict[Fraction, int]
    # SRD 5.2.1 › Character Creation › Step 5 (rules srd-2024_create-your-character_character-creation-details):
    # "Passive Perception = 10 + Wisdom (Perception) check modifier".
    passive_base: int
    # Same entry: "Spell save DC = 8 + spellcasting ability modifier + Proficiency Bonus".
    spell_dc_base: int
    # SRD 5.1 › Spellcasting › Duration › Concentration (srd51_supplement: srd_spellcasting_duration):
    # "The DC equals 10 or half the damage you take, whichever number is higher."
    concentration_dc_floor: int
    # SRD 5.1 › Equipment › Coins › Standard Exchange Rates (srd51_supplement: srd_coins_exchange-rates).
    coin_values_cp: dict[str, int]
    coin_names: dict[str, str]
    # SRD 5.2.1 › Proficiency › Skill Proficiencies, "Skills" table (rules srd-2024_proficiency_skill-proficiencies).
    skills: tuple[Skill, ...]
    # SRD 5.2.1 › Proficiency › The Bonus Doesn't Stack: "the Expertise feature ... doubles the Proficiency Bonus".
    expertise_multiplier: int


def _range(cell: str) -> range:
    a, _, b = cell.replace("–", "-").partition("-")
    return range(int(a), int(b or a) + 1)


def _pb_by_cr() -> dict[Fraction, int]:
    seen: dict[Fraction, set[int]] = {}
    for c in raw("creatures"):
        saves, mods = c.get("saving_throws") or {}, c.get("modifiers") or {}
        diffs = {saves[a] - mods[a] for a in ABILITIES if a in saves and a in mods} - {0}
        if diffs:
            seen.setdefault(cr_value(c["challenge_rating"]), set()).update(diffs)
    out: dict[Fraction, int] = {}
    for cr, vals in seen.items():
        if len(vals) != 1:
            raise ValueError(f"Stat blocks of CR {cr} disagree on the proficiency bonus: {vals}")
        out[cr] = vals.pop()
    return out


def _parse_rules() -> Rules:
    mod_rows = _table_rows(_rule("srd-2024_the-six-abilities_ability-modifiers"))
    if mod_rows[0] != ["Score", "Modifier"]:
        raise ValueError("Ability Modifiers table header changed")
    modifier_table = {score: int(_num(mod)) for cell, mod in mod_rows[1:] for score in _range(cell)}
    if sorted(modifier_table) != list(range(1, 31)):
        raise ValueError("Ability Modifiers table must cover scores 1-30")

    wizard = next(c for c in raw("classes") if c["key"] == f"{DOC_KEY}_wizard")
    pb_col = next(f for f in wizard["features"] if f["feature_type"] == "PROFICIENCY_BONUS")
    pb_by_level = {int(r["level"]): int(_num(r["column_value"])) for r in pb_col["data_for_class_table"]}
    for cls in raw("classes"):
        for f in cls["features"]:
            if f["feature_type"] == "PROFICIENCY_BONUS":
                other = {int(r["level"]): int(_num(r["column_value"])) for r in f["data_for_class_table"]}
                if other != pb_by_level:
                    raise ValueError(f"{cls['key']} proficiency bonus column differs")
    if sorted(pb_by_level) != list(range(1, 21)):
        raise ValueError("Proficiency bonus column must cover levels 1-20")

    details = _rule("srd-2024_create-your-character_character-creation-details")
    passive_base = int(
        _must(
            re.search(r"Passive Perception\*?\s*=\s*(\d+) \+ Wisdom \(Perception\) check modifier", details),
            "passive perception formula",
        ).group(1)
    )
    spell_dc_base = int(
        _must(
            re.search(r"Spell save DC\*?\s*=\s*(\d+) \+ spellcasting ability modifier \+ Proficiency Bonus", details),
            "spell save DC formula",
        ).group(1)
    )

    duration = _rule("srd_spellcasting_duration")
    conc = int(
        _must(
            re.search(r"The DC equals (\d+) or half the damage you take, whichever number is higher", duration),
            "concentration DC",
        ).group(1)
    )

    coin_rows = _table_rows(_rule("srd_coins_exchange-rates"))
    cp_col = coin_rows[0].index("CP")
    coin_values_cp: dict[str, int] = {}
    coin_names: dict[str, str] = {}
    for row in coin_rows[1:]:
        cm = _must(re.match(r"(\w+) \((\w+)\)", row[0]), "coin row")
        abbr = cm.group(2).lower()
        coin_values_cp[abbr] = int(_num(row[cp_col]))
        coin_names[abbr] = cm.group(1)

    skill_rows = _table_rows(_rule("srd-2024_proficiency_skill-proficiencies"))
    if skill_rows[0][:2] != ["Skill", "Ability"]:
        raise ValueError("Skills table header changed")
    skills = tuple(
        Skill(key=name.lower().replace(" ", "_"), name=name, ability=ability.lower())
        for name, ability, *_ in skill_rows[1:]
    )
    if len(skills) < 10 or any(s.ability not in ABILITIES for s in skills):
        raise ValueError("Skill list parse failed")

    stack = _rule("srd-2024_proficiency_bonus-dont-stack")
    _must(re.search(r"Expertise feature .{0,40}doubles the Proficiency Bonus", stack), "expertise doubling")

    return Rules(
        modifier_table=modifier_table,
        pb_by_level=pb_by_level,
        pb_by_cr=_pb_by_cr(),
        passive_base=passive_base,
        spell_dc_base=spell_dc_base,
        concentration_dc_floor=conc,
        coin_values_cp=coin_values_cp,
        coin_names=coin_names,
        skills=skills,
        expertise_multiplier=2,
    )


@cache
def rules() -> Rules:
    return _parse_rules()


@dataclass(frozen=True)
class GridRules:
    """Map and tabletop rules, each parsed from the snapshot."""

    # SRD 5.2.1 › Combat › Playing on a Grid (rules srd-2024_combat_playing-on-a-grid): "Each square represents
    # 5 feet."
    feet_per_square: int
    # Same entry: "It costs 1 square of movement to enter an unoccupied square that's adjacent to your space
    # (orthogonally or diagonally adjacent)", and Ranges: "count squares from a square adjacent to one of them and
    # stop counting in the space of the other one. Count by the shortest route." So a diagonal step counts 1.
    diagonal_squares: int
    # SRD 5.2.1 › Combat › Movement and Position › Creature Size and Space table
    # (rules srd-2024_combat_movement-and-position): width of a creature's space, in squares.
    space_squares: dict[str, Fraction]
    # SRD 5.2.1 › Combat › Melee Attacks › Reach (rules srd-2024_combat_melee-attacks): "A creature has a 5-foot
    # reach".
    base_reach_feet: int
    # SRD 5.2.1 › Weapon properties › Reach (weaponproperties srd-2024_reach-wp): "adds 5 feet to your reach".
    reach_property_feet: int
    # SRD 5.2.1 › Damage and Healing › Hit Points (rules srd-2024_damage-and-healing_hit-points): "If you have half
    # your Hit Points or fewer, you're Bloodied" (the fraction, as numerator/denominator).
    bloodied_fraction: Fraction


_FRACTION_WORDS = {"half": Fraction(1, 2)}


@cache
def grid_rules() -> GridRules:
    grid = _rule("srd-2024_combat_playing-on-a-grid")
    feet = int(_must(re.search(r"Each square represents (\d+) feet", grid), "grid square size").group(1))
    diag = int(
        _must(
            re.search(
                r"It costs (\d+) square of movement to enter an unoccupied square that.s adjacent to your space "
                r"\(orthogonally or diagonally adjacent\)",
                grid,
            ),
            "diagonal movement cost",
        ).group(1)
    )
    _must(re.search(r"count squares from a square adjacent to one of them", grid), "grid range counting")

    rows = _table_rows(_rule("srd-2024_combat_movement-and-position"))
    if not any(r[:3] == ["Size", "Space (Feet)", "Space (Squares)"] for r in rows):
        raise ValueError("Creature Size and Space table header changed")
    space: dict[str, Fraction] = {}
    for r in rows:
        if len(r) < 2 or r[0] == "Size":
            continue
        m = re.match(r"(\d+)(½)? by", r[1])
        if m is None:
            continue
        ft = Fraction(int(m.group(1))) + (Fraction(1, 2) if m.group(2) else 0)
        space[r[0].lower()] = ft / feet
    if not {"tiny", "small", "medium", "large", "huge", "gargantuan"} <= set(space):
        raise ValueError("Creature Size and Space table parse failed")

    melee = _rule("srd-2024_combat_melee-attacks")
    base_reach = int(_must(re.search(r"A creature has a (\d+)-foot reach", melee), "base reach").group(1))
    prop = next(p for p in raw("weaponproperties") if p["key"] == f"{DOC_KEY}_reach-wp")
    reach_add = int(_must(re.search(r"adds (\d+) feet to your reach", prop["desc"]), "Reach property").group(1))

    hp = _rule("srd-2024_damage-and-healing_hit-points")
    word = _must(re.search(r"If you have (\w+) your Hit Points or fewer, you.re Bloodied", hp), "Bloodied").group(1)
    return GridRules(feet, diag, space, base_reach, reach_add, _FRACTION_WORDS[word])


def _toolbox(key: str) -> str:
    """Text of one rule read from the official SRD 5.2.1 PDF (srd521_toolbox.json, scripts/extract_srd521_pdf.py)."""
    for e in _load("srd521_toolbox"):
        if e["key"] == key:
            return e["desc"]
    raise LookupError(f"SRD rule {key} missing from srd521_toolbox.json")


@dataclass(frozen=True)
class ActionRules:
    """What a creature can do on a turn, for the combat page's action tracker."""

    # SRD 5.2.1 › Playing the Game › Actions, "Actions" table (srd521_toolbox srd-2024_playing-the-game_actions):
    # (action, summary) in printed order.
    actions: tuple[tuple[str, str], ...]
    # SRD 5.2.1 › Rules Glossary › Unarmed Strike (srd521_toolbox srd-2024_rules-glossary_unarmed-strike): the
    # options (Damage, Grapple, Shove) with their text.
    unarmed_options: tuple[tuple[str, str], ...]
    # Same entry: "The DC for the saving throw ... equals 8 plus your Strength modifier and Proficiency Bonus".
    unarmed_dc_base: int
    # Same entry, Damage: "Your bonus to the roll equals your Strength modifier plus your Proficiency Bonus. On a hit,
    # the target takes Bludgeoning damage equal to 1 plus your Strength modifier."
    unarmed_damage_base: int
    # SRD 5.2.1 › Combat › Melee Attacks › Opportunity Attacks (rules srd-2024_combat_melee-attacks), "Making an
    # Opportunity Attack": take a Reaction to make one melee attack.
    opportunity_attack: str
    # SRD 5.2.1 › Weapon properties › Light (weaponproperties srd-2024_light-wp): one extra attack as a Bonus Action.
    light_property: str
    # SRD 5.2.1 › Magic Items › Potions › Using a Potion (srd521_toolbox srd-2024_magic-items_potions): "Drinking a
    # potion or administering it to another creature requires a Bonus Action."
    using_a_potion: str
    # SRD 5.2.1 › Spells › Haste (spells srd-2024_haste): "it gains an additional action on each of its turns", and
    # what that action can be used for.
    haste_extra_actions: int
    haste_limit: str
    # Haste's duration in turns: its duration (spells srd-2024_haste "duration") over the length of a round, "A round
    # represents about 6 seconds" (rules srd-2024_combat_the-order-of-combat).
    haste_turns: int


_NUMBER_WORDS = {"an": 1, "one": 1, "two": 2}


@cache
def action_rules() -> ActionRules:
    rows = _table_rows(_toolbox("srd-2024_playing-the-game_actions"))
    if not rows or rows[0][:2] != ["Action", "Summary"]:
        raise ValueError("Actions table header changed")
    actions = tuple((r[0], r[1]) for r in rows[1:] if len(r) >= 2)
    if len(actions) < 10:
        raise ValueError("Actions table parse failed")

    unarmed = _toolbox("srd-2024_rules-glossary_unarmed-strike")
    options = tuple(
        (m.group(1), m.group(2).strip()) for m in re.finditer(r"^([A-Z][a-z]+)\. (.+)$", unarmed, re.MULTILINE)
    )
    if [o for o, _ in options] != ["Damage", "Grapple", "Shove"]:
        raise ValueError(f"Unarmed Strike options parse failed: {options}")
    dc = int(
        _must(
            re.search(r"equals (\d+) plus your Strength modifier and Proficiency Bonus", unarmed), "Unarmed Strike DC"
        ).group(1)
    )

    _must(re.search(r"Your bonus to the roll equals your Strength modifier plus your Proficiency Bonus", unarmed), "UA")
    dmg = int(
        _must(re.search(r"Bludgeoning damage equal to (\d+) plus your Strength modifier", unarmed), "UA damage").group(
            1
        )
    )

    melee = _rule("srd-2024_combat_melee-attacks")
    opp = _must(re.search(r"\*\*Making an Opportunity Attack\.\*\* (.+)", melee), "Opportunity Attack").group(1)
    light = next(p for p in raw("weaponproperties") if p["key"] == f"{DOC_KEY}_light-wp")["desc"]
    potion = _toolbox("srd-2024_magic-items_potions")
    _must(re.search(r"Drinking a potion .* requires a Bonus Action", potion), "Using a Potion")

    haste = spells()[f"{DOC_KEY}_haste"]
    extra = _must(re.search(r"it gains (an|one|two) additional actions? on each of its turns", haste["desc"]), "Haste")
    limit = _must(re.search(r"That action can be used to take only [^.]+\.", haste["desc"]), "Haste limit").group(0)
    minutes = int(_must(re.fullmatch(r"(\d+) minutes?", haste["duration"]), "Haste duration").group(1))
    order = _rule("srd-2024_combat_the-order-of-combat")
    round_s = int(_must(re.search(r"A round represents about (\d+) seconds", order), "round length").group(1))
    return ActionRules(
        actions=actions,
        unarmed_options=options,
        unarmed_dc_base=dc,
        unarmed_damage_base=dmg,
        opportunity_attack=opp.strip(),
        light_property=light,
        using_a_potion=potion,
        haste_extra_actions=_NUMBER_WORDS[extra.group(1)],
        haste_limit=limit,
        haste_turns=minutes * 60 // round_s,
    )


@dataclass(frozen=True)
class TravelPace:
    """One row of the Travel Pace table and its game effect (SRD 5.2.1 › Exploration › Travel Pace,
    rules srd-2024_exploration_travel)."""

    name: str
    feet_per_minute: int
    miles_per_hour: int
    miles_per_day: int
    effect: str


@cache
def sending_word_limit() -> int:
    """The longest message the Sending spell carries, in words (the Sending stones add-on uses it)."""
    # SRD 5.2.1 › Spells › Sending (spell srd-2024_sending): "You send a short message of 25 words or fewer…"
    spell = next((s for s in raw("spells") if s["key"] == f"{DOC_KEY}_sending"), None)
    m = re.search(r"message of (\d+) words or fewer", (spell or {}).get("desc", ""))
    if not m:
        raise ValueError("Sending spell text changed")
    return int(m.group(1))


@cache
def travel_paces() -> tuple[TravelPace, ...]:
    text = _rule("srd-2024_exploration_travel")
    rows = _table_rows(text)
    if not rows or [c.strip() for c in rows[0][:4]] != ["Pace", "Minute", "Hour", "Day"]:
        raise ValueError("Travel Pace table header changed")
    out = []
    for r in rows[1:]:
        cells = [c.strip() for c in r]
        if len(cells) < 4:
            continue
        ft = int(_must(re.fullmatch(r"(\d+) feet", cells[1]), "pace per minute").group(1))
        mph = int(_must(re.fullmatch(r"(\d+) miles", cells[2]), "pace per hour").group(1))
        mpd = int(_must(re.fullmatch(r"(\d+) miles", cells[3]), "pace per day").group(1))
        effect = _must(re.search(rf"\*\*{cells[0]}\.\*\* ([^\n]+)", text), f"{cells[0]} pace effect").group(1)
        out.append(TravelPace(cells[0], ft, mph, mpd, effect.strip()))
    if [p.name for p in out] != ["Fast", "Normal", "Slow"]:
        raise ValueError(f"Travel Pace table parse failed: {out}")
    return tuple(out)


_ORDINAL = {"1st": 1, "2nd": 2, "3rd": 3, **{f"{n}th": n for n in range(4, 10)}}


@cache
def multiclass_slot_table() -> tuple[dict[int, tuple[int, ...]], frozenset[str]]:
    """SRD 5.2.1 › Multiclassing › Spellcasting (rules srd-2024_multiclassing_spellcasting): the Multiclass
    Spellcaster table, plus the classes whose levels count in full ("All your levels in the Bard, Cleric, Druid,
    Sorcerer, and Wizard classes"). Each full caster's own slot columns are cross-checked against it in tests.
    """
    text = _rule("srd-2024_multiclassing_spellcasting")
    m = _must(re.search(r"All your levels in the ([A-Za-z ,]+?) classes", text), "full-caster list")
    names = re.split(r",\s*(?:and\s+)?|\s+and\s+", m.group(1))
    full = frozenset(f"{DOC_KEY}_{n.strip().lower()}" for n in names if n.strip())
    rows = _table_rows(text)
    if rows[0][:2] != ["Level", "1"]:
        raise ValueError("Multiclass Spellcaster table header changed")
    table: dict[int, tuple[int, ...]] = {}
    for r in rows[1:]:
        table[int(r[0])] = tuple(int(v) if v.isdigit() else 0 for v in r[1:10])
    if sorted(table) != list(range(1, 21)):
        raise ValueError("Multiclass spell slot table parse failed")
    return table, full


@cache
def classes() -> dict[str, ClassInfo]:
    out: dict[str, ClassInfo] = {}
    all_classes = raw("classes")
    for c in all_classes:
        if c.get("subclass_of"):
            continue
        ability = None
        for f in c["features"]:
            # SRD 5.2.1 › <class> › Spellcasting / Pact Magic: "**Spellcasting Ability.** X is your spellcasting
            # ability for your <class> spells."
            m = re.search(r"\*\*Spellcasting Ability\.\*\* (\w+) is (?:your|the) spellcasting ability", f["desc"] or "")
            if m and m.group(1).lower() in ABILITIES:
                ability = m.group(1).lower()
        slots_by_level: dict[int, list[int]] = {lvl: [0] * 9 for lvl in range(1, 21)}
        for f in c["features"]:
            if f["feature_type"] == "SPELL_SLOTS":
                spell_level = _ORDINAL[f["name"]]
                for r in f["data_for_class_table"]:
                    v = r["column_value"].strip()
                    slots_by_level[int(r["level"])][spell_level - 1] = int(v) if v.isdigit() else 0
        pact: dict[int, int] = {}
        pact_level: dict[int, int] = {}
        for f in c["features"]:
            # SRD 5.2.1 › Warlock › Warlock Features table, "Spell Slots" and "Slot Level" columns (Pact Magic).
            if f["feature_type"] == "CLASS_TABLE_DATA" and f["name"] == "Spell Slots":
                pact = {int(r["level"]): int(r["column_value"]) for r in f["data_for_class_table"]}
            if f["feature_type"] == "CLASS_TABLE_DATA" and f["name"] == "Slot Level":
                pact_level = {int(r["level"]): _ORDINAL[r["column_value"]] for r in f["data_for_class_table"]}
        subs = tuple((s["key"], s["name"]) for s in all_classes if (s.get("subclass_of") or {}).get("key") == c["key"])
        out[c["key"]] = ClassInfo(
            key=c["key"],
            name=c["name"],
            hit_die=int(str(c["hit_dice"]).upper().lstrip("D")),
            saving_throws=tuple(s["name"].lower() for s in c.get("saving_throws") or []),
            spellcasting_ability=ability,
            slots={lvl: tuple(v) for lvl, v in slots_by_level.items()},
            pact_slots=pact,
            pact_slot_level=pact_level,
            subclasses=subs,
            features=tuple(f for f in c["features"] if f["feature_type"] == "CLASS_LEVEL_FEATURE"),
        )
    return out


def class_by_name(name: str) -> ClassInfo | None:
    return next((c for c in classes().values() if c.name.lower() == name.lower()), None)


# --- character building (used by the premade characters) -----------------------------------------------------


def _skill_keys(names: str) -> list[str]:
    # Matched without spaces: the snapshot has stray ones inside words ("Na ture", "In sight").
    by_name = {sk.name.lower().replace(" ", ""): sk.key for sk in rules().skills}
    out = []
    for n in re.split(r",\s*(?:or\s+)?|\s+and\s+|\s+or\s+", names.strip().rstrip(".")):
        key = by_name.get(n.strip().lower().replace(" ", ""))
        if key is None:
            raise ValueError(f"Unknown skill {n!r} in the SRD snapshot")
        out.append(key)
    return out


@cache
def class_skill_choices() -> dict[str, tuple[int, tuple[str, ...]]]:
    """Class key -> (how many to choose, skill keys to choose from).
    SRD 5.2.1 › <class> › Core <class> Traits table, "Skill Proficiencies" row ("Choose 2: Athletics, ...")."""
    words = {"1": 1, "2": 2, "3": 3, "4": 4, "one": 1, "two": 2, "three": 3, "four": 4}
    out: dict[str, tuple[int, tuple[str, ...]]] = {}
    for c in raw("classes"):
        if c.get("subclass_of"):
            continue
        for f in c["features"]:
            # "Choose 2: Athletics, ..." or "Choose any 3 skills".
            m = re.search(r"\|Skill Proficiencies\|Choose (any )?(\w+)(?: skills)?:? ?([^|]*)\|", f.get("desc") or "")
            if m:
                opts = tuple(sk.key for sk in rules().skills) if m.group(1) else tuple(_skill_keys(m.group(3)))
                out[c["key"]] = (words[m.group(2).lower()], opts)
    return out


@cache
def backgrounds() -> dict[str, dict[str, Any]]:
    """SRD 5.2.1 backgrounds by name, with their skill keys.
    SRD 5.2.1 › Character Origins › <background> › "Skill Proficiencies" (e.g. "Insight and Religion")."""
    out = {}
    for b in raw("backgrounds"):
        skills = next((x["desc"] for x in b["benefits"] if x["type"] == "skill_proficiency"), "")
        out[b["name"]] = {"key": b["key"], "name": b["name"], "skills": tuple(_skill_keys(skills)) if skills else ()}
    return out


@cache
def standard_array() -> tuple[int, ...]:
    """SRD 5.2.1 › Creating a Character › Step 3 (rules srd-2024_create-your-character_ability-scores):
    "**Standard Array.** Use the following six scores for your abilities: 15, 14, 13, 12, 10, 8." """
    for r in raw("rules"):
        m = re.search(r"\*\*Standard Array\.\*\*[^:]*: ([\d, ]+)", r.get("desc") or "")
        if m:
            return tuple(int(x) for x in m.group(1).split(","))
    raise ValueError("Could not parse the Standard Array from the SRD snapshot")


@cache
def unarmored_ac_base() -> int:
    """SRD 5.2.1 › Creating a Character › Character Creation Details (rules srd-2024_create-your-character_...):
    "Without armor or a shield, your base Armor Class is 10 plus your Dexterity modifier." """
    for r in raw("rules"):
        m = re.search(
            r"Without armor or a shield, your base Armor Class is (\d+) plus your Dexterity", r.get("desc") or ""
        )
        if m:
            return int(m.group(1))
    raise ValueError("Could not parse base Armor Class from the SRD snapshot")


def level1_hp_base(class_key: str) -> int:
    """SRD 5.2.1 › <class> › "Hit Points at 1st Level: 12 + your Constitution modifier" -> 12."""
    c = next(c for c in raw("classes") if c["key"] == class_key)
    return int(
        _must(re.match(r"(\d+)", c["hit_points"]["hit_points_at_1st_level"]), f"{class_key} level-1 HP").group(1)
    )


def species_speed(name: str) -> int:
    """SRD 5.2.1 › <species> › Speed trait ("30 feet")."""
    s = next(s for s in species().values() if s["name"].lower() == name.lower())
    trait = next(t for t in s["traits"] if t.get("type") == "SPEED")
    return int(_must(re.match(r"(\d+)", trait["desc"]), f"{name} speed").group(1))


@cache
def species() -> dict[str, dict[str, Any]]:
    """SRD 5.2.1 species (no subspecies in the 2024 SRD)."""
    return {s["key"]: s for s in raw("species")}


@cache
def conditions() -> dict[str, dict[str, Any]]:
    return {c["key"]: c for c in raw("conditions")}


def condition_names() -> list[str]:
    return sorted(c["name"] for c in raw("conditions"))


@cache
def creatures() -> dict[str, dict[str, Any]]:
    """SRD stat blocks plus content-pack creatures (same Open5e shape; pack entries carry a `pack` name)."""
    out = {c["key"]: c for c in raw("creatures")}
    out.update({c["key"]: c for c in packs().creatures})
    out.update({c["key"]: c for c in homebrew().creatures})
    return out


@cache
def packs():  # -> app.content.packs.Packs
    """The user's personal content packs (app/content/packs.py), merged into the lists below."""
    from app.content import packs as content_packs

    return content_packs.load()


@cache
def pack_documents() -> dict[str, str]:
    """Library key -> the content pack ("pack-<name>") it comes from, for every content-pack entry."""
    p = packs()
    return {e["key"]: e["document"] for e in (*p.spells, *p.weapons, *p.items, *p.creatures)}


def homebrew():  # -> app.content.homebrew.Homebrew
    """Homebrew made in the Library (app/content/homebrew.py keeps it in memory; this module never reads the DB)."""
    from app.content import homebrew as content_homebrew

    return content_homebrew.current()


def reload_packs() -> None:
    """Re-read the content pack files (after the user edits them)."""
    for f in (packs, pack_documents, items_catalog, spells, weapons, creatures):
        f.cache_clear()


def is_srd(entry: dict[str, Any]) -> bool:
    return entry.get("document") in (DOC_KEY, SUPPLEMENT_DOC_KEY)


def is_app_made(entry: dict[str, Any]) -> bool:
    """Built-in data written for this app (the food list): neither SRD nor the user's own content."""
    from app.content.foods import APP_DOC_KEY

    return entry.get("document") == APP_DOC_KEY


def is_user_created(entry: dict[str, Any]) -> bool:
    """Content from the user's own packs (labelled "User-created")."""
    return not is_srd(entry) and not is_app_made(entry)


def item_source(entry: dict[str, Any]) -> str:
    """Item.source for a campaign item copied from this Compendium entry: "srd", "app" (built-in food) or "custom"."""
    return "srd" if is_srd(entry) else "app" if is_app_made(entry) else "custom"


@cache
def app_foods() -> list[dict[str, Any]]:
    from app.content import foods

    return foods.items()


@cache
def items_catalog() -> dict[str, dict[str, Any]]:
    """SRD equipment and magic items keyed by Open5e key, plus the app's built-in food (not SRD; see
    app/content/foods.py) and content-pack items and weapons."""
    out = {i["key"]: i for i in raw("items")}
    out.update({i["key"]: i for i in raw("magicitems")})
    out.update({i["key"]: i for i in app_foods()})
    out.update({i["key"]: i for i in packs().items})
    out.update({i["key"]: i for i in homebrew().items})
    return out


@cache
def public_item_references() -> dict[str, dict[str, Any]]:
    """Exact-name references from the public snapshot, never from private packs or homebrew."""
    out = {}
    for entry in (*raw("items"), *raw("magicitems")):
        if is_srd(entry):
            out.setdefault(entry["name"].strip().casefold(), entry)
    return out


@cache
def equipment_keys() -> frozenset[str]:
    """Keys of the SRD equipment list (snapshot items.json: mundane gear, weapons, armor, tools). The SRD's magic
    items are the separate magicitems.json."""
    return frozenset(i["key"] for i in raw("items"))


@cache
def spells() -> dict[str, dict[str, Any]]:
    """SRD spells plus content-pack spells."""
    out = {s["key"]: s for s in raw("spells")}
    out.update({s["key"]: s for s in packs().spells})
    out.update({s["key"]: s for s in homebrew().spells})
    return out


@cache
def weapons() -> dict[str, dict[str, Any]]:
    """SRD weapons (joined with their equipment entry for cost and weight) plus content-pack weapons."""
    items = {i["key"]: i for i in raw("items")}
    out = {}
    for w in raw("weapons"):
        item = items.get(w["key"]) or {}
        out[w["key"]] = {**w, "cost": item.get("cost"), "weight": item.get("weight"), "desc": item.get("desc", "")}
    for w in packs().weapons:
        item = next(i for i in packs().items if i["key"] == w["key"])
        out[w["key"]] = {**w, "cost": item["cost"], "weight": item["weight"]}
    hb_items = {i["key"]: i for i in homebrew().items}
    for w in homebrew().weapons:
        item = hb_items[w["key"]]
        out[w["key"]] = {**w, "cost": item["cost"], "weight": item["weight"]}
    return out


@cache
def weapon_properties() -> dict[str, dict[str, Any]]:
    """SRD 5.2.1 weapon property and mastery definitions by name (Open5e weaponproperties)."""
    return {p["name"]: p for p in raw("weaponproperties")}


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


@cache
def encounter_xp_budget() -> dict[int, dict[str, int]]:
    """Party level -> XP budget per character for each encounter difficulty ("low", "moderate", "high").

    SRD 5.2.1 › Gameplay Toolbox › Combat Encounters › Combat Encounter Difficulty › Step 2: Determine Your XP
    Budget, "XP Budget per Character" table (page 201; srd521_toolbox.json, extracted from the official PDF by
    scripts/extract_srd521_pdf.py because Open5e's API has no Gameplay Toolbox entries)."""
    entries = {e["key"]: e for e in _load("srd521_toolbox")}
    rows = _table_rows(entries["srd-2024_gameplay-toolbox_combat-encounter-difficulty"]["desc"])
    head = [h.lower() for h in rows[0]]
    cols = {d: head.index(d) for d in ("low", "moderate", "high")}
    out = {int(r[0]): {d: int(_num(r[i])) for d, i in cols.items()} for r in rows[1:]}
    if sorted(out) != list(range(1, 21)):
        raise ValueError("Could not parse the XP Budget per Character table from the SRD snapshot")
    return out


@cache
def xp_by_cr() -> dict[Fraction, int]:
    """Challenge rating -> XP, read back from the SRD 5.2.1 stat blocks (each has its XP; the snapshot has no
    separate "Experience Points by Challenge Rating" table). Used for creatures with a CR but no stat block XP."""
    seen: dict[Fraction, set[int]] = {}
    for c in raw("creatures"):
        if c.get("experience_points") is not None:
            seen.setdefault(cr_value(c.get("challenge_rating")), set()).add(int(c["experience_points"]))
    # Only CR 0 disagrees (some CR 0 stat blocks are worth 0 XP, others 10); the smaller value is used.
    return {cr: min(v) for cr, v in seen.items()}


def creature_xp(key: str | None, cr: str | float | None = None) -> int | None:
    """XP of a stat block (its own value), else of its challenge rating; None when neither is known."""
    sb = creatures().get(key or "")
    if sb and sb.get("experience_points") is not None:
        return int(sb["experience_points"])
    if sb and cr is None:
        cr = sb.get("challenge_rating")
    if cr is None or cr == "":
        return None
    try:
        return xp_by_cr().get(cr_value(cr))
    except (ValueError, ZeroDivisionError):
        return None


@cache
def magic_item_values_gp() -> dict[str, int | None]:
    """Magic item rarity -> value in GP (None = "Priceless", the Artifact row).

    SRD 5.2.1 › Magic Items › Magic Item Rarity › "Magic Item Rarities and Values" table (page 205;
    srd521_toolbox.json, extracted from the official PDF by scripts/extract_srd521_pdf.py). Its footnote, "Halve the
    value for a consumable item other than a Spell Scroll", is applied by the caller; the SRD also says to add the cost
    of an incorporated item that has a purchase cost in "Equipment" (e.g. the armor in +1 Armor)."""
    entries = {e["key"]: e for e in _load("srd521_toolbox")}
    rows = _table_rows(entries["srd-2024_magic-items_magic-item-rarity"]["desc"])
    out: dict[str, int | None] = {}
    for r in rows[1:]:
        cell = r[1].strip()
        out[r[0].strip()] = int(_num(cell.split()[0])) if cell[:1].isdigit() else None
    if "Common" not in out or "Legendary" not in out:
        raise ValueError("Could not parse the Magic Item Rarities and Values table from the SRD snapshot")
    return out


@cache
def food_prices_cp() -> dict[str, int]:
    """Row name -> price in copper, e.g. "Ale (mug)" -> 4, "Meal: Modest" -> 10, "Wine (bottle): Fine" -> 1000.

    SRD 5.2.1 › Equipment › Lifestyle Expenses › "Food, Drink, and Lodging" table (pages 101-102;
    srd521_toolbox.json, extracted from the official PDF by scripts/extract_srd521_pdf.py because Open5e's API
    doesn't serve it). Coin values: SRD 5.1 Standard Exchange Rates (rules().coin_values_cp)."""
    entries = {e["key"]: e for e in _load("srd521_toolbox")}
    rows = _table_rows(entries["srd-2024_equipment_food-drink-and-lodging"]["desc"])
    coins = rules().coin_values_cp
    out: dict[str, int] = {}
    for r in rows[1:]:
        m = _must(re.fullmatch(r"([\d,]+) (CP|SP|EP|GP|PP)", r[1].strip()), "food price")
        out[r[0].strip()] = int(_num(m[1])) * coins[m[2].lower()]
    if "Ale (mug)" not in out or "Meal: Aristocratic" not in out:
        raise ValueError("Could not parse the Food, Drink, and Lodging table from the SRD snapshot")
    return out


@dataclass(frozen=True)
class HirelingRate:
    service: str
    cost_cp: int
    per: str  # "day" or "mile"


@cache
def hireling_rates() -> tuple[HirelingRate, ...]:
    """SRD 5.2.1 › Equipment › Hirelings, "Hirelings" table (page 102; srd521_toolbox.json, key
    srd-2024_equipment_hirelings, read from the official PDF by scripts/extract_srd521_pdf.py because Open5e's API
    doesn't serve it): Skilled hireling 2 GP per day, Untrained hireling 2 SP per day, Messenger 2 CP per mile. The
    pay shown is a minimum. Coin values: SRD 5.1 Standard Exchange Rates (rules().coin_values_cp)."""
    rows = _table_rows(_toolbox("srd-2024_equipment_hirelings"))
    coins = rules().coin_values_cp
    out = []
    for r in rows[1:]:
        m = _must(re.fullmatch(r"([\d,]+) (CP|SP|EP|GP|PP) per (day|mile)", r[1].strip()), "hireling pay")
        out.append(HirelingRate(r[0].strip(), int(_num(m[1])) * coins[m[2].lower()], m[3]))
    if [h.service for h in out] != ["Skilled hireling", "Untrained hireling", "Messenger"]:
        raise ValueError(f"Could not parse the Hirelings table: {out}")
    return tuple(out)


@dataclass(frozen=True)
class ScrollLevel:
    level: int  # 0 = cantrip
    rarity: str
    save_dc: int
    attack_bonus: int
    scribe_days: int
    scribe_cost_cp: int


@cache
def spell_scroll_levels() -> dict[int, ScrollLevel]:
    """Spell level (0 = cantrip) -> the scroll's rarity, save DC, attack bonus, scribing time and scribing cost.

    Rarity, save DC and attack bonus: SRD 5.2.1 › Magic Items › Magic Items A-Z › Spell Scroll, its table (page 244;
    srd521_toolbox.json key srd-2024_magic-items_spell-scroll). Time and cost: SRD 5.2.1 › Equipment › Scribing Spell
    Scrolls, "Spell Scroll Costs" table (page 103; key srd-2024_equipment_scribing-spell-scrolls). Both are read from
    the official PDF by scripts/extract_srd521_pdf.py because Open5e's API doesn't serve them."""
    coins = rules().coin_values_cp

    def level_of(cell: str) -> int:
        return 0 if cell.strip() == "Cantrip" else int(cell)

    costs: dict[int, tuple[int, int]] = {}
    for r in _table_rows(_toolbox("srd-2024_equipment_scribing-spell-scrolls"))[1:]:
        days = _must(re.fullmatch(r"(\d+) days?", r[1].strip()), "scribing time")
        cost = _must(re.fullmatch(r"([\d,]+) (CP|SP|EP|GP|PP)", r[2].strip()), "scribing cost")
        costs[level_of(r[0])] = (int(days[1]), int(_num(cost[1])) * coins[cost[2].lower()])
    out: dict[int, ScrollLevel] = {}
    for r in _table_rows(_toolbox("srd-2024_magic-items_spell-scroll"))[1:]:
        lv = level_of(r[0])
        days, cost_cp = costs[lv]
        out[lv] = ScrollLevel(lv, r[1].strip(), int(r[2]), int(r[3].replace("+", "")), days, cost_cp)
    if sorted(out) != list(range(10)):
        raise ValueError("Could not parse the Spell Scroll tables from the SRD snapshot")
    return out


@cache
def spell_scroll_value_multiplier() -> int:
    """How many times its scribing cost a Spell Scroll is worth. SRD 5.2.1 › Magic Items › Magic Item Rarity, footnote
    of the "Magic Item Rarities and Values" table (page 205; srd521_toolbox.json key
    srd-2024_magic-items_magic-item-rarity): "The value of a Spell Scroll is double what it costs to scribe the
    scroll"."""
    text = _toolbox("srd-2024_magic-items_magic-item-rarity")
    word = _must(re.search(r"The value of a Spell Scroll is (\w+) what it costs to scribe", text), "scroll value")[1]
    return {"double": 2, "triple": 3}[word]


def spell_scroll_rules_text() -> str:
    """The Spell Scroll entry's text, without its table (SRD 5.2.1 › Magic Items A-Z › Spell Scroll, page 244)."""
    return _toolbox("srd-2024_magic-items_spell-scroll").split("\n\nTable:")[0]


def scribing_rules_text() -> str:
    """SRD 5.2.1 › Equipment › Scribing Spell Scrolls (page 103), without its table."""
    return _toolbox("srd-2024_equipment_scribing-spell-scrolls").split("\n\nTable:")[0]


@cache
def quick_rules() -> list[dict[str, str]]:
    """Library reference, limited to general play from the bundled SRD 5.2.1."""
    glossary = {row["name"]: row for row in raw("quick_rules")}
    rows = []

    def add(name, group, body, source, keywords=""):
        rows.append(dict(name=name, group=group, body=body.strip(), source=source, keywords=keywords))

    def section(key, heading):
        return rule_text("srd-2024_combat_" + key).split("## " + heading + "\n")[1].split("\n## ")[0].strip()

    # Playing the Game: The Order of Combat, Actions, Movement and Position.
    order = "the-order-of-combat"
    turn = section(order, "Your Turn").split("\n\n")[0]
    for title in ("Bonus Actions", "Reactions"):
        paragraph = glossary[title]["desc"].split("\n\n")[1]
        turn += f"\n\n**{title}.** {paragraph}"
    add("Turn resources", "Combat", turn, "Your Turn and Actions (p. 10)", "action economy movement")
    for title in ("Initiative", "Your Turn"):
        add(title, "Combat", section(order, title), "The Order of Combat")
    add("Opportunity Attacks", "Combat", section("melee-attacks", "Opportunity Attacks"), "Melee Attacks")
    for title in ("Difficult Terrain", "Breaking Up Your Move", "Dropping Prone"):
        add(title, "Movement", section("movement-and-position", title), "Movement and Position")
    for title, entry in glossary.items():
        group = {"Speed": "Movement", "Heroic Inspiration": "Checks"}.get(title, "Actions")
        source = "Playing the Game" if entry["pages"] == [10] else "Rules Glossary"
        page = "-".join(map(str, entry["pages"]))
        add(
            "Movement speed" if title == "Speed" else title,
            group,
            entry["desc"],
            f"{source} (p. {page})",
            {"Dash": "Running run sprint dash action", "Help": "Help action assist"}.get(title, ""),
        )
    for name, summary in action_rules().actions:
        if name not in glossary:
            add(name, "Actions", summary, "Actions table (pp. 9-10)", name + " action")
    for entry in raw("rules"):
        key = entry["key"]
        if key.startswith("srd-2024_d20-tests_"):
            add(entry["name"], "Checks", entry["desc"], "D20 Tests")
        elif key in {
            "srd-2024_damage-and-healing_" + slug
            for slug in ("resting", "healing", "critical-hits", "temporary-hit-points", "resistance-and-vulnerability")
        }:
            add(entry["name"], "Recovery & damage", entry["desc"], "Damage and Healing")
    return rows
