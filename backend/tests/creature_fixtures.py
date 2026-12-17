"""A creature pack for the tests: the app has no built-in stat blocks (creatures come from content packs), so the
tests install this one. Every number and every line of text here is INVENTED for the tests; none of it is copied
from the SRD or any book. Only the keys match the SRD 5.2.1 creature keys older installs had built in, so the tests
also cover what happens when the owner's creature pack (scripts/creature_pack.py) is installed. Challenge ratings
and XP follow the app's own CR tables (srd521_cr_tables.json), as a real stat block's do."""

from __future__ import annotations

from typing import Any

from app.domain import rules
from app.srd import catalog

PACK_NAME = "Test creatures"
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
    table = catalog._cr_tables()[catalog.cr_value(cr)]
    pb = int(table["proficiency_bonus"])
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
        "experience_points": int(table["experience_points"]),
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


H = "Humanoid"


def _act(name: str, kind: str = "ACTION", desc: str = "Invented test action.", **extra: Any) -> dict[str, Any]:
    return {"name": name, "desc": desc, "action_type": kind, **extra}


ABOLETH_ACTIONS = [
    _act("Multiattack", desc="The aboleth makes two Tentacle attacks."),
    _act("Mind Pulse"),
    _act("Slime Spray", usage_limits={"type": "RECHARGE_ON_ROLL", "param": 5}),
    _act("Deep Gaze", "BONUS_ACTION"),
    _act("Recoil", "REACTION"),
    _act("Tentacle", desc="Melee Attack Roll: +9, reach 15 ft. Invented.", attacks=[_attack("Tentacle", 9, 15)]),
    _act("Lash", "LEGENDARY_ACTION", legendary_action_cost=1),
]
CAPTAIN_ACTIONS = [
    _act("Multiattack", desc="The captain makes two Scimitar attacks."),
    _act("Scimitar", desc="Melee Attack Roll: +5, reach 5 ft. Invented.", attacks=[_attack("Scimitar", 5)]),
]
DRAGON_ACTIONS = [
    _act("Multiattack", desc="The dragon makes three Rend attacks."),
    _act("Rend", desc="Melee Attack Roll: +14, reach 10 ft. Invented.", attacks=[_attack("Rend", 14, 10)]),
    _act("Fire Breath", usage_limits={"type": "RECHARGE_ON_ROLL", "param": 5}),
    _act("Wing Sweep", "LEGENDARY_ACTION", legendary_action_cost=1),
]


def statblocks() -> list[dict[str, Any]]:
    return [
        # People (the NPC generator's role tables name these keys).
        sb("srd-2024_commoner", "Commoner", H, "Medium", 0, 10, 4, (10, 10, 10, 10, 10, 10)),
        sb("srd-2024_noble", "Noble", H, "Medium", 0.125, 15, 9, (11, 12, 11, 12, 14, 16), skills={"persuasion": 5}),
        sb("srd-2024_guard", "Guard", H, "Medium", 0.125, 16, 11, (13, 12, 12, 10, 11, 10), skills={"perception": 2}),
        sb("srd-2024_cultist", "Cultist", H, "Medium", 0.125, 12, 9, (11, 12, 10, 10, 11, 10), saves=("wisdom",)),
        sb("srd-2024_bandit", "Bandit", H, "Medium", 0.125, 12, 11, (11, 12, 12, 10, 10, 10), ranged=(80, 320)),
        sb("srd-2024_scout", "Scout", H, "Medium", 0.5, 13, 16, (11, 14, 12, 11, 13, 11), skills={"perception": 5}),
        sb("srd-2024_tough", "Tough", H, "Medium", 0.5, 12, 32, (15, 12, 14, 10, 10, 11)),
        sb("srd-2024_warrior-infantry", "Warrior Infantry", H, "Medium", 0.125, 13, 9, (13, 11, 11, 8, 11, 8)),
        sb(
            "srd-2024_priest-acolyte",
            "Priest Acolyte",
            H,
            "Medium",
            0.25,
            13,
            11,
            (10, 10, 12, 10, 14, 11),
            caster="wisdom",
        ),
        sb("srd-2024_pirate", "Pirate", H, "Medium", 1, 14, 33, (10, 14, 12, 10, 10, 14)),
        sb("srd-2024_spy", "Spy", H, "Medium", 1, 12, 27, (10, 15, 10, 12, 14, 16), skills={"stealth": 6}),
        sb(
            "srd-2024_cultist-fanatic",
            "Cultist Fanatic",
            H,
            "Medium",
            2,
            13,
            44,
            (11, 14, 12, 10, 14, 13),
            caster="wisdom",
        ),
        sb("srd-2024_druid", "Druid", H, "Medium", 2, 13, 44, (10, 12, 13, 12, 15, 11), caster="wisdom"),
        sb(
            "srd-2024_bandit-captain",
            "Bandit Captain",
            H,
            "Medium",
            2,
            15,
            52,
            (15, 16, 14, 14, 11, 14),
            saves=("strength", "dexterity"),
            moves=CAPTAIN_ACTIONS,
        ),
        sb("srd-2024_berserker", "Berserker", H, "Medium", 2, 13, 67, (16, 12, 17, 9, 11, 9)),
        sb("srd-2024_priest", "Priest", H, "Medium", 2, 13, 38, (12, 10, 14, 11, 16, 13), caster="wisdom"),
        sb("srd-2024_tough-boss", "Tough Boss", H, "Medium", 4, 16, 82, (17, 14, 16, 11, 10, 11)),
        sb(
            "srd-2024_warrior-veteran",
            "Warrior Veteran",
            H,
            "Medium",
            3,
            17,
            65,
            (16, 13, 14, 10, 11, 10),
            saves=("strength",),
        ),
        sb("srd-2024_knight", "Knight", H, "Medium", 3, 18, 52, (16, 11, 14, 11, 11, 15), saves=("constitution",)),
        sb("srd-2024_guard-captain", "Guard Captain", H, "Medium", 4, 18, 75, (18, 14, 16, 12, 14, 13)),
        sb("srd-2024_pirate-captain", "Pirate Captain", H, "Medium", 6, 17, 84, (10, 18, 14, 10, 11, 17)),
        sb(
            "srd-2024_mage",
            "Mage",
            H,
            "Medium",
            6,
            15,
            81,
            (9, 14, 11, 17, 12, 11),
            saves=("intelligence", "wisdom"),
            caster="intelligence",
            skills={"arcana": 6, "perception": 4},
        ),
        sb("srd-2024_gladiator", "Gladiator", H, "Medium", 5, 16, 112, (18, 15, 16, 10, 12, 15)),
        sb(
            "srd-2024_assassin",
            "Assassin",
            H,
            "Medium",
            8,
            16,
            97,
            (11, 18, 14, 16, 11, 10),
            saves=("dexterity", "intelligence"),
            skills={"stealth": 10},
        ),
        sb(
            "srd-2024_archmage",
            "Archmage",
            H,
            "Medium",
            12,
            17,
            170,
            (10, 14, 14, 20, 15, 16),
            saves=("intelligence", "wisdom"),
            caster="intelligence",
        ),
        # Creatures some NPC generator races take their speed from.
        sb(
            "srd-2024_goblin-warrior",
            "Goblin Warrior",
            "Fey",
            "Small",
            0.25,
            15,
            10,
            (8, 15, 10, 10, 8, 8),
            skills={"stealth": 6},
            darkvision=60,
        ),
        sb("srd-2024_goblin-boss", "Goblin Boss", "Fey", "Small", 1, 17, 21, (10, 15, 10, 10, 8, 10)),
        sb("srd-2024_hobgoblin-warrior", "Hobgoblin Warrior", "Fey", "Medium", 0.5, 18, 11, (13, 12, 12, 10, 10, 9)),
        sb("srd-2024_gnoll-warrior", "Gnoll Warrior", "Fiend", "Medium", 0.5, 15, 27, (14, 12, 11, 6, 10, 7)),
        sb("srd-2024_kobold-warrior", "Kobold Warrior", "Dragon", "Small", 0.125, 14, 7, (7, 15, 9, 8, 7, 8)),
        sb("srd-2024_bugbear-warrior", "Bugbear Warrior", "Fey", "Medium", 1, 14, 33, (15, 14, 13, 8, 11, 9), reach=10),
        # Monsters.
        sb("srd-2024_stirge", "Stirge", "Monstrosity", "Tiny", 0.125, 13, 5, (4, 16, 11, 2, 8, 6), speed=10),
        sb(
            "srd-2024_wolf",
            "Wolf",
            "Beast",
            "Medium",
            0.25,
            12,
            11,
            (14, 15, 12, 3, 12, 6),
            speed=40,
            skills={"perception": 5},
        ),
        sb(
            "srd-2024_aboleth",
            "Aboleth",
            "Aberration",
            "Large",
            10,
            17,
            150,
            (21, 9, 15, 18, 15, 18),
            init=7,
            saves=("dexterity", "constitution", "intelligence", "wisdom"),
            speed=10,
            moves=ABOLETH_ACTIONS,
        ),
        sb(
            "srd-2024_adult-red-dragon",
            "Adult Red Dragon",
            "Dragon",
            "Huge",
            17,
            19,
            256,
            (27, 10, 25, 16, 13, 23),
            init=12,
            saves=("dexterity", "wisdom"),
            skills={"perception": 13, "stealth": 6},
            moves=DRAGON_ACTIONS,
            alignment="chaotic evil",
        ),
        sb(
            "srd-2024_zombie",
            "Zombie",
            "Undead",
            "Medium",
            0.25,
            8,
            15,
            (13, 6, 16, 3, 6, 5),
            speed=20,
            saves=("wisdom",),
            darkvision=60,
        ),
    ]


def pack() -> dict[str, Any]:
    return {"name": PACK_NAME, "description": "Invented creatures for the test suite.", "statblocks": statblocks()}


def real_statblocks() -> list[dict[str, Any]] | None:
    """The stat blocks of a real creature pack, for the tests that check the rules code against every SRD 5.2.1
    stat block: set CREATURE_PACK to a .tabletpack (or pack .json) made by scripts/creature_pack.py. None if unset
    (those tests are skipped: the repository holds no stat blocks)."""
    import json
    import os
    import zipfile
    from pathlib import Path

    path = os.environ.get("CREATURE_PACK")
    if not path:
        return None
    p = Path(path)
    raw = zipfile.ZipFile(p).read("pack.json") if p.suffix == ".tabletpack" else p.read_bytes()
    return json.loads(raw)["statblocks"]


if __name__ == "__main__":
    # The end-to-end tests' server uses this pack too: PYTHONPATH=. python tests/creature_fixtures.py <packs folder>
    import json
    import sys
    from pathlib import Path

    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    (out / "test-creatures.json").write_text(json.dumps(pack()), encoding="utf-8")
