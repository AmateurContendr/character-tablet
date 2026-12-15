"""The Shop add-on: shops, stock from the Library, coins on hand, staff, a buy list, DM trades and player requests."""

import pytest

from app.models import NPC, Location
from tests.test_addons import enable, party  # noqa: F401  (fixture)

SHOP = "shop"


@pytest.fixture()
def shop(party, db):  # noqa: F811
    dm, player, cid, pid = party
    enable(dm, cid, SHOP, players=False)
    loc = db.query(Location).filter_by(campaign_id=cid).first()
    npc = db.query(NPC).filter_by(campaign_id=cid).first()
    r = dm.post(
        f"/api/campaigns/{cid}/shops",
        json={"name": "The Rusty Lantern", "location_id": loc.id, "employee_ids": [npc.id], "dm_notes": "Fence"},
    )
    assert r.status_code == 201, r.text
    s = r.json()
    url = f"/api/campaigns/{cid}/shops/{s['id']}"
    r = dm.post(f"{url}/stock", json={"srd_key": "srd-2024_rope", "quantity": 3})
    assert r.status_code == 201, r.text
    dm.post(f"{url}/stock", json={"name": "Lucky pebble", "quantity": 1, "price": {"amount": 5, "currency": "sp"}})
    dm.put(f"{url}/coins", json={"coins": {"gp": 20}})
    dm.post(
        f"/api/campaigns/{cid}/money/transfer",
        json={"from_ref": "world", "to_ref": f"creature:{pid}", "amounts": {"gp": 10}},
    )
    return dm, player, cid, pid, s["id"], url, loc, npc


def test_shop_object_and_stock(shop):
    dm, player, cid, pid, sid, url, loc, npc = shop
    s = dm.get(url).json()
    assert s["location"] == loc.name and s["employees"] == [{"id": npc.id, "name": npc.name}]
    rope = next(i for i in s["stock"] if i["name"] == "Rope")
    # SRD 5.2.1 Rope costs 1 gp (Open5e srd-2024 cost), used as the default price.
    assert rope["quantity"] == 3 and rope["price_cp"] == 100 and rope["price"] == "1 gp" and not rope["user_created"]
    pebble = next(i for i in s["stock"] if i["name"] == "Lucky pebble")
    assert pebble["price"] == "5 sp" and pebble["user_created"]
    assert s["coins"] == {"gp": 20}
    # Adding the same Library item at the same price stacks.
    s = dm.post(f"{url}/stock", json={"srd_key": "srd-2024_rope", "quantity": 2}).json()
    assert next(i for i in s["stock"] if i["name"] == "Rope")["quantity"] == 5
    s = dm.patch(f"{url}/stock/{rope['id']}", json={"price": {"amount": 2, "currency": "gp"}, "quantity": 4}).json()
    assert next(i for i in s["stock"] if i["name"] == "Rope")["price"] == "2 gp"
    # Buy list: what the shop buys and for how much.
    s = dm.post(f"{url}/buy-list", json={"srd_key": "srd-2024_dagger", "price": {"amount": 1, "currency": "gp"}}).json()
    assert s["buy_list"][0]["name"] == "Dagger" and s["buy_list"][0]["price"] == "1 gp"
    s = dm.patch(f"{url}/buy-list/{s['buy_list'][0]['id']}", json={"price": {"amount": 15, "currency": "sp"}}).json()
    assert s["buy_list"][0]["price"] == "1 gp, 5 sp"
    # Location and staff are checked and optional.
    assert dm.patch(url, json={"employee_ids": [pid]}).status_code == 422  # a player isn't an NPC
    s = dm.patch(url, json={"clear_location": True, "employee_ids": []}).json()
    assert s["location"] is None and s["employees"] == []
    # The stock container can't be deleted on its own.
    cont = dm.get(f"/api/items/{rope['id']}").json()["container_id"]
    assert dm.delete(f"/api/containers/{cont}").status_code == 409
    assert dm.delete(url).status_code == 204
    assert dm.get(f"/api/items/{rope['id']}").status_code == 404


def test_players_see_only_visible_shops_and_no_secrets(shop, db):
    dm, player, cid, pid, sid, url, loc, npc = shop
    pv = f"/api/campaigns/{cid}/as-player/{pid}"
    assert player.get(f"{pv}/addons/{SHOP}").status_code == 404  # not enabled for players yet
    dm.patch(f"/api/campaigns/{cid}/addons/{SHOP}", json={"visible_to_players": True})
    assert player.get(f"{pv}/addons/{SHOP}").json()["shops"] == []
    assert player.get(f"{pv}/shops/{sid}").status_code == 404
    dm.patch(url, json={"visible_to_players": True})
    loc.revealed, npc.revealed = False, False
    db.commit()
    s = player.get(f"{pv}/shops/{sid}").json()
    assert "dm_notes" not in s and s["location"] is None and s["employees"] == [] and s["coins"] is None
    assert all("dm_notes" not in i and "magic_properties" not in i for i in s["stock"])
    loc.revealed, npc.revealed = True, True
    db.commit()
    dm.patch(url, json={"show_coins": True})
    s = player.get(f"{pv}/shops/{sid}").json()
    assert s["location"] == loc.name and s["employees"][0]["name"] == npc.name and s["coins"] == {"gp": 20}
    assert player.post(f"/api/campaigns/{cid}/shops", json={"name": "Mine"}).status_code == 403


def _wallet_cp(dm, cid, pid):
    c = dm.get(f"/api/campaigns/{cid}/holders/creature:{pid}").json()["coins"]
    return sum(n * {"pp": 1000, "gp": 100, "ep": 50, "sp": 10, "cp": 1}[a] for a, n in c.items())


def test_dm_barter_screen(shop):
    dm, player, cid, pid, sid, url, loc, npc = shop
    stock = {i["name"]: i for i in dm.get(url).json()["stock"]}
    rope, pebble = stock["Rope"], stock["Lucky pebble"]
    before = _wallet_cp(dm, cid, pid)
    q = dm.post(f"{url}/quote", json={"player_id": pid, "buy": [{"item_id": rope["id"], "quantity": 2}]}).json()
    assert q["total"] == "−2 gp" and q["can_afford"] and q["net_cp"] == 200
    r = dm.post(f"{url}/trades", json={"player_id": pid, "buy": [{"item_id": rope["id"], "quantity": 2}]})
    assert r.status_code == 201, r.text
    s = r.json()
    assert next(i for i in s["stock"] if i["name"] == "Rope")["quantity"] == 1
    assert s["coins"] == {"gp": 22} and s["trades"][0]["status"] == "completed" and s["trades"][0]["paid"]
    assert _wallet_cp(dm, cid, pid) == before - 200
    # Too few in stock.
    r = dm.post(f"{url}/trades", json={"player_id": pid, "buy": [{"item_id": rope["id"], "quantity": 5}]})
    assert r.status_code == 409
    # Sell the rope back and buy the pebble in one trade. Rope isn't on the buy list, so the DM names a price.
    mine = {i["name"]: i for i in dm.get(f"{url}/sellable", params={"player_id": pid}).json()}
    coil = mine["Rope"]
    assert coil["offer_cp"] is None
    body = {"player_id": pid, "buy": [{"item_id": pebble["id"]}], "sell": [{"item_id": coil["id"]}]}
    q = dm.post(f"{url}/quote", json=body).json()
    assert q["net_cp"] is None and q["unpriced"] == 1
    assert dm.post(f"{url}/trades", json=body).status_code == 422
    body["prices"] = {str(coil["id"]): {"amount": 8, "currency": "sp"}}
    r = dm.post(f"{url}/trades", json=body)
    assert r.status_code == 201, r.text
    t = r.json()["trades"][0]
    assert t["total"] == "+3 sp"  # sold for 8 sp, bought for 5 sp: the character gets 3 sp
    assert _wallet_cp(dm, cid, pid) == before - 200 + 30


def test_shop_short_takes_what_it_has(shop):
    dm, player, cid, pid, sid, url, loc, npc = shop
    dm.post(f"{url}/buy-list", json={"srd_key": "srd-2024_rope", "price": {"amount": 50, "currency": "gp"}})
    rope = next(i for i in dm.get(url).json()["stock"] if i["name"] == "Rope")
    dm.post(f"{url}/trades", json={"player_id": pid, "buy": [{"item_id": rope["id"]}]})
    coil = next(i for i in dm.get(f"{url}/sellable", params={"player_id": pid}).json() if i["name"] == "Rope")
    q = dm.post(f"{url}/quote", json={"player_id": pid, "sell": [{"item_id": coil["id"]}]}).json()
    assert not q["shop_can_pay"] and q["shop_short"] == "29 gp" and q["shop_has"] == "21 gp"
    body = {"player_id": pid, "sell": [{"item_id": coil["id"]}]}
    assert dm.post(f"{url}/trades", json=body).status_code == 422  # the shop can't pay 50 gp
    before = _wallet_cp(dm, cid, pid)
    s = dm.post(f"{url}/trades", json={**body, "take_what_shop_has": True}).json()
    assert s["coins"] == {} and _wallet_cp(dm, cid, pid) == before + 2100
    assert s["trades"][0]["settled"] == "+21 gp"


def test_player_orders_flagged_and_approved(shop):
    dm, player, cid, pid, sid, url, loc, npc = shop
    dm.patch(f"/api/campaigns/{cid}/addons/{SHOP}", json={"visible_to_players": True})
    dm.patch(url, json={"visible_to_players": True})
    dm.post(f"{url}/stock", json={"name": "Gilded throne", "price": {"amount": 9000, "currency": "gp"}})
    dm.post(f"{url}/buy-list", json={"name": "Lucky pebble", "price": {"amount": 2, "currency": "sp"}})
    pv = f"/api/campaigns/{cid}/as-player/{pid}"
    s = player.get(f"{pv}/shops/{sid}").json()
    stock = {i["name"]: i for i in s["stock"]}
    pebble, throne = stock["Lucky pebble"], stock["Gilded throne"]
    q = player.post(f"{pv}/shops/{sid}/quote", json={"buy": [{"item_id": pebble["id"]}]}).json()
    assert q["total"] == "−5 sp" and q["can_afford"]
    # An order they can't afford still goes to the DM, flagged.
    q = player.post(f"{pv}/shops/{sid}/quote", json={"buy": [{"item_id": throne["id"]}]}).json()
    assert not q["can_afford"] and q["short"]
    r = player.post(f"{pv}/shops/{sid}/requests", json={"buy": [{"item_id": throne["id"]}], "note": "on credit?"})
    assert r.status_code == 201, r.text
    big = r.json()["id"]
    texts = [n["text"] for n in dm.get("/api/notifications").json()["items"]]
    assert any("NOT ENOUGH MONEY" in t for t in texts)
    pending = dm.get(f"/api/campaigns/{cid}/addons/{SHOP}").json()["pending"]
    assert pending[0]["id"] == big and pending[0]["short_cp"] > 0 and not pending[0]["live"]["can_afford"]
    # Players can't approve. The DM can make an exception: the throne changes hands, no coins move.
    assert player.post(f"/api/campaigns/{cid}/shop-trades/{big}/approve", json={}).status_code == 403
    assert dm.post(f"/api/campaigns/{cid}/shop-trades/{big}/approve", json={"settle": True}).status_code == 422
    r = dm.post(f"/api/campaigns/{cid}/shop-trades/{big}/approve", json={"settle": False, "dm_note": "A gift"})
    assert r.status_code == 200 and r.json()["status"] == "completed" and not r.json()["paid"]
    # An ordinary order, approved.
    tid = player.post(f"{pv}/shops/{sid}/requests", json={"buy": [{"item_id": pebble["id"]}]}).json()["id"]
    assert dm.post(f"/api/campaigns/{cid}/shop-trades/{tid}/approve", json={}).json()["paid"]
    s = player.get(f"{pv}/shops/{sid}").json()
    mine = next(i for i in s["my_items"] if i["name"] == "Lucky pebble")
    assert mine["offer"] == "2 sp" and "live" not in s["trades"][0]
    # Sell it back, then cancel; ask again and get turned down.
    t2 = player.post(f"{pv}/shops/{sid}/requests", json={"sell": [{"item_id": mine["id"]}]}).json()
    assert player.post(f"{pv}/shop-trades/{t2['id']}/cancel").json()["status"] == "cancelled"
    t3 = player.post(f"{pv}/shops/{sid}/requests", json={"sell": [{"item_id": mine["id"]}]}).json()
    r = dm.post(f"/api/campaigns/{cid}/shop-trades/{t3['id']}/reject", json={"dm_note": "Not today"})
    assert r.json()["status"] == "rejected"
    texts = [n["text"] for n in player.get("/api/notifications").json()["items"]]
    assert any("turned down your order at The Rusty Lantern" in t for t in texts)
    # Nothing to trade, someone else's item, a hidden shop.
    assert player.post(f"{pv}/shops/{sid}/requests", json={}).status_code == 422
    rope = stock["Rope"]
    assert player.post(f"{pv}/shops/{sid}/requests", json={"sell": [{"item_id": rope["id"]}]}).status_code == 404
    dm.patch(url, json={"visible_to_players": False})
    assert player.post(f"{pv}/shops/{sid}/requests", json={"buy": [{"item_id": rope["id"]}]}).status_code == 404


def test_shop_tables_name_only_srd_items():
    from app.services import shops

    t = shops.tables()
    ids = {x["id"] for x in t["shop_types"]}
    assert {"general", "healer", "bar", "inn", "gunsmith", "armorsmith", "blacksmith", "alchemist", "arcane"} <= ids
    assert {"library", "farmer", "curio"} <= ids


def test_rarity_access():
    from app.domain import shopgen
    from app.services import shops

    t = shops.tables()
    st = {x["id"]: x for x in t["shop_types"]}
    w = {x["id"]: x for x in t["wealth"]}
    loc = {x["id"]: x for x in t["location_types"]}
    # A general store stays low; even a poor curio vendor in a hamlet may have rare things; farmers sell no magic.
    assert shopgen.rarity_cap(st["general"], w["poor"], loc["village"]) == "Common"
    assert shopgen.rarity_cap(st["curio"], w["poor"], loc["hamlet"]) == "Rare"
    assert shopgen.rarity_cap(st["arcane"], w["aristocratic"], loc["metropolis"]) == "Legendary"
    assert shopgen.rarity_cap(st["farmer"], w["wealthy"], loc["city"]) == "None"


def test_generate_and_stock_a_shop(shop):
    dm, player, cid, pid, sid, url, loc, npc = shop
    opts = dm.get(f"/api/campaigns/{cid}/addons/{SHOP}/generator").json()
    assert any(x["id"] == "gunsmith" for x in opts["shop_types"]) and "Rare" in opts["rarities"]
    body = {"shop_type": "gunsmith", "wealth": "comfortable", "location_type": "city", "seed": 7}
    g = dm.post(f"{url}/generate", json=body).json()
    keys = {ln["key"] for ln in g["lines"]}
    assert {"srd-2024_pistol", "srd-2024_bullets-firearm-10"} <= keys  # the gunsmith's staples
    assert all(ln["key"].startswith("srd-2024_") and ln["unit_value_cp"] > 0 for ln in g["lines"])
    assert g["coins"] and g["max_rarity"] == "Uncommon"
    assert all(ln["rarity"] in ("", "Common", "Uncommon") for ln in g["lines"])
    # The settings are remembered for the shop.
    assert dm.get(url).json()["generator"]["shop_type"] == "gunsmith"
    # A cap of None means no magic at all.
    g2 = dm.post(f"{url}/generate", json={**body, "max_rarity": "None", "seed": 3}).json()
    assert all(not ln["rarity"] for ln in g2["lines"])
    # Keep it: replace the stock and set the coins on hand. Prices come from the Compendium, not the client.
    lines = [{"key": ln["key"], "quantity": ln["quantity"]} for ln in g["lines"]]
    s = dm.post(f"{url}/stock/bulk", json={"lines": lines, "replace": True, "coins": g["coins"]}).json()
    assert {i["srd_key"] for i in s["stock"]} == keys
    pistol = next(i for i in s["stock"] if i["srd_key"] == "srd-2024_pistol")
    assert pistol["price"] == "250 gp"  # SRD 5.2.1 Pistol cost
    assert s["coins"] == {k: v for k, v in g["coins"].items() if v}
    bad = dm.post(f"{url}/stock/bulk", json={"lines": [{"key": "srd-2024_nope", "quantity": 1}]})
    assert bad.status_code == 422
    assert dm.post(f"{url}/generate", json={**body, "shop_type": "spaceport"}).status_code == 422


def test_cultures_change_stock_and_prices(shop):
    from app.domain import shopgen
    from app.services import shops
    from app.srd import catalog

    t = shops.tables()
    desert = shopgen.by_id(t["cultures"], "desert", "culture")
    items = catalog.items_catalog()
    camel, sled = items["srd-2024_camel"], items["srd-2024_sled"]
    assert shopgen.culture_factor(desert, "srd-2024_camel", camel)[0] > 1
    assert shopgen.culture_factor(desert, "srd-2024_sled", sled)[0] == 0
    # Waterskins cost more in the desert.
    ws = items["srd-2024_waterskin"]
    assert shopgen.culture_price(desert, "srd-2024_waterskin", ws, 20) == 30

    dm, player, cid, pid, sid, url, loc, npc = shop
    opts = dm.get(f"/api/campaigns/{cid}/addons/{SHOP}/generator").json()
    assert {"desert", "coastal", "barbarian"} <= {c["id"] for c in opts["cultures"]}
    body = {"shop_type": "stable", "wealth": "wealthy", "location_type": "city", "culture": "desert"}
    for seed in range(5):
        g = dm.post(f"{url}/generate", json={**body, "seed": seed}).json()
        names = {ln["name"] for ln in g["lines"]}
        assert "Sled" not in names and g["culture"] == "Desert"
    camels = [ln for ln in g["lines"] if ln["key"] == "srd-2024_camel"]
    if camels:
        assert camels[0]["library_price"] == "50 gp" and camels[0]["price"] == "40 gp"
    # Stocking with the culture keeps the culture's prices (worked out again on the server).
    s = dm.post(
        f"{url}/stock/bulk", json={"lines": [{"key": "srd-2024_waterskin", "quantity": 2}], "culture": "desert"}
    ).json()
    assert next(i for i in s["stock"] if i["srd_key"] == "srd-2024_waterskin")["price_cp"] == 30
    assert dm.post(f"{url}/generate", json={**body, "culture": "lunar"}).status_code == 422
