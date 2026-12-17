"""Spell and weapon browser over SRD 5.2.1 plus personal content packs."""

import json
import shutil
from pathlib import Path

import pytest
from creature_fixtures import statblocks

from app.content import packs as content_packs
from app.srd import catalog

EXAMPLE = Path(__file__).resolve().parents[2] / "content-packs.example" / "example-pack.json"


@pytest.fixture
def pack_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(content_packs, "PACKS_DIR", tmp_path)
    catalog.reload_packs()
    yield tmp_path
    monkeypatch.undo()
    catalog.reload_packs()


def test_spell_search_and_filters(client):
    rows = client.get("/api/compendium/spells", params={"q": "fire"}).json()
    names = [r["name"] for r in rows]
    assert "Fireball" in names and "Fire Bolt" in names
    assert all(r["source"] == "SRD 5.2.1" and not r["user_created"] for r in rows)
    level3 = client.get("/api/compendium/spells", params={"level": 3, "cls": "Wizard"}).json()
    assert level3 and all(r["level"] == 3 and "Wizard" in r["classes"] for r in level3)
    conc = client.get("/api/compendium/spells", params={"concentration": True}).json()
    assert conc and all(r["concentration"] for r in conc)
    f = client.get("/api/compendium/filters").json()
    assert "Evocation" in f["schools"] and "Wizard" in f["classes"] and f["sources"][0] == "SRD 5.2.1"


def test_spell_detail(client):
    d = client.get("/api/compendium/spells/srd-2024_fireball").json()
    assert d["level"] == 3 and d["school"] == "Evocation" and d["saving_throw"] == "Dexterity"
    assert d["components"].startswith("V, S, M (") and "8d6" in d["description"]
    assert client.get("/api/compendium/spells/nope").status_code == 404


def test_weapon_search_and_detail(client):
    rows = client.get("/api/compendium/weapons").json()
    assert len(rows) == 38
    ls = next(r for r in rows if r["name"] == "Longsword")
    assert ls["category"] == "Martial" and ls["damage"] == "1d8" and ls["mastery"] == "Sap"
    assert "Versatile (1d10)" in ls["properties"] and ls["cost_gp"] == 15 and ls["weight"] == 3
    finesse = client.get("/api/compendium/weapons", params={"prop": "Finesse", "category": "Simple"}).json()
    assert "Dagger" in [r["name"] for r in finesse] and all(r["category"] == "Simple" for r in finesse)
    d = client.get("/api/compendium/weapons/srd-2024_longbow").json()
    assert d["range"] == "150/600" and any(p["name"] == "Heavy" and p["desc"] for p in d["property_details"])


def test_content_pack_entries_are_merged_and_labelled(client, pack_dir):
    shutil.copy(EXAMPLE, pack_dir / "example.json")
    client.post("/api/compendium/packs/reload")
    p = client.get("/api/compendium/packs").json()
    assert p["errors"] == [] and p["packs"][0]["counts"] == {
        "spells": 1,
        "weapons": 1,
        "items": 2,
        "creatures": 1,
        "statblocks": 0,
        "calendars": 1,
        "maps": 0,
        "trackers": 0,
        "factions": 0,
        "commission_menus": 0,
        "bastion_rules": 0,
        "creature_pictures": 0,
        "locations": 0,
        "templates": 0,
    }
    spell = next(r for r in client.get("/api/compendium/spells", params={"q": "lantern"}).json())
    assert spell["source"] == "Example Pack" and spell["user_created"] and spell["ritual"]
    detail = client.get(f"/api/compendium/spells/{spell['key']}").json()
    assert detail["components"] == "V, S, M (a strand of waxed string)"
    hook = client.get("/api/compendium/weapons", params={"source": "Example Pack"}).json()
    assert [h["name"] for h in hook] == ["Hookstaff"] and hook[0]["mastery"] == "Topple"
    # Pack weapons and items can be added to a campaign like SRD items, but are marked custom.
    cid = client.post("/api/campaigns", json={"name": "C"}).json()["id"]
    item = client.post(
        f"/api/campaigns/{cid}/items/from-srd", json={"srd_key": "pack-example-pack_tidewatch-compass"}
    ).json()
    assert item["source"] == "custom" and item["requires_attunement"] and item["rarity"] == "Uncommon"


def test_broken_pack_is_reported_not_fatal(client, pack_dir):
    shutil.copy(EXAMPLE, pack_dir / "good.json")
    (pack_dir / "bad.json").write_text(json.dumps({"name": "Bad", "spells": [{"name": "X", "levl": 1}]}))
    client.post("/api/compendium/packs/reload")
    p = client.get("/api/compendium/packs").json()
    assert [x["name"] for x in p["packs"]] == ["Example Pack"]
    assert p["errors"][0]["file"] == "bad.json" and "levl" in p["errors"][0]["error"]


def test_creature_search_filters_and_detail(client):
    # Creatures come from content packs; the tests' pack (creature_fixtures.py) stands in for a creature pack.
    rows = client.get("/api/compendium/creatures").json()
    assert len(rows) == len(statblocks())
    assert all(r["source"] == "Test creatures" and r["user_created"] for r in rows)
    low = client.get("/api/compendium/creatures", params={"cr_min": "1/4", "cr_max": "1/2", "type": "Humanoid"}).json()
    assert low and all(0.25 <= r["cr_value"] <= 0.5 and r["type"] == "Humanoid" for r in low)
    huge = client.get("/api/compendium/creatures", params={"size": "Huge", "q": "dragon"}).json()
    assert "Adult Red Dragon" in [r["name"] for r in huge] and all(r["size"] == "Huge" for r in huge)
    assert client.get("/api/compendium/creatures", params={"cr_min": "x"}).status_code == 422
    f = client.get("/api/compendium/filters").json()
    assert "Dragon" in f["creature_types"] and f["sizes"][0] == "Tiny" and f["challenge_ratings"][:2] == ["0", "1/8"]

    d = client.get("/api/compendium/creatures/srd-2024_adult-red-dragon").json()
    raw = catalog.creatures()["srd-2024_adult-red-dragon"]
    assert d["armor_class"] == raw["armor_class"] and d["hit_dice"] == raw["hit_dice"] and d["cr"] == "17"
    wis = next(a for a in d["abilities"] if a["abbr"] == "WIS")
    assert wis["score"] == raw["ability_scores"]["wisdom"] and wis["save"] == f"+{raw['saving_throws']['wisdom']}"
    assert d["passive_perception"] == raw["passive_perception"] and d["experience_points"] == raw["experience_points"]
    assert {"actions", "bonus_actions", "reactions", "legendary_actions"} <= d.keys()
    assert d["legendary_actions"] and any(a["usage"].startswith("Recharge") for a in d["actions"])
    assert client.get("/api/compendium/creatures/nope").status_code == 404


def test_sort_creatures_by_type(client):
    rows = client.get("/api/compendium/creatures", params={"sort": "type"}).json()
    types = [r["type"].lower() for r in rows]
    assert types == sorted(types) and types[0] == "aberration"
    # Within a type, A to Z by name, in either direction.
    humanoids = [r["name"] for r in rows if r["type"] == "Humanoid"]
    assert humanoids == sorted(humanoids, key=str.lower)
    back = client.get("/api/compendium/creatures", params={"sort": "-type"}).json()
    assert [r["type"].lower() for r in back] == sorted(types, reverse=True)
    assert [r["name"] for r in back if r["type"] == "Humanoid"] == humanoids


def test_no_creatures_installed(client, monkeypatch):
    """A new install with no creature pack: an empty creature list, and the rest of the Library still works."""
    from app.content import packs

    monkeypatch.setattr(packs, "load", lambda directory=None: packs.Packs())
    catalog.reload_packs()
    try:
        assert client.get("/api/compendium/creatures").json() == []
        f = client.get("/api/compendium/filters").json()
        assert f["creature_types"] == [] and f["challenge_ratings"] == []
        assert client.get("/api/compendium/spells", params={"q": "fireball"}).json()
        assert catalog.creature_xp(None, "1/4") == 50  # the CR tables stay (srd521_cr_tables.json)
    finally:
        monkeypatch.undo()
        catalog.reload_packs()


def test_pack_creatures_are_merged_and_can_become_npcs(client, pack_dir):
    shutil.copy(EXAMPLE, pack_dir / "example.json")
    client.post("/api/compendium/packs/reload")
    rows = client.get("/api/compendium/creatures", params={"source": "Example Pack"}).json()
    assert [r["name"] for r in rows] == ["Brasswing Moth"] and rows[0]["user_created"] and rows[0]["cr"] == "1/8"
    d = client.get(f"/api/compendium/creatures/{rows[0]['key']}").json()
    assert d["speed"] == "5 ft., Fly 40 ft. (hover)" and d["senses"] == "Darkvision 30 ft."
    dex = next(a for a in d["abilities"] if a["abbr"] == "DEX")
    assert dex["mod"] == "+3" and dex["save"] == "+3" and d["initiative"] == "+3"
    assert d["passive_perception"] == 13 and [a["name"] for a in d["bonus_actions"]] == ["Flit"]
    cid = client.post("/api/campaigns", json={"name": "C"}).json()["id"]
    npc = client.post(f"/api/campaigns/{cid}/npcs/from-statblock", json={"statblock_key": rows[0]["key"]}).json()
    assert npc["name"] == "Brasswing Moth" and npc["max_hp"] == 7 and npc["armor_class"] == 13


def test_bad_pack_creature_is_reported(client, pack_dir):
    (pack_dir / "bad.json").write_text(
        json.dumps({"name": "Bad", "creatures": [{"name": "X", "skills": {"flying": 2}}]})
    )
    client.post("/api/compendium/packs/reload")
    p = client.get("/api/compendium/packs").json()
    assert p["packs"] == [] and "Unknown skill" in p["errors"][0]["error"]


def test_potion_search_and_detail(client):
    rows = client.get("/api/compendium/potions").json()
    names = [r["name"] for r in rows]
    assert "Potion of Healing" in names and "Potion of Flying" in names and "Longsword" not in names
    assert all(r["source"] == "SRD 5.2.1" for r in rows)
    rare = client.get("/api/compendium/potions", params={"rarity": "Rare"}).json()
    assert rare and all(r["rarity"] == "Rare" for r in rare)
    f = client.get("/api/compendium/filters").json()
    assert f["potion_rarities"][0] == "Common" and "Very Rare" in f["potion_rarities"]
    d = client.get("/api/compendium/potions/srd-2024_potion-of-flying").json()
    raw = catalog.items_catalog()["srd-2024_potion-of-flying"]
    assert d["description"] == raw["desc"] and d["rarity"] == raw["rarity"]["name"]
    assert client.get("/api/compendium/potions/srd-2024_longsword").status_code == 404


def test_pack_potions_are_listed(client, pack_dir):
    shutil.copy(EXAMPLE, pack_dir / "example.json")
    client.post("/api/compendium/packs/reload")
    rows = client.get("/api/compendium/potions", params={"source": "Example Pack"}).json()
    assert [r["name"] for r in rows] == ["Draught of Quiet Steps"] and rows[0]["user_created"]
    assert "Uncommon" in client.get("/api/compendium/filters").json()["potion_rarities"]


def test_conditions(client):
    rows = client.get("/api/compendium/conditions").json()
    assert [r["name"] for r in rows] == catalog.condition_names()
    blinded = next(r for r in rows if r["name"] == "Blinded")
    assert blinded["description"] == catalog.conditions()["srd-2024_blinded"]["desc"]
    hits = client.get("/api/compendium/conditions", params={"q": "speed"}).json()
    assert hits and all("speed" in (r["name"] + r["description"]).lower() for r in hits)


def test_items_split_mundane_wondrous_and_other_magic(client):
    f = client.get("/api/compendium/filters").json()
    assert [k["value"] for k in f["item_kinds"]] == ["mundane", "wondrous", "magic"]
    assert "Wondrous Item" in f["item_categories"] and f["item_rarities"][0] == "Common"
    wondrous = client.get("/api/compendium/items", params={"kind": "wondrous"}).json()
    assert wondrous and all(r["category"] == "Wondrous Item" for r in wondrous)
    assert any(r["name"] == "Amulet of Health" for r in wondrous)
    mundane = client.get("/api/compendium/items", params={"kind": "mundane", "q": "rope"}).json()
    assert mundane and all(r["kind"] == "mundane" and not r["rarity"] for r in mundane)
    magic = client.get("/api/compendium/items", params={"kind": "magic", "category": "Ring"}).json()
    assert magic and all(r["kind"] == "magic" and r["rarity"] for r in magic)
    d = client.get(f"/api/compendium/items/{wondrous[0]['key']}").json()
    assert d["kind_label"] == "Wondrous item" and d["description"] and d["source"] == "SRD 5.2.1"
    assert client.get("/api/compendium/items/nope").status_code == 404
    b = client.post("/api/compendium/bookmarks", json={"kind": "items", "key": wondrous[0]["key"]})
    assert b.status_code in (200, 201) and b.json()["name"] == wondrous[0]["name"]


def test_library_source_filter_finds_app_made_entries(client):
    """App-made (the built-in food) is a tag you filter by: origin=app / srd / custom on every list."""
    app = client.get("/api/compendium/items", params={"food": True, "origin": "app"}).json()
    assert len(app) == 100 and all(r["origin"] == "app" and r["app_made"] for r in app)
    srd = client.get("/api/compendium/items", params={"food": True, "origin": "srd"}).json()
    assert [r["key"] for r in srd] == ["srd-2024_rations"]
    spells = client.get("/api/compendium/spells", params={"origin": "srd"}).json()
    assert spells and all(r["origin"] == "srd" for r in spells)
    assert client.get("/api/compendium/spells", params={"origin": "app"}).json() == []
    assert client.get("/api/compendium/items", params={"origin": "nope"}).status_code == 422


def test_library_sorts_by_name_weight_and_value(client):
    def rows(path, **params):
        return client.get(f"/api/compendium/{path}", params=params).json()

    names = [r["name"].lower() for r in rows("weapons", sort="name")]
    assert names == sorted(names)
    assert [r["name"].lower() for r in rows("weapons", sort="-name")] == sorted(names, reverse=True)
    for column, field in (("value", "cost_gp"), ("weight", "weight")):
        up = rows("items", food=True, sort=column)
        vals = [r[field] for r in up if r[field] is not None]
        assert vals == sorted(vals) and len(vals) > 50
        # Entries with no value come last in both directions.
        assert all(r[field] is None for r in up[len(vals) :])
        down = [r[field] for r in rows("items", food=True, sort=f"-{column}") if r[field] is not None]
        assert down == sorted(vals, reverse=True)
    keeps = [r["food"]["storage"] for r in rows("items", food=True, origin="app", sort="keeps")]
    assert keeps[0] == "road-stable" and keeps[-1] == "serve-now"
    crs = [r["cr_value"] for r in rows("creatures", sort="-cr")]
    assert crs == sorted(crs, reverse=True)
    assert client.get("/api/compendium/items", params={"sort": "colour"}).status_code == 422
