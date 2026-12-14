"""Premade characters: three per SRD class, every number from the SRD snapshot, and addable to a party."""

from collections import Counter

from app import premades
from app.srd import catalog


def test_three_per_class_with_unique_names():
    counts = Counter(p.class_name for p in premades.PREMADES)
    assert set(counts) == {c.name for c in catalog.classes().values()}
    assert set(counts.values()) == {3}
    assert len({p.name for p in premades.PREMADES}) == len({p.id for p in premades.PREMADES}) == 36


def test_builds_follow_the_srd():
    array = sorted(catalog.standard_array())
    species = {s["name"] for s in catalog.species().values()}
    for p in premades.PREMADES:
        b = premades.build(p)
        assert sorted(b[a] for a in catalog.ABILITIES) == array, p.name
        assert p.species in species and p.background in catalog.backgrounds()
        count, options = catalog.class_skill_choices()[b["class_key"]]
        bg = catalog.backgrounds()[p.background]["skills"]
        assert set(bg) <= set(b["skill_proficiencies"])
        class_picks = [s for s in b["skill_proficiencies"] if s not in bg]
        assert len(class_picks) == count and set(class_picks) <= set(options), p.name
        assert all(s in options for s in p.skills), f"{p.name}: preferred skill not on the class list"
        con = (b["constitution"] - 10) // 2
        assert b["max_hp"] == catalog.level1_hp_base(b["class_key"]) + con


def test_dm_adds_a_premade_to_the_party(client, seeded):
    listing = client.get("/api/premades").json()
    assert len(listing) == 36
    wiz = next(x for x in listing if x["id"] == "archibald")
    r = client.post(
        f"/api/campaigns/{seeded.id}/players/premade", json={"premade_id": "archibald", "player_name": "Sam"}
    )
    assert r.status_code == 201, r.text
    p = r.json()
    assert (p["name"], p["player_name"], p["class_key"], p["max_hp"]) == (
        wiz["name"],
        "Sam",
        wiz["class_key"],
        wiz["max_hp"],
    )
    assert client.post(f"/api/campaigns/{seeded.id}/players/premade", json={"premade_id": "nope"}).status_code == 404
