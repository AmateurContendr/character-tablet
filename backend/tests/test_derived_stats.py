"""Derived stats are computed from inputs and checked against SRD 5.1 stat blocks and SRD examples."""

import re

import pytest

from app.domain import rules
from app.services import npcgen
from app.srd import catalog


@pytest.mark.parametrize(
    ("score", "mod"), [(1, -5), (3, -4), (8, -1), (9, -1), (10, 0), (11, 0), (15, 2), (20, 5), (30, 10)]
)
def test_ability_modifier(score, mod):
    assert rules.ability_modifier(score) == mod


def test_ability_modifier_matches_every_srd_creature():
    for c in catalog.raw("creatures"):
        assert rules.modifiers(c["ability_scores"]) == c["modifiers"], c["key"]


def test_proficiency_bonus_by_level_and_cr():
    assert [rules.proficiency_bonus_for_level(lv) for lv in (1, 4, 5, 8, 9, 13, 17, 20)] == [2, 2, 3, 3, 4, 5, 6, 6]
    assert rules.proficiency_bonus_for_cr("1/8") == 2
    assert rules.proficiency_bonus_for_cr(0.25) == 2
    assert rules.proficiency_bonus_for_cr(6) == 3
    assert rules.proficiency_bonus_for_cr(30) == 9


def test_passive_check_example_from_srd():
    # SRD 5.1 › Passive Checks: "a 1st-level character has a Wisdom of 15 and proficiency in Perception ... has a
    # passive Wisdom (Perception) score of 14."
    d = rules.derive(
        {**dict.fromkeys(catalog.ABILITIES, 10), "wisdom": 15},
        rules.proficiency_bonus_for_level(1),
        [],
        ["perception"],
        [],
        None,
    )
    assert d.passive_perception == 14
    assert rules.passive_score(4, advantage=True) == 19
    assert rules.passive_score(4, disadvantage=True) == 9


def test_spell_save_dc_matches_every_srd_spellcaster_statblock():
    checked = 0
    for c in catalog.raw("creatures"):
        for t in c.get("traits") or []:
            m = re.search(r"spellcasting ability is (\w+) \(spell save DC (\d+)", t["desc"])
            if m:
                pb = rules.proficiency_bonus_for_cr(c["challenge_rating"])
                mod = rules.ability_modifier(c["ability_scores"][m.group(1).lower()])
                assert rules.spell_save_dc(pb, mod) == int(m.group(2)), c["key"]
                checked += 1
    assert checked >= 20


def test_npc_role_statblocks_recompute_exactly():
    """Every stat block the NPC generator uses is rebuilt from scores + inferred proficiencies with no drift."""
    roles = npcgen.load_tables().roles
    for key in {k for r in roles.values() for k in r["statblocks"]}:
        sb = catalog.creatures()[key]
        f = npcgen.statblock_fields(key)
        d = rules.derive(
            sb["ability_scores"],
            rules.proficiency_bonus_for_cr(sb["challenge_rating"]),
            f["save_proficiencies"],
            f["skill_proficiencies"],
            f["skill_expertise"],
            f["spellcasting_ability"],
        )
        assert d.passive_perception == sb["passive_perception"], key
        for skill, bonus in (sb.get("skill_bonuses") or {}).items():
            assert d.skills[skill] == bonus, (key, skill)
        for ability, bonus in (sb.get("saving_throws") or {}).items():
            assert d.saves[ability] == bonus, (key, ability)


def test_passive_perception_matches_nearly_all_srd_creatures():
    # A handful of SRD stat blocks list a passive Perception that doesn't follow from their own scores/skills;
    # the app always recomputes (see KNOWN_LIMITATIONS.md).
    creatures = catalog.raw("creatures")
    ok = 0
    for c in creatures:
        f = npcgen.statblock_fields(c["key"])
        d = rules.derive(
            c["ability_scores"],
            rules.proficiency_bonus_for_cr(c["challenge_rating"]),
            [],
            f["skill_proficiencies"],
            f["skill_expertise"],
            None,
        )
        ok += d.passive_perception == c["passive_perception"]
    assert ok / len(creatures) > 0.97


def test_player_derived_stats():
    # Level 3 wizard, INT 16: DC = 8 + 2 + 3 (SRD 5.1 › Wizard › Spellcasting).
    scores = {"strength": 8, "dexterity": 14, "constitution": 13, "intelligence": 16, "wisdom": 12, "charisma": 10}
    wiz = catalog.classes()["srd_wizard"]
    d = rules.derive(
        scores, rules.proficiency_bonus_for_level(3), wiz.saving_throws, ["arcana"], [], wiz.spellcasting_ability
    )
    assert d.spell_save_dc == 13
    assert d.spell_attack_bonus == 5
    assert d.saves["intelligence"] == 5 and d.saves["strength"] == -1
    assert d.skills["arcana"] == 5 and d.skills["history"] == 3
    assert d.passive_perception == 11
    assert d.initiative_bonus == 2


def test_expertise_doubles_proficiency():
    scores = {**dict.fromkeys(catalog.ABILITIES, 10), "dexterity": 17}
    d = rules.derive(scores, 2, [], [], ["stealth"], None)
    assert d.skills["stealth"] == 3 + 4


def test_spell_slots_from_class_tables():
    assert rules.spell_slots_for_class("srd_wizard", 1)[:2] == [2, 0]
    assert rules.spell_slots_for_class("srd_wizard", 3)[:3] == [4, 2, 0]
    assert rules.spell_slots_for_class("srd_wizard", 20) == [4, 3, 3, 3, 3, 2, 2, 1, 1]
    assert rules.spell_slots_for_class("srd_paladin", 1) == [0] * 9
    assert rules.spell_slots_for_class("srd_fighter", 10) == [0] * 9
    assert rules.pact_slots("srd_warlock", 1) == 1


def test_attack_numbers():
    assert rules.attack_numbers(3, 2, True) == (5, 3)
    assert rules.attack_numbers(3, 2, False, magic_bonus=1) == (4, 4)


def test_concentration_dc():
    assert rules.concentration_dc(4) == 10
    assert rules.concentration_dc(21) == 10
    assert rules.concentration_dc(22) == 11
    assert rules.concentration_dc(35) == 17


def test_full_caster_slots_match_class_columns_except_known_gap():
    """The class columns agree with the SRD multiclass table everywhere except the Open5e gap (2nd-level slots at
    class level 3, listed as a duplicate level 4 row)."""
    table, full = catalog.multiclass_slot_table()
    assert full == {"srd_bard", "srd_cleric", "srd_druid", "srd_sorcerer", "srd_wizard"}
    for cls in catalog.raw("classes"):
        if cls["key"] not in full:
            continue
        for f in cls["features"]:
            if f["feature_type"] != "SPELL_SLOTS":
                continue
            spell_level = int(f["name"][0])
            for row in f["data_for_class_table"]:
                if spell_level == 2 and row["level"] == 4 and row["column_value"] == "2":
                    continue  # the misplaced level-3 row
                assert table[row["level"]][spell_level - 1] == int(row["column_value"]), (f["key"], row)
