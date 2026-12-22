"""Loot at the current location: dropping, claiming, what's listed as claimed, and each item's location attribute."""

from app.models import Item


def _place(client, cid, name="Reedmarsh", revealed=True, current=True):
    loc = client.post(f"/api/campaigns/{cid}/locations", json={"name": name, "revealed": revealed}).json()
    if current:
        assert client.patch(f"/api/campaigns/{cid}", json={"current_location_id": loc["id"]}).status_code == 200
    return loc


def _setup(client, cid):
    a, b = client.get(f"/api/campaigns/{cid}/players").json()[:2]
    base = f"/api/campaigns/{cid}/as-player/"
    return a, b, base + str(a["id"]), base + str(b["id"])


def _vault_item(client, cid, name, **extra):
    vault = client.get(f"/api/campaigns/{cid}/vault").json()["id"]
    return client.post(f"/api/campaigns/{cid}/items", json={"name": name, "container_id": vault, **extra}).json()


def _held(client, base, name):
    items = client.get(base + "/sheet").json()["inventory"]["items"]
    return next((i for i in items if i["name"] == name), None)


def _found(client, base):
    return client.get(base + "/here").json()["loot"]


def test_encounter_loot_is_dropped_and_claimed(client, seeded):
    cid = seeded.id
    a, b, me, other = _setup(client, cid)
    client.patch(f"/api/campaigns/{cid}", json={"current_location_id": None})
    e = client.post(
        f"/api/campaigns/{cid}/encounters",
        json={
            "name": "Reed ambush",
            "loot": {
                "items": [{"name": "Bent Spear", "value_cp": 50}, {"name": "Glass Bead", "quantity": 5}],
                "coins": {"gp": 7},
            },
        },
    ).json()
    drop = f"/api/encounters/{e['id']}/drop-loot"
    assert client.post(drop).status_code == 409  # nowhere to drop it yet
    loc = _place(client, cid)
    assert _found(client, me) == {"available": [], "claimed": []}
    left = client.post(drop).json()["loot"]
    assert left["items"] == [] and left["coins"] == {"gp": 7}
    assert client.post(drop).status_code == 409  # nothing left

    lying = _found(client, me)["available"]
    assert [i["name"] for i in lying] == ["Bent Spear", "Glass Bead"]
    spear, beads = lying
    assert spear["value_cp"] == 50 and "place" not in spear

    assert client.post(f"{me}/loot/{spear['id']}/claim", json={}).status_code == 200
    # Someone else is too late, and nobody can take more than there is.
    assert client.post(f"{other}/loot/{spear['id']}/claim", json={}).status_code == 409
    assert client.post(f"{other}/loot/{beads['id']}/claim", json={"quantity": 6}).status_code == 409
    assert client.post(f"{other}/loot/{beads['id']}/claim", json={"quantity": 2}).status_code == 200
    assert [(i["name"], i["quantity"]) for i in _found(client, me)["available"]] == [("Glass Bead", 3)]

    held = _held(client, me, "Bent Spear")
    assert held["place"] == "Reedmarsh" and held["found_location_id"] == loc["id"] and held["claimable"] is False
    # Each player's claimed table is their own; the DM sees everyone's.
    assert [(c["name"], c["how"]) for c in _found(client, me)["claimed"]] == [("Bent Spear", "claimed")]
    assert [(c["name"], c["quantity"]) for c in _found(client, other)["claimed"]] == [("Glass Bead", 2)]
    dm = next(x for x in client.get(f"/api/campaigns/{cid}/locations").json() if x["id"] == loc["id"])
    assert {(c["name"], c["player_name"]) for c in dm["loot_claimed"]} == {
        ("Bent Spear", a["name"]),
        ("Glass Bead", b["name"]),
    }


def test_dm_gifts_count_as_claimed_where_the_party_is(client, seeded):
    cid = seeded.id
    a, b, me, other = _setup(client, cid)
    _place(client, cid)
    item = _vault_item(client, cid, "Tin Whistle", weight=0.5)
    inv = client.get(me + "/sheet").json()["inventory"]["id"]
    inv_b = client.get(other + "/sheet").json()["inventory"]["id"]
    assert client.post(f"/api/items/{item['id']}/move", json={"to_container_id": inv}).status_code == 200
    client.post(f"/api/campaigns/{cid}/items", json={"name": "Made on the spot", "container_id": inv})
    got = _found(client, me)["claimed"]
    assert {(c["name"], c["how"]) for c in got} == {("Tin Whistle", "given"), ("Made on the spot", "given")}
    assert next(c for c in got if c["name"] == "Tin Whistle")["weight"] == 0.5

    # Passing it to another character elsewhere is not new loot, and its first location stays.
    second = _place(client, cid, "Hill Fort")
    client.post(f"/api/items/{item['id']}/move", json={"to_container_id": inv_b})
    assert _held(client, other, "Tin Whistle")["place"] == "Reedmarsh"
    assert _found(client, other)["claimed"] == []

    # Taking a gift back to the Vault takes it off the claimed list.
    gift = _vault_item(client, cid, "Wrong Gift")
    vault = client.get(f"/api/campaigns/{cid}/vault").json()["id"]
    client.post(f"/api/items/{gift['id']}/move", json={"to_container_id": inv})
    assert [c["name"] for c in _found(client, me)["claimed"]] == ["Wrong Gift"]
    client.post(f"/api/items/{gift['id']}/move", json={"to_container_id": vault})
    assert _found(client, me)["claimed"] == []

    # Deleting the place clears the attribute.
    client.post(f"/api/items/{gift['id']}/move", json={"to_container_id": inv})
    assert _held(client, me, "Wrong Gift")["found_location_id"] == second["id"]
    assert client.delete(f"/api/locations/{second['id']}").status_code == 204
    assert _held(client, me, "Wrong Gift")["found_location_id"] is None


def test_item_location_attribute(client, seeded):
    cid = seeded.id
    _, _, me, _ = _setup(client, cid)
    loc = _place(client, cid)
    cave = _place(client, cid, "Secret Cave", revealed=False, current=False)
    item = _vault_item(client, cid, "Owl Key")

    def dm_view():
        return next(i for i in client.get(f"/api/campaigns/{cid}/vault").json()["items"] if i["id"] == item["id"])

    assert dm_view()["place"] == "Vault"
    # Left at a location it's the DM's until they offer it as loot.
    client.post(f"/api/items/{item['id']}/move", json={"to_location_id": loc["id"]})
    here = next(x for x in client.get(f"/api/campaigns/{cid}/locations").json() if x["id"] == loc["id"])
    assert here["items_of_interest"][0]["place"] == "Reedmarsh"
    assert "Owl Key" not in str(client.get(me + "/here").json())
    assert client.post(f"{me}/loot/{item['id']}/claim", json={}).status_code == 409
    assert client.patch(f"/api/items/{item['id']}", json={"claimable": True}).status_code == 200
    assert client.post(f"{me}/loot/{item['id']}/claim", json={}).status_code == 200
    assert client.patch(f"/api/items/{item['id']}", json={"claimable": True}).status_code == 409

    # The DM can correct or clear it. An unrevealed place never reaches the player.
    url = f"/api/items/{item['id']}"
    assert client.patch(url, json={"found_location_id": cave["id"]}).status_code == 200
    held = _held(client, me, "Owl Key")
    assert held["place"] is None and held["found_location_id"] is None
    assert "Secret Cave" not in str(client.get(me + "/sheet").json())
    assert client.patch(url, json={"found_location_id": None}).json()["found_location_id"] is None
    assert client.patch(url, json={"found_location_id": 999999}).status_code == 422


def test_no_claiming_away_from_the_party_or_when_hidden(client, seeded):
    cid = seeded.id
    _, _, me, _ = _setup(client, cid)
    here = _place(client, cid, revealed=False)
    away = _place(client, cid, "Far Tower", current=False)
    near, far = _vault_item(client, cid, "Near Ring"), _vault_item(client, cid, "Far Ring")
    for item, loc in ((near, here), (far, away)):
        body = {"to_location_id": loc["id"], "claimable": True}
        assert client.post(f"/api/items/{item['id']}/move", json=body).status_code == 200
        assert client.post(f"{me}/loot/{item['id']}/claim", json={}).status_code == 409
    assert _found(client, me) == {"available": [], "claimed": []}


def test_without_a_current_location_the_attribute_stays_blank(client, seeded, db):
    cid = seeded.id
    _, _, me, _ = _setup(client, cid)
    client.patch(f"/api/campaigns/{cid}", json={"current_location_id": None})
    item = _vault_item(client, cid, "Plain Cup")
    inv = client.get(me + "/sheet").json()["inventory"]["id"]
    client.post(f"/api/items/{item['id']}/move", json={"to_container_id": inv})
    assert _held(client, me, "Plain Cup")["place"] is None
    assert db.get(Item, item["id"]).found_location_id is None


def test_export_keeps_location_and_claimable(client, seeded):
    cid = seeded.id
    _, _, me, _ = _setup(client, cid)
    loc = _place(client, cid)
    kept, lying = _vault_item(client, cid, "Kept Coin"), _vault_item(client, cid, "Lying Coin")
    for item in (kept, lying):
        client.post(f"/api/items/{item['id']}/move", json={"to_location_id": loc["id"], "claimable": True})
    client.post(f"{me}/loot/{kept['id']}/claim", json={})
    data = client.get(f"/api/campaigns/{cid}/export").json()
    new = client.post("/api/campaigns/import", json=data).json()["id"]
    items = {i["name"]: i for i in client.get(f"/api/campaigns/{new}/items").json()}
    places = {x["id"]: x["name"] for x in client.get(f"/api/campaigns/{new}/locations").json()}
    assert places[items["Kept Coin"]["found_location_id"]] == "Reedmarsh"
    assert items["Lying Coin"]["claimable"] is True and items["Lying Coin"]["found_location_id"] is None
