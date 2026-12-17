"""Derived stats are computed from inputs and checked against SRD 5.2.1 stat blocks and SRD examples."""

import re

import pytest
from creature_fixtures import real_statblocks

from app.domain import rules
from app.services import npcgen
from app.srd import catalog

# The checks against every SRD 5.2.1 stat block need the stat blocks, which the repository doesn't hold: run them
# with CREATURE_PACK=<a pack made by scripts/creature_pack.py> uv run pytest tests/test_derived_stats.py
SRD = real_statblocks()
needs_srd = pytest.mark.skipif(SRD is None, reason="set CREATURE_PACK to a creature pack to check every stat block")


@pytest.mark.parametrize(
    ("score", "mod"), [(1, -5), (3, -4), (8, -1), (9, -1), (10, 0), (11, 0), (15, 2), (20, 5), (30, 10)]
)
def test_ability_modifier(score, mod):
    assert rules.ability_modifier(score) == mod


@needs_srd
def test_ability_modifier_matches_every_srd_creature():
    for c in SRD:
        assert rules.modifiers(c["ability_scores"]) == c["modifiers"], c["key"]


def test_proficiency_bonus_by_level_and_cr():
    assert [rules.proficiency_bonus_for_level(lv) for lv in (1, 4, 5, 8, 9, 13, 17, 20)] == [2, 2, 3, 3, 4, 5, 6, 6]
    assert rules.proficiency_bonus_for_cr("1/8") == 2
    assert rules.proficiency_bonus_for_cr(0.25) == 2
    assert rules.proficiency_bonus_for_cr(6) == 3
    assert rules.proficiency_bonus_for_cr(30) == 9


def test_passive_check_example_from_srd():
    # SRD 5.2.1 › Character Creation › Step 5: "if your character has a Wisdom of 15 and proficiency in the
    # Perception skill, you have a Passive Perception of 14".
    d = rules.derive(
        {**dict.fromkeys(catalog.ABILITIES, 10), "wisdom": 15},
        rules.proficiency_bonus_for_level(1),
        [],
        ["perception"],
        [],
        None,
    )
    assert d.passive_perception == 14


# One SRD 5.2.1 stat block lists a spell save DC that doesn't follow from its own Charisma and CR (recorded in
# KNOWN_LIMITATIONS.md); the app always computes the DC.
SPELL_DC_DATA_ERRATA = {"srd-2024_adult-bronze-dragon"}


@needs_srd
def test_spell_save_dc_matches_every_srd_spellcaster_statblock():
    checked = 0
    for c in SRD:
        for t in (c.get("actions") or []) + (c.get("traits") or []):
            m = re.search(r"using (\w+) as the spellcasting ability \(spell save DC (\d+)", t["desc"] or "")
            if m:
                if c["key"] in SPELL_DC_DATA_ERRATA:
                    continue
                pb = rules.proficiency_bonus_for_cr(c["challenge_rating"])
                mod = rules.ability_modifier(c["ability_scores"][m.group(1).lower()])
                assert rules.spell_save_dc(pb, mod) == int(m.group(2)), c["key"]
                checked += 1
    assert checked >= 20


def test_pb_by_cr_read_back_from_statblocks():
    pb = catalog.rules().pb_by_cr
    assert len(pb) >= 25
    values = [pb[k] for k in sorted(pb)]
    assert values == sorted(values)  # never decreases as CR rises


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


@needs_srd
def test_passive_perception_matches_nearly_all_srd_creatures(monkeypatch):
    # A handful of SRD stat blocks list a passive Perception that doesn't follow from their own scores/skills;
    # the app always recomputes (see KNOWN_LIMITATIONS.md).
    creatures = SRD
    monkeypatch.setattr(catalog, "creatures", lambda: {c["key"]: c for c in SRD})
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
    # Level 3 wizard, INT 16: DC = 8 + 3 + 2 (SRD 5.2.1 › Character Creation › Step 5 › Spellcasting).
    scores = {"strength": 8, "dexterity": 14, "constitution": 13, "intelligence": 16, "wisdom": 12, "charisma": 10}
    wiz = catalog.classes()["srd-2024_wizard"]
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
    assert rules.spell_slots_for_class("srd-2024_wizard", 1)[:2] == [2, 0]
    assert rules.spell_slots_for_class("srd-2024_wizard", 3)[:3] == [4, 2, 0]
    assert rules.spell_slots_for_class("srd-2024_wizard", 20) == [4, 3, 3, 3, 3, 2, 2, 1, 1]
    assert rules.spell_slots_for_class("srd-2024_paladin", 1)[:2] == [2, 0]
    assert rules.spell_slots_for_class("srd-2024_fighter", 10) == [0] * 9
    assert rules.pact_slots("srd-2024_warlock", 1) == 1
    assert rules.pact_slots("srd-2024_warlock", 11) == 3 and rules.pact_slot_level("srd-2024_warlock", 11) == 5


def test_attack_numbers():
    assert rules.attack_numbers(3, 2, True) == (5, 3)
    assert rules.attack_numbers(3, 2, False, magic_bonus=1) == (4, 4)


def test_concentration_dc():
    assert rules.concentration_dc(4) == 10
    assert rules.concentration_dc(21) == 10
    assert rules.concentration_dc(22) == 11
    assert rules.concentration_dc(35) == 17


def test_full_caster_slots_match_multiclass_table():
    """Each full caster's own slot columns agree with the SRD Multiclass Spellcaster table, level for level."""
    table, full = catalog.multiclass_slot_table()
    assert full == {"srd-2024_bard", "srd-2024_cleric", "srd-2024_druid", "srd-2024_sorcerer", "srd-2024_wizard"}
    for cls in catalog.raw("classes"):
        if cls["key"] not in full:
            continue
        for f in cls["features"]:
            if f["feature_type"] != "SPELL_SLOTS":
                continue
            spell_level = int(f["name"][0])
            for row in f["data_for_class_table"]:
                assert table[row["level"]][spell_level - 1] == int(row["column_value"]), (f["key"], row)
        for level in range(1, 21):
            assert catalog.classes()[cls["key"]].slots[level] == table[level], (cls["key"], level)
