"""Loot Drops add-on: SRD magic item values, the loot tables, generating a drop, saving it, and using it in an
encounter. Original placeholder names only."""

import random

import pytest

from app.domain import loot
from app.services import lootdrops
from app.srd import catalog
from tests.conftest import new_client, roll_all, roll_through, sign_in

LOOT = "loot-drops"


def test_magic_item_values_parse_from_the_srd_extract():
    # SRD 5.2.1 › Magic Items › Magic Item Rarity › Magic Item Rarities and Values (page 205).
    v = catalog.magic_item_values_gp()
    assert v["Common"] == 100 and v["Uncommon"] == 400 and v["Rare"] == 4000
    assert v["Very Rare"] == 40000 and v["Legendary"] == 200000 and v["Artifact"] is None


def test_item_values_follow_the_srd():
    items = catalog.items_catalog()
    gp = loot.gp_in_cp()
    assert loot.unit_value_cp(items["srd-2024_rope"]) == round(float(items["srd-2024_rope"]["cost"]) * gp)
    # A consumable (potion) is half its rarity's value.
    assert loot.unit_value_cp(items["srd-2024_potion-of-climbing"]) == 50 * gp
    # The SRD's rule: a magic armor is worth its rarity's value plus the armor's cost (Plate Armor, 1,500 GP).
    # (Open5e's srd-2024 copy rates +1 Armor Uncommon, where the SRD's example calls it Rare; the snapshot wins.)
    plus1_plate = items["srd-2024_plate-armor-plus-1"]
    rarity = plus1_plate["rarity"]["name"]
    assert loot.unit_value_cp(plus1_plate) == (catalog.magic_item_values_gp()[rarity] + 1500) * gp
    assert loot.unit_value_cp(items["srd-2024_dragon-orb"]) is None  # Artifact: priceless


def test_tables_load_and_name_only_compendium_items():
    data = lootdrops.tables()
    assert {"Military", "Church", "Village"} <= set(data["factions"])
    items = catalog.items_catalog()
    for t in data["tables"]:
        for e in t["entries"]:
            assert "item" in e or "magic" in e
            if "item" in e:
                assert not catalog.is_user_created(items[e["item"]])


def test_matching_tables_by_attributes():
    tables = lootdrops.tables()["tables"]
    names = [t["id"] for t, _ in loot.matching_tables(tables, [], [], ["Church"])]
    assert "temple-offerings" in names and "odds-and-ends" in names
    names = [t["id"] for t, _ in loot.matching_tables(tables, [], [], [])]
    assert names == ["odds-and-ends"]


def test_coins_add_up_exactly():
    cur = [loot.Currency(a, v) for a, v in (("pp", 1000), ("gp", 100), ("ep", 50), ("sp", 10), ("cp", 1))]
    for total in (7, 1234, 98765, 2_500_000):
        coins = loot.split_coins(total, cur)
        assert sum(n * dict((c.abbreviation, c.value_in_copper) for c in cur)[a] for a, n in coins.items()) == total


@pytest.mark.parametrize("value_gp", [5, 60, 800, 12000])
def test_generated_drop_is_worth_the_value(value_gp):
    cur = [loot.Currency(a, v) for a, v in (("pp", 1000), ("gp", 100), ("ep", 50), ("sp", 10), ("cp", 1))]
    for seed in range(15):
        rng = random.Random(seed)
        d = roll_through(
            lambda rolls: loot.generate(
                lootdrops.tables()["tables"],
                factions=["Military"],
                value_cp=value_gp * 100,
                currencies=cur,
                rolls=rolls,
            ),
            lambda p, rng=rng: rng.randint(p.low, p.high),
        )
        lines = [x.as_dict() for x in d.lines]
        assert loot.total_cp(lines, d.coins, cur) == value_gp * 100
        assert len(lines) <= loot.MAX_LINES
        assert all(x["quantity"] >= 1 and x["unit_value_cp"] > 0 for x in lines)


def test_suggested_value_is_the_house_formula():
    assert loot.suggest_value_gp(150, 0.2) == 30
    assert loot.suggest_value_gp(0, 0.2) == 0
    assert loot.suggest_value_gp(1125, 0.2) == 220  # 225 rounded to a tidy number


def _setup():
    dm = new_client()
    dm.__enter__()
    sign_in(dm, "dm@example.com")
    cid = dm.post("/api/campaigns", json={"name": "Fen Road"}).json()["id"]
    wren = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Wren", "max_hp": 12}).json()["id"]
    return dm, cid, wren


def test_loot_drops_need_the_add_on(db):
    dm, cid, _ = _setup()
    try:
        assert dm.get(f"/api/campaigns/{cid}/loot-drops").status_code == 404
        assert dm.post(f"/api/campaigns/{cid}/addons/{LOOT}/generate", json={"value_gp": 10}).status_code == 404
        listed = {a["key"]: a for a in dm.get(f"/api/campaigns/{cid}/addons").json()}
        assert listed[LOOT]["for_players"] is False
    finally:
        dm.__exit__(None, None, None)


def test_generate_edit_save_and_use_in_an_encounter(db):
    dm, cid, wren = _setup()
    try:
        assert dm.patch(f"/api/campaigns/{cid}/addons/{LOOT}", json={"enabled": True}).status_code == 200
        opts = dm.get(f"/api/campaigns/{cid}/addons/{LOOT}").json()
        assert opts["gp_per_xp"] == 0.2 and "Dwarf" in opts["species"] and "Undead" in opts["creature_types"]
        assert "Cleric" in opts["classes"] and "not from the SRD" in opts["formula"]

        roster = {
            "friendly": {"creature_ids": [wren], "statblocks": []},
            "enemy": {"creature_ids": [], "statblocks": [{"statblock_key": "srd-2024_bandit", "count": 3}]},
        }
        s = dm.post(f"/api/campaigns/{cid}/addons/{LOOT}/suggest", json=roster).json()
        xp = 3 * catalog.creature_xp("srd-2024_bandit")
        assert s["enemy_xp"] == xp and s["value_gp"] == loot.suggest_value_gp(xp, 0.2)
        assert "Criminal" in s["factions"] and "Humanoid" in s["races"]

        # The DM changes the rate.
        assert dm.put(f"/api/campaigns/{cid}/addons/{LOOT}/settings", json={"gp_per_xp": 1}).json()["gp_per_xp"] == 1
        s = dm.post(f"/api/campaigns/{cid}/addons/{LOOT}/suggest", json=roster).json()
        assert s["value_gp"] == loot.suggest_value_gp(xp, 1)

        g = roll_all(dm, f"/api/campaigns/{cid}/addons/{LOOT}/generate", {"factions": ["Criminal"], "value_gp": 75})
        assert g["total_cp"] == 7500 and g["tables"]
        # Edit: drop the generated items, add a Library item and an own item, change the coins.
        lines = [
            {"key": "srd-2024_rope", "quantity": 2, "unit_value_cp": 999999},  # the client's price is ignored
            {"name": "Silver key with an owl crest", "quantity": 1, "unit_value_gp": 5},
        ]
        p = dm.post(f"/api/campaigns/{cid}/addons/{LOOT}/preview", json={"lines": lines, "coins": {"gp": 10}}).json()
        rope = p["lines"][0]
        assert rope["name"] == "Rope" and rope["unit_value_cp"] == loot.unit_value_cp(
            catalog.items_catalog()[rope["key"]]
        )
        assert p["total_cp"] == 2 * rope["unit_value_cp"] + 500 + 1000
        bad = dm.post(f"/api/campaigns/{cid}/addons/{LOOT}/preview", json={"lines": [], "coins": {"zz": 1}})
        assert bad.status_code == 422

        saved = dm.post(
            f"/api/campaigns/{cid}/loot-drops",
            json={
                "name": "Bandit purses",
                "lines": lines,
                "coins": {"gp": 10},
                "attributes": {"factions": ["Criminal"]},
            },
        ).json()
        assert saved["total_cp"] == p["total_cp"] and saved["encounter_id"] is None
        assert [d["name"] for d in dm.get(f"/api/campaigns/{cid}/loot-drops").json()] == ["Bandit purses"]
        upd = dm.put(
            f"/api/campaigns/{cid}/loot-drops/{saved['id']}",
            json={"name": "Bandit purses", "lines": lines[:1], "coins": {"gp": 10}},
        ).json()
        assert len(upd["lines"]) == 1

        enc = dm.post(
            f"/api/campaigns/{cid}/encounters",
            json={"name": "Ambush", "roster": roster, "loot_drop_id": saved["id"]},
        ).json()
        assert enc["loot_drops"] == [{"id": saved["id"], "name": "Bandit purses"}]
        assert [i["name"] for i in enc["loot"]["items"]] == ["Rope"] and enc["loot"]["coins"]["gp"] == 10
        # Saving again doesn't add it twice.
        body = {"name": "Ambush", "roster": roster, "loot_drop_id": saved["id"]}
        again = dm.put(f"/api/encounters/{enc['id']}", json=body).json()
        assert again["loot"]["coins"]["gp"] == 10 and len(again["loot"]["items"]) == 1
        got = dm.get(f"/api/campaigns/{cid}/loot-drops/{saved['id']}").json()
        assert got["encounter_name"] == "Ambush"

        assert dm.delete(f"/api/campaigns/{cid}/loot-drops/{saved['id']}").status_code == 204
        assert dm.get(f"/api/campaigns/{cid}/loot-drops").json() == []
    finally:
        dm.__exit__(None, None, None)
