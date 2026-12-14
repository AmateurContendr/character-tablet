"""Derived-stat rules. Every number comes from app.srd.catalog.rules(), parsed from SRD 5.1 text.

Derived stats (modifiers, proficiency bonus, passive scores, spell save DC, skill and save bonuses,
spell slots) are always computed from stored inputs here and never stored or typed in.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from fractions import Fraction

from app.srd import catalog
from app.srd.catalog import ABILITIES


def ability_modifier(score: int) -> int:
    # SRD 5.1 › Using Ability Scores › Ability Scores and Modifiers (rules srd_abilities_ability-scores-and-modifiers):
    # "subtract 10 from the ability score and then divide the total by 2 (round down)". Python's // floors.
    r = catalog.rules()
    return (score - r.modifier_base) // r.modifier_divisor


def modifiers(scores: Mapping[str, int]) -> dict[str, int]:
    return {a: ability_modifier(int(scores[a])) for a in ABILITIES}


def proficiency_bonus_for_level(level: int) -> int:
    # SRD 5.1 › Classes › class tables, "Proficiency Bonus" column (classes srd_*, PROFICIENCY_BONUS).
    table = catalog.rules().pb_by_level
    return table[max(1, min(20, level))]


def proficiency_bonus_for_cr(cr: Fraction | float | str | None) -> int:
    # SRD 5.1 › Monsters › "Proficiency Bonus by Challenge Rating" table (rules srd_monsters_prof-bonus-by-cr).
    table = catalog.rules().pb_by_cr
    value = catalog.cr_value(cr)
    if value in table:
        return table[value]
    # CRs between listed rows (should not happen for SRD values): use the highest row not above it.
    lower = [k for k in table if k <= value]
    return table[max(lower)] if lower else table[min(table)]


def passive_score(check_bonus: int, advantage: bool = False, disadvantage: bool = False) -> int:
    # SRD 5.1 › Using Ability Scores › Passive Checks (rules srd_abilities_passive-checks):
    # "10 + all modifiers that normally apply to the check". Advantage/disadvantage adjustments are in the
    # same entry; parsed in catalog as text and applied here.
    total = catalog.rules().passive_base + check_bonus
    adj = passive_adjustment()
    if advantage and not disadvantage:
        total += adj
    elif disadvantage and not advantage:
        total -= adj
    return total


def passive_adjustment() -> int:
    text = next(r["desc"] for r in catalog.raw("rules") if r["key"] == "srd_abilities_passive-checks")
    m = re.search(r"add (\d+)", text)
    if not m:
        raise ValueError("Passive check advantage adjustment not found in SRD text")
    return int(m.group(1))


def spell_save_dc(proficiency_bonus: int, ability_mod: int) -> int:
    # SRD 5.1 › Classes › <class> › Spellcasting: "Spell save DC = 8 + your proficiency bonus + your <X> modifier".
    return catalog.rules().spell_dc_base + proficiency_bonus + ability_mod


def spell_attack_bonus(proficiency_bonus: int, ability_mod: int) -> int:
    # SRD 5.1 › Classes › <class> › Spellcasting: "Spell attack modifier = your proficiency bonus + your <X> modifier".
    return proficiency_bonus + ability_mod


def concentration_dc(damage: int) -> int:
    # SRD 5.1 › Spellcasting › Duration › Concentration (rules srd_spellcasting_duration):
    # "The DC equals 10 or half the damage you take, whichever number is higher."
    # "Half" uses the SRD's general rounding: round down (srd_abilities_ability-scores-and-modifiers is the only
    # explicit statement in the snapshot; see DECISIONS.md).
    return max(catalog.rules().concentration_dc_floor, damage // 2)


def skill_bonus(
    skill_key: str, mods: Mapping[str, int], pb: int, proficient: Iterable[str], expertise: Iterable[str]
) -> int:
    skill = next(s for s in catalog.rules().skills if s.key == skill_key)
    bonus = mods[skill.ability]
    if skill_key in set(expertise):
        # SRD 5.1 › Using Ability Scores › Proficiency Bonus: Expertise "doubles the proficiency bonus".
        bonus += pb * catalog.rules().expertise_multiplier
    elif skill_key in set(proficient):
        bonus += pb
    return bonus


def skill_bonuses(
    mods: Mapping[str, int], pb: int, proficient: Iterable[str], expertise: Iterable[str]
) -> dict[str, int]:
    prof, exp = list(proficient), list(expertise)
    return {s.key: skill_bonus(s.key, mods, pb, prof, exp) for s in catalog.rules().skills}


def save_bonuses(mods: Mapping[str, int], pb: int, proficient: Iterable[str]) -> dict[str, int]:
    # SRD 5.1 › Using Ability Scores › Saving Throws: ability modifier, plus proficiency bonus if proficient.
    prof = set(proficient)
    return {a: mods[a] + (pb if a in prof else 0) for a in ABILITIES}


def infer_proficiency(bonus: int, mod: int, pb: int) -> str:
    """Read a statblock bonus back into none / proficient / expertise so it can be recomputed later."""
    if bonus >= mod + 2 * pb:
        return "expertise"
    if bonus >= mod + pb:
        return "proficient"
    return "none"


def spell_slots_for_class(class_key: str, level: int) -> list[int]:
    # SRD 5.1 › Classes › <class> class table, "Spell Slots per Spell Level" columns (SPELL_SLOTS features).
    info = catalog.classes().get(class_key)
    if not info:
        return [0] * 9
    return list(info.slots[max(1, min(20, level))])


def pact_slots(class_key: str, level: int) -> int:
    # SRD 5.1 › Warlock › class table "Spell Slots" column. Slot level column is missing from the snapshot.
    info = catalog.classes().get(class_key)
    return info.pact_slots.get(max(1, min(20, level)), 0) if info else 0


@dataclass(frozen=True)
class DerivedStats:
    modifiers: dict[str, int]
    proficiency_bonus: int
    saves: dict[str, int]
    skills: dict[str, int]
    passive_perception: int
    passive_insight: int
    passive_investigation: int
    initiative_bonus: int
    spellcasting_ability: str | None
    spell_save_dc: int | None
    spell_attack_bonus: int | None

    def as_dict(self) -> dict:
        return self.__dict__.copy()


def derive(
    scores: Mapping[str, int],
    pb: int,
    save_proficiencies: Iterable[str],
    skill_proficiencies: Iterable[str],
    skill_expertise: Iterable[str],
    spellcasting_ability: str | None,
) -> DerivedStats:
    mods = modifiers(scores)
    skills = skill_bonuses(mods, pb, skill_proficiencies, skill_expertise)
    ability = spellcasting_ability if spellcasting_ability in ABILITIES else None
    return DerivedStats(
        modifiers=mods,
        proficiency_bonus=pb,
        saves=save_bonuses(mods, pb, save_proficiencies),
        skills=skills,
        passive_perception=passive_score(skills["perception"]),
        passive_insight=passive_score(skills["insight"]),
        passive_investigation=passive_score(skills["investigation"]),
        # SRD 5.1 › Combat › Initiative (rules srd_combat-sequence_initiative): "makes a Dexterity check".
        initiative_bonus=mods["dexterity"],
        spellcasting_ability=ability,
        spell_save_dc=spell_save_dc(pb, mods[ability]) if ability else None,
        spell_attack_bonus=spell_attack_bonus(pb, mods[ability]) if ability else None,
    )


def attack_numbers(ability_mod: int, pb: int, proficient: bool, magic_bonus: int = 0) -> tuple[int, int]:
    """(attack bonus, damage bonus) for a weapon attack.

    SRD 5.1 › Attack Rolls › Modifiers to the Roll (srd_attacking_attack-modifiers): "an ability modifier and the
    character's proficiency bonus", the latter only with "a weapon with which you have proficiency".
    SRD 5.1 › Damage Rolls (srd_damage-and-healing_hit-points): "you add your ability modifier---the same modifier
    used for the attack roll---to the damage". A magic weapon's bonus applies to both, per the item's own text.
    """
    return ability_mod + (pb if proficient else 0) + magic_bonus, ability_mod + magic_bonus
