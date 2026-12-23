"""Scroll scribe add-on: SRD scroll tables, consumed-material prices, and making scroll items in each place.
Original placeholder names only."""

import pytest

from app.models import Item, Transaction
from app.services import scrolls
from app.srd import catalog
from tests.conftest import new_client, sign_in

KEY = "scroll-scribe"


def test_scroll_tables_parse_from_the_srd_extract():
    t = catalog.spell_scroll_levels()
    assert [t[lv].scribe_cost_cp // 100 for lv in range(10)] == [
        15,
        25,
        100,
        150,
        1000,
        1500,
        10000,
        12500,
        15000,
        50000,
    ]
    assert (t[0].rarity, t[3].rarity, t[9].rarity) == ("Common", "Uncommon", "Legendary")
    assert (t[5].save_dc, t[5].attack_bonus, t[9].scribe_days) == (17, 9, 120)
    assert catalog.spell_scroll_value_multiplier() == 2
    # The SRD's own price list agrees: Spell Scroll (Cantrip) 30 GP, (Level 1) 50 GP in Equipment.
    assert 2 * t[0].scribe_cost_cp == 3000 and 2 * t[1].scribe_cost_cp == 5000
    assert "crumbles to dust" in catalog.spell_scroll_rules_text()


def test_only_consumed_materials_are_priced():
    s = catalog.spells()
    assert scrolls.consumed_materials(s["srd-2024_revivify"])[0] == 30000
    assert scrolls.consumed_materials(s["srd-2024_identify"])[0] == 0  # the pearl isn't consumed
    assert scrolls.consumed_materials(s["srd-2024_clone"])[0] == 100000  # the vessel isn't consumed
    assert scrolls.consumed_materials(s["srd-2024_legend-lore"])[0] == 25000  # the ivory strips aren't
    assert scrolls.consumed_materials(s["srd-2024_astral-projection"])[0] == 110000
    assert scrolls.consumed_materials(s["srd-2024_gentle-repose"])[0] == 2  # 2 Copper Pieces
    assert scrolls.consumed_materials(s["srd-2024_fire-bolt"])[0] == 0


def _setup():
    dm = new_client()
    dm.__enter__()
    sign_in(dm, "dm@example.com")
    cid = dm.post("/api/campaigns", json={"name": "Fen Road"}).json()["id"]
    wren = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Wren", "max_hp": 12}).json()["id"]
    return dm, cid, wren


def test_scroll_scribe_needs_the_add_on(db):
    dm, cid, _ = _setup()
    try:
        assert dm.get(f"/api/campaigns/{cid}/addons/{KEY}").status_code == 404
        q = {"spell_key": "srd-2024_fireball"}
        assert dm.post(f"/api/campaigns/{cid}/addons/{KEY}/quote", json=q).status_code == 404
        listed = {a["key"]: a for a in dm.get(f"/api/campaigns/{cid}/addons").json()}
        assert listed[KEY]["for_players"] is False
    finally:
        dm.__exit__(None, None, None)


@pytest.mark.usefixtures("coming_soon_ready")
def test_quote_and_scribe_into_every_place(db):
    dm, cid, wren = _setup()
    base = f"/api/campaigns/{cid}/addons/{KEY}"
    try:
        assert dm.patch(f"/api/campaigns/{cid}/addons/{KEY}", json={"enabled": True}).status_code == 200
        page = dm.get(base).json()
        assert "spell save DC" in page["rules"]["scribing"] and page["players"][0]["name"] == "Wren"
        mage = dm.post(
            f"/api/campaigns/{cid}/npcs",
            json={"name": "Old Ink", "spellcasting_ability": "intelligence", "intelligence": 18},
        )
        assert mage.status_code == 201, mage.text
        mage = mage.json()["id"]
        assert [x["name"] for x in dm.get(base).json()["scribes"]] == ["Old Ink"]
        q = dm.post(f"{base}/quote", json={"spell_key": "srd-2024_fireball", "scribe_id": mage}).json()
        assert q["scribe"]["name"] == "Old Ink" and q["save_dc"] == 8 + 2 + 4 and q["attack_bonus"] == 2 + 4

        q = dm.post(f"{base}/quote", json={"spell_key": "srd-2024_fireball"}).json()
        assert (q["rarity"], q["save_dc"], q["attack_bonus"], q["value_cp"]) == ("Uncommon", 15, 7, 30000)
        assert len(q["lines"]) == 1 and q["lines"][0]["source"] == "SRD 5.2.1" and q["app_made"] is False

        q = dm.post(f"{base}/quote", json={"spell_key": "srd-2024_revivify"}).json()
        assert q["value_cp"] == 30000 + 30000 and q["lines"][1]["source"] == "App-made" and q["app_made"]
        q = dm.post(f"{base}/quote", json={"spell_key": "srd-2024_revivify", "include_materials": False}).json()
        assert q["value_cp"] == 30000 and not q["app_made"]
        q = dm.post(f"{base}/quote", json={"spell_key": "srd-2024_revivify", "materials_gp": 500}).json()
        assert q["value_cp"] == 30000 + 50000

        loc = dm.post(f"/api/campaigns/{cid}/locations", json={"name": "Mill"}).json()["id"]
        box = dm.post(
            f"/api/campaigns/{cid}/containers", json={"name": "Chest", "type": "chest", "owner_location_id": loc}
        )
        assert box.status_code == 201, box.text
        box = box.json()["id"]

        made = dm.post(base, json={"spell_key": "srd-2024_revivify", "to": "player", "player_id": wren}).json()
        it = made["item"]
        assert it["name"] == "Spell Scroll (Revivify)" and it["value_cp"] == 60000 and it["rarity"] == "Uncommon"
        assert it["source"] == "app" and "Revivify" in it["magic_properties"] and made["placed"] == "Wren's inventory"
        r = dm.post(base, json={"spell_key": "srd-2024_fire-bolt", "to": "vault", "quantity": 2, "name": "Old scroll"})
        assert r.json()["item"]["source"] == "srd" and r.json()["item"]["quantity"] == 2
        assert dm.post(base, json={"spell_key": "srd-2024_light", "to": "party"}).status_code == 201
        assert (
            dm.post(base, json={"spell_key": "srd-2024_light", "to": "location", "location_id": loc}).json()["item"][
                "location_id"
            ]
            == loc
        )
        r = dm.post(
            base, json={"spell_key": "srd-2024_light", "to": "location", "location_id": loc, "container_id": box}
        )
        assert r.json()["item"]["container_id"] == box
        vault_names = [i["name"] for i in dm.get(f"/api/campaigns/{cid}/vault").json()["items"]]
        assert "Old scroll" in vault_names

        # Bad places and unknown spells.
        assert dm.post(base, json={"spell_key": "srd-2024_light", "to": "player"}).status_code == 422
        assert dm.post(base, json={"spell_key": "nope", "to": "vault"}).status_code == 404
        assert dm.post(f"{base}/quote", json={"spell_key": "srd-2024_light", "scribe_id": wren}).status_code == 422
        assert db.query(Transaction).filter(Transaction.reason == "Scribed spell scroll").count() == 5
        assert db.query(Item).filter(Item.type == "Scroll").count() == 5
    finally:
        dm.__exit__(None, None, None)
