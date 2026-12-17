"""Invented stat blocks for tests of creature packs (PackFile.statblocks). Every number and line of text here is
made up for the tests; none of it is copied from the SRD or any book. Proficiency bonus and XP follow the app's CR
tables, as a real stat block's do."""

from __future__ import annotations

from typing import Any

from app.domain import rules
from app.srd import catalog

ABILITIES = ("strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma")


def _attack(name: str, bonus: int, reach: int | None = 5, rng: int | None = None, long: int | None = None) -> dict:
    return {
        "name": f"{name} attack",
        "attack_type": "WEAPON",
        "to_hit_mod": bonus,
        "reach": reach if rng is None else None,
        "range": rng,
        "long_range": long,
        "target_creature_only": False,
        "damage_die_count": 1,
        "damage_die_type": "D6",
        "damage_bonus": 1,
        "damage_type": {"name": "Slashing", "key": "slashing"},
    }


def sb(
    key: str,
    name: str,
    ctype: str,
    size: str,
    cr: float,
    ac: int,
    hp: int,
    scores: tuple[int, int, int, int, int, int],
    *,
    saves: tuple[str, ...] = (),
    skills: dict[str, int] | None = None,
    init: int | None = None,
    speed: int = 30,
    caster: str | None = None,
    reach: int = 5,
    ranged: tuple[int, int] | None = None,
    alignment: str = "neutral",
    darkvision: int | None = None,
    moves: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    ab = dict(zip(ABILITIES, scores, strict=True))
    mods = rules.modifiers(ab)
    pb = catalog.rules().pb_by_cr[catalog.cr_value(cr)]
    save_bonus = {a: mods[a] + (pb if a in saves else 0) for a in ABILITIES}
    skill_bonus = dict(skills or {})
    actions = [
        {
            "name": "Strike",
            "desc": f"Melee Attack Roll: +{mods['strength'] + pb}, reach {reach} ft. Invented test attack.",
            "action_type": "ACTION",
            "order_in_statblock": 0,
            "attacks": [_attack("Strike", mods["strength"] + pb, reach)],
        }
    ]
    if ranged:
        actions.append(
            {
                "name": "Throw",
                "desc": f"Ranged Attack Roll: +{mods['dexterity'] + pb}, range {ranged[0]}/{ranged[1]} ft. Invented.",
                "action_type": "ACTION",
                "order_in_statblock": 1,
                "attacks": [_attack("Throw", mods["dexterity"] + pb, rng=ranged[0], long=ranged[1])],
            }
        )
    if moves is not None:
        actions = [{"attacks": [], **a, "order_in_statblock": i} for i, a in enumerate(moves)]
    traits = []
    if caster:
        dc = 8 + mods[caster] + pb
        actions.append(
            {
                "name": "Spellcasting",
                "desc": f"The {name.lower()} casts a spell, using {caster.capitalize()} as the spellcasting ability "
                f"(spell save DC {dc}). Invented test text.",
                "action_type": "ACTION",
                "order_in_statblock": len(actions),
                "attacks": [],
            }
        )
    return {
        "key": key,
        "name": name,
        "document": "srd-2024",
        "type": {"name": ctype, "key": ctype.lower()},
        "size": {"name": size, "key": size.lower()},
        "challenge_rating": cr,
        "speed": {"walk": speed, "unit": "feet"},
        "alignment": alignment,
        "languages": {"as_string": "Common", "data": []},
        "armor_class": ac,
        "armor_detail": "",
        "hit_points": hp,
        "hit_dice": "",
        "experience_points": catalog.xp_by_cr()[catalog.cr_value(cr)],
        "ability_scores": ab,
        "modifiers": mods,
        "initiative_bonus": mods["dexterity"] if init is None else init,
        "saving_throws": save_bonus,
        "saving_throws_all": save_bonus,
        "skill_bonuses": skill_bonus,
        "passive_perception": 10 + skill_bonus.get("perception", mods["wisdom"]),
        "resistances_and_immunities": {
            "damage_immunities_display": "",
            "damage_immunities": [],
            "damage_resistances_display": "",
            "damage_resistances": [],
            "damage_vulnerabilities_display": "",
            "damage_vulnerabilities": [],
            "condition_immunities_display": "",
            "condition_immunities": [],
        },
        "darkvision_range": darkvision,
        "blindsight_range": None,
        "tremorsense_range": None,
        "truesight_range": None,
        "traits": traits,
        "actions": actions,
    }
