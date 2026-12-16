"""Library › Food: the app's 100 built-in foods and drinks (app/content/foods.py, original data labelled App-made),
their SRD 5.2.1 Food, Drink, and Lodging prices, and their use in inventories, shops and loot."""

from app.content import foods
from app.services import compendium, lootdrops, shops
from app.srd import catalog
from tests.test_addons import party  # noqa: F401  (fixture)
from tests.test_api import _cid
from tests.test_shops import shop  # noqa: F401  (fixture)


def test_food_drink_and_lodging_prices_come_from_the_srd_table():
    p = catalog.food_prices_cp()
    # SRD 5.2.1 › Equipment › Lifestyle Expenses › Food, Drink, and Lodging (page 101).
    assert p["Ale (mug)"] == 4 and p["Bread (loaf)"] == 2 and p["Cheese (wedge)"] == 10
    assert p["Meal: Squalid"] == 1 and p["Meal: Aristocratic"] == 60
    assert p["Wine (bottle): Common"] == 20 and p["Wine (bottle): Fine"] == 1000
    assert p["Inn Stay per Day: Aristocratic"] == 400


def test_one_hundred_app_made_foods_and_drinks():
    made = [i for i in catalog.items_catalog().values() if catalog.is_app_made(i)]
    assert len(made) == 100
    assert {i["category"]["name"] for i in made} == {"Food", "Drink"}
    for i in made:
        assert float(i["weight"]) > 0 and float(i["cost"]) > 0, i["name"]
        assert i["food"]["storage"] in {"road-stable", "keeps-a-week", "perishable", "serve-now"}
        assert not catalog.is_srd(i) and not catalog.is_user_created(i)
    ale = catalog.items_catalog()["dungeon-tablet_food_ale-mug"]
    assert ale["cost"] == "0.04" and "Food, Drink, and Lodging" in ale["food"]["price_basis"]
    assert catalog.items_catalog()["dungeon-tablet_food_hardtack-5-biscuits"]["food"]["price_basis"].startswith("House")


def test_food_tab_lists_and_filters_food():
    rows = compendium.search_items(food=True)
    assert len(rows) >= 101  # SRD Rations + the 100 built-in ones
    rations = next(r for r in rows if r["key"] == "srd-2024_rations")
    assert rations["source"] == "SRD 5.2.1" and not rations["app_made"]
    jerky = next(r for r in rows if r["name"] == "Jerky (bundle)")
    assert jerky["source"] == "App-made" and jerky["app_made"] and not jerky["user_created"]
    assert jerky["food"]["price"] == "1 SP"
    assert next(r for r in rows if r["name"] == "Ale (mug)")["food"]["price"] == "4 CP"
    assert jerky["food"]["storage"] == "road-stable" and "Ready to eat" in jerky["food"]["tags"]
    stable = compendium.search_items(food=True, storage="road-stable")
    assert stable and all(r["food"]["storage"] == "road-stable" for r in stable)
    boozy = compendium.search_items(food=True, tag="Alcoholic")
    assert boozy and all("Alcoholic" in r["food"]["tags"] for r in boozy)
    drinks = compendium.search_items(food=True, category="Drink")
    assert drinks and all(r["category"] == "Drink" for r in drinks)
    f = compendium.filters()
    assert [s["id"] for s in f["food_storage"]] == ["road-stable", "keeps-a-week", "perishable", "serve-now"]
    assert any(t["name"] == "Alcoholic" for t in f["food_tags"])


def test_food_detail_and_inventory_source(client):
    d = client.get("/api/compendium/items/dungeon-tablet_food_cheese-wedge").json()
    assert d["source"] == "App-made" and d["storage_detail"] and "SRD 5.2.1" in d["price_basis"]
    cid = _cid(client)
    chest = client.post(f"/api/campaigns/{cid}/containers", json={"name": "Larder", "type": "chest"}).json()
    it = client.post(
        f"/api/campaigns/{cid}/items/from-srd",
        json={"srd_key": "dungeon-tablet_food_cheese-wedge", "quantity": 2, "container_id": chest["id"]},
    ).json()
    assert it["source"] == "app" and it["value_cp"] == 10 and it["weight"] == 0.5


def test_food_in_shops_and_loot_but_not_mixed_in_as_pack_items(shop):  # noqa: F811
    dm, player, cid, pid, sid, url, loc, npc = shop
    t = {x["id"]: x for x in shops.tables()["shop_types"]}
    assert {"provisioner", "bakery", "butcher"} <= set(t)
    g = dm.post(
        f"{url}/generate", json={"shop_type": "provisioner", "wealth": "modest", "location_type": "town", "seed": 4}
    )
    keys = {ln["key"] for ln in g.json()["lines"]}
    assert "dungeon-tablet_food_bread-loaf" in keys and any(k.startswith(foods.KEY_PREFIX) for k in keys)
    assert not any(ln["user_created"] for ln in g.json()["lines"])
    loot_keys = {e.get("item") for x in lootdrops.tables()["tables"] for e in x["entries"]}
    assert any(k and k.startswith(foods.KEY_PREFIX) for k in loot_keys)
    assert not any(k.startswith(foods.KEY_PREFIX) for k in lootdrops.pack_item_keys())
