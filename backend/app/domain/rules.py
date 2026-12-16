"""Derived-stat rules. Every number comes from app.srd.catalog.rules(), parsed from SRD text (SRD 5.2.1, plus
the two SRD 5.1 rules named in catalog.py).

Derived stats (modifiers, proficiency bonus, passive scores, spell save DC, skill and save bonuses,
spell slots) are always computed from stored inputs here and never stored or typed in.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from fractions import Fraction

from app.srd import catalog
from app.srd.catalog import ABILITIES


def ability_modifier(score: int) -> int:
    # SRD 5.2.1 › The Six Abilities › Ability Modifiers table (rules srd-2024_the-six-abilities_ability-modifiers),
    # scores 1-30.
    table = catalog.rules().modifier_table
    return table[max(min(table), min(max(table), score))]


def modifiers(scores: Mapping[str, int]) -> dict[str, int]:
    return {a: ability_modifier(int(scores[a])) for a in ABILITIES}


def proficiency_bonus_for_level(level: int) -> int:
    # SRD 5.2.1 › Classes › class tables, "Proficiency Bonus" column (classes srd-2024_*, PROFICIENCY_BONUS).
    table = catalog.rules().pb_by_level
    return table[max(1, min(20, level))]


def proficiency_bonus_for_cr(cr: Fraction | float | str | None) -> int:
    # SRD 5.2.1 › Monsters: proficiency bonus by CR as read back from the SRD stat blocks (catalog._pb_by_cr).
    table = catalog.rules().pb_by_cr
    value = catalog.cr_value(cr)
    if value in table:
        return table[value]
    # A CR with no SRD stat block (e.g. 18, 25-29): use the nearest CR below it that has one.
    lower = [k for k in table if k <= value]
    return table[max(lower)] if lower else table[min(table)]


def passive_score(check_bonus: int) -> int:
    # SRD 5.2.1 › Character Creation › Step 5 (rules srd-2024_create-your-character_character-creation-details):
    # "Passive Perception = 10 + Wisdom (Perception) check modifier". The SRD defines only Passive Perception; the
    # app applies the same formula to Insight and Investigation (DECISIONS.md).
    return catalog.rules().passive_base + check_bonus


def spell_save_dc(proficiency_bonus: int, ability_mod: int) -> int:
    # SRD 5.2.1 › Character Creation › Step 5: "Spell save DC = 8 + spellcasting ability modifier + Proficiency Bonus".
    return catalog.rules().spell_dc_base + proficiency_bonus + ability_mod


def spell_attack_bonus(proficiency_bonus: int, ability_mod: int) -> int:
    # SRD 5.2.1 › Character Creation › Step 5: "Spell attack bonus = spellcasting ability modifier + Proficiency Bonus".
    return proficiency_bonus + ability_mod


def concentration_dc(damage: int) -> int:
    # SRD 5.1 › Spellcasting › Duration › Concentration (srd51_supplement: srd_spellcasting_duration):
    # "The DC equals 10 or half the damage you take, whichever number is higher." The SRD 5.2.1 Rules Glossary entry
    # is not in the snapshot (KNOWN_LIMITATIONS.md). Halving rounds down: SRD 5.2.1 › Ability Modifiers › "Round
    # Down" ("Whenever you divide or multiply a number in the game, round down").
    return max(catalog.rules().concentration_dc_floor, damage // 2)


def skill_bonus(
    skill_key: str, mods: Mapping[str, int], pb: int, proficient: Iterable[str], expertise: Iterable[str]
) -> int:
    skill = next(s for s in catalog.rules().skills if s.key == skill_key)
    bonus = mods[skill.ability]
    if skill_key in set(expertise):
        # SRD 5.2.1 › Proficiency › The Bonus Doesn't Stack: Expertise "doubles the Proficiency Bonus".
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
    # SRD 5.2.1 › Proficiency › Saving Throw Proficiencies: add the Proficiency Bonus to saves you're proficient in.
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
    # SRD 5.2.1 › Classes › <class> Features table, spell slot columns (SPELL_SLOTS features).
    info = catalog.classes().get(class_key)
    if not info:
        return [0] * 9
    return list(info.slots[max(1, min(20, level))])


def pact_slots(class_key: str, level: int) -> int:
    # SRD 5.2.1 › Warlock › Warlock Features table, "Spell Slots" column (Pact Magic).
    info = catalog.classes().get(class_key)
    return info.pact_slots.get(max(1, min(20, level)), 0) if info else 0


def pact_slot_level(class_key: str, level: int) -> int | None:
    # SRD 5.2.1 › Warlock › Warlock Features table, "Slot Level" column (Pact Magic).
    info = catalog.classes().get(class_key)
    return info.pact_slot_level.get(max(1, min(20, level))) if info else None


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
        # Initiative is a Dexterity check: creature stat blocks in the SRD 5.2.1 snapshot list `initiative_bonus`
        # equal to the Dexterity modifier for creatures without other bonuses (checked in tests).
        initiative_bonus=mods["dexterity"],
        spellcasting_ability=ability,
        spell_save_dc=spell_save_dc(pb, mods[ability]) if ability else None,
        spell_attack_bonus=spell_attack_bonus(pb, mods[ability]) if ability else None,
    )


def attack_numbers(ability_mod: int, pb: int, proficient: bool, magic_bonus: int = 0) -> tuple[int, int]:
    """(attack bonus, damage bonus) for a weapon attack.

    SRD 5.2.1 › D20 Tests › Attack Rolls (rules srd-2024_d20-tests_attack-rolls): ability modifier per the Attack
    Roll Abilities table, plus the Proficiency Bonus when proficient.
    SRD 5.2.1 › Damage Rolls (rules srd-2024_damage-and-healing_damage-rolls): "When attacking with a weapon, you add
    your ability modifier—the same modifier used for the attack roll—to the damage roll." A magic weapon's bonus
    applies to both, per the item's own text.
    """
    return ability_mod + (pb if proficient else 0) + magic_bonus, ability_mod + magic_bonus


def unarmed_strike(str_mod: int, pb: int) -> dict[str, int]:
    """Unarmed Strike numbers (SRD 5.2.1 › Rules Glossary › Unarmed Strike, catalog.action_rules()): the attack bonus
    is the Strength modifier plus the Proficiency Bonus; Damage deals 1 plus the Strength modifier; the Grapple and
    Shove save DC is 8 plus the Strength modifier and Proficiency Bonus."""
    r = catalog.action_rules()
    return {"to_hit": str_mod + pb, "damage": r.unarmed_damage_base + str_mod, "dc": r.unarmed_dc_base + str_mod + pb}
