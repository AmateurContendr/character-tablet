import pytest

from app.services import npcgen
from app.srd import catalog

T = npcgen.load_tables()


def test_tables_reference_real_srd_content():
    species, creatures, classes = catalog.species(), catalog.creatures(), catalog.classes()
    for key, race in T.races.items():
        assert race["srd_key"] in species or race["srd_key"] in creatures, key
        for g in T.common["genders"]:
            assert race["names"].get(g), (key, g)
        assert race["family"] and race["appearance"] and race["traits"] and race["quirks"]
    for key, role in T.roles.items():
        for sb in role["statblocks"]:
            assert creatures[sb]["type"]["name"] == "Humanoid", (key, sb)
        for c in role["classes"]:
            assert c in classes, (key, c)


def test_alignments_come_from_srd_statblocks():
    a = npcgen.alignments()
    assert len(a) == 9 and "lawful good" in a and "neutral" in a


def test_names_are_keyed_by_race():
    g = npcgen.NpcGenerator(seed=7)
    for race in T.races:
        for _ in range(20):
            npc = g.generate({"race": race})
            given = npc["name"].split(" ")[0]
            pool = [n.split(" ")[0] for n in T.races[race]["names"][npc["gender"]]]
            assert given in pool, (race, npc["name"])
            assert any(npc["name"].endswith(f) for f in T.races[race]["family"])


@pytest.mark.parametrize(
    "locks",
    [
        {"race": "orc"},
        {"gender": "nonbinary"},
        {"role": "priest"},
        {"class": "srd_wizard"},
        {"alignment": "lawful good"},
        {"disposition": "hostile"},
        {"cr": "2"},
        {
            "race": "dwarf",
            "role": "guard",
            "cr": "3",
            "alignment": "lawful neutral",
            "disposition": "friendly",
            "gender": "female",
            "class": "srd_fighter",
        },
    ],
)
def test_locks_are_respected(locks):
    g = npcgen.NpcGenerator(seed=3)
    for _ in range(40):
        npc = g.generate(locks)
        for k, v in locks.items():
            assert npc[k] == v, (k, npc)
        sb = catalog.creatures()[npc["statblock_key"]]
        assert npcgen.statblock_allows(sb["alignment"], npc["alignment"])
        assert npc["cr"] == npcgen.cr_label(npcgen.statblock_cr(npc["statblock_key"]))


def test_statblock_alignment_rules():
    assert npcgen.statblock_allows("any alignment", "chaotic evil")
    assert npcgen.statblock_allows("any non-good alignment", "lawful neutral")
    assert not npcgen.statblock_allows("any non-good alignment", "neutral good")
    assert npcgen.statblock_allows("any chaotic alignment", "chaotic good")
    assert not npcgen.statblock_allows("any chaotic alignment", "neutral")
    assert not npcgen.statblock_allows("any non-lawful alignment", "lawful evil")


def test_same_seed_same_npc():
    assert npcgen.NpcGenerator(seed=99).generate() == npcgen.NpcGenerator(seed=99).generate()


@pytest.mark.parametrize("field", npcgen.REROLLABLE)
def test_reroll_changes_only_that_field(field):
    g = npcgen.NpcGenerator(seed=11)
    npc = g.generate({"race": "human"} if field != "race" else {})
    dependents = {
        "race": {"name", "appearance"},
        "gender": {"name"},
        "role": {"statblock_key", "cr", "class"},
        "cr": {"statblock_key", "role", "class"},
    }.get(field, set())
    for _ in range(5):
        new = g.reroll(npc, field)
        changed = {k for k in npc if npc[k] != new[k]}
        assert changed <= {field} | dependents, (field, changed)


def test_reroll_respects_locks():
    g = npcgen.NpcGenerator(seed=5)
    npc = g.generate({"role": "guard"})
    with pytest.raises(npcgen.GeneratorError):
        g.reroll(npc, "role", {"role": "guard"})
    for _ in range(10):
        assert g.reroll(npc, "cr", {"role": "guard"})["role"] == "guard"


def test_save_fields_use_srd_statblock_and_race_speed():
    g = npcgen.NpcGenerator(seed=1)
    npc = g.generate({"race": "dwarf", "role": "mage", "cr": "6"})
    f = npcgen.to_npc_fields(npc)
    assert f["statblock_key"] == "srd_mage" and f["max_hp"] == catalog.creatures()["srd_mage"]["hit_points"]
    assert f["speed"] == 25  # SRD 5.1 › Dwarf › Speed
    assert f["spellcasting_ability"] == "intelligence"
    assert f["race"] == "Dwarf" and f["secrets"]


def test_bad_locks_rejected():
    with pytest.raises(npcgen.GeneratorError):
        npcgen.NpcGenerator().generate({"race": "dragon"})
