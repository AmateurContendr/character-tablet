"""Current location (DM sets it; players see it only once revealed), shared items, and the schema upgrade."""

from sqlalchemy import create_engine, inspect, text

from app.migrate import add_missing_columns


def _setup(client, cid):
    town = client.post(f"/api/campaigns/{cid}/locations", json={"name": "Reedmarsh", "revealed": True}).json()
    inn = client.post(
        f"/api/campaigns/{cid}/locations", json={"name": "Lantern Inn", "parent_id": town["id"], "revealed": True}
    ).json()
    cellar = client.post(
        f"/api/campaigns/{cid}/locations", json={"name": "Smugglers' Cellar", "parent_id": town["id"]}
    ).json()
    known = client.post(
        f"/api/campaigns/{cid}/npcs", json={"name": "Marta Reed", "location_id": town["id"], "revealed": True}
    ).json()
    unknown = client.post(
        f"/api/campaigns/{cid}/npcs", json={"name": "The Eel", "location_id": town["id"], "secrets": "Smuggler boss"}
    ).json()
    return town, inn, cellar, known, unknown


def test_current_location_dm_and_player(client, seeded):
    cid = seeded.id
    town, inn, cellar, *_ = _setup(client, cid)
    pid = client.get(f"/api/campaigns/{cid}/players").json()[0]["id"]
    base = f"/api/campaigns/{cid}/as-player/{pid}"
    assert client.get(base + "/here").json()["location"] is None

    assert client.patch(f"/api/campaigns/{cid}", json={"current_location_id": town["id"]}).status_code == 200
    dm = client.get(f"/api/campaigns/{cid}/here").json()
    assert dm["location"]["name"] == "Reedmarsh"
    assert {n["name"] for n in dm["npcs"]} == {"Marta Reed", "The Eel"}
    assert {p["name"] for p in dm["places"]} == {"Lantern Inn", "Smugglers' Cellar"}

    me = client.get(base + "/here").json()
    assert me["location"]["name"] == "Reedmarsh"
    assert [n["name"] for n in me["npcs"]] == ["Marta Reed"]
    assert [p["name"] for p in me["places"]] == ["Lantern Inn"]
    assert "Smuggler" not in str(me) and "dm_notes" not in str(me)

    # An unrevealed current location shows nothing to players.
    client.patch(f"/api/campaigns/{cid}", json={"current_location_id": cellar["id"]})
    assert client.get(base + "/here").json() == {
        "location": None,
        "npcs": [],
        "places": [],
        "loot": {"available": [], "coins": {}, "claimed": []},
    }
    trail = client.get(f"/api/campaigns/{cid}/here").json()["location"]["trail"]
    assert trail == ["Reedmarsh"]

    # Locations from another campaign are rejected; clearing works.
    other = client.post("/api/campaigns", json={"name": "Elsewhere"}).json()
    far = client.post(f"/api/campaigns/{other['id']}/locations", json={"name": "Far"}).json()
    assert client.patch(f"/api/campaigns/{cid}", json={"current_location_id": far["id"]}).status_code == 422
    assert client.patch(f"/api/campaigns/{cid}", json={"current_location_id": None}).status_code == 200


def test_shared_items_visible_to_party_only_when_shared(client, seeded):
    cid = seeded.id
    players = client.get(f"/api/campaigns/{cid}/players").json()
    a, b = players[0]["id"], players[1]["id"]
    sheet = client.get(f"/api/campaigns/{cid}/as-player/{a}/sheet").json()
    inv = sheet["inventory"]["id"]
    item = client.post(f"/api/campaigns/{cid}/items", json={"name": "Silver Compass", "container_id": inv}).json()
    other = f"/api/campaigns/{cid}/as-player/{b}"
    assert "Silver Compass" not in str(client.get(other + "/shared-items").json())

    r = client.post(f"/api/campaigns/{cid}/as-player/{a}/items/{item['id']}/share", json={"shared": True})
    assert r.status_code == 200 and r.json()["shared"] is True
    shared = client.get(other + "/shared-items").json()
    row = next(x for x in shared if x["name"] == "Silver Compass")
    assert row["holder_id"] == a and row["holder_name"] == players[0]["name"]

    # Only the holder can share or unshare it.
    assert client.post(other + f"/items/{item['id']}/share", json={"shared": False}).status_code == 404
    # Items in a hidden container stay hidden even when marked shared.
    stash = client.post(
        f"/api/campaigns/{cid}/containers",
        json={"name": "False bottom", "parent_id": inv, "hidden_from_players": True},
    ).json()
    secret = client.post(
        f"/api/campaigns/{cid}/items", json={"name": "Forged Writ", "container_id": stash["id"], "shared": True}
    ).json()
    assert secret["shared"] is True
    assert "Forged Writ" not in str(client.get(other + "/shared-items").json())


def test_add_missing_columns_upgrades_old_tables(tmp_path):
    from app.db import Base

    e = create_engine(f"sqlite:///{tmp_path / 'old.db'}")
    with e.begin() as c:
        c.execute(text("CREATE TABLE items (id INTEGER PRIMARY KEY, name VARCHAR(200))"))
        c.execute(text("INSERT INTO items (id, name) VALUES (1, 'Old Rope')"))
        c.execute(text("CREATE TABLE campaigns (id INTEGER PRIMARY KEY, name VARCHAR(200))"))
        c.execute(text("INSERT INTO campaigns (id, name) VALUES (1, 'Existing table')"))
    added = add_missing_columns(e)
    assert "items.shared" in added and "items.campaign_id" in added
    assert "campaigns.imported_at" in added
    with e.connect() as c:
        assert c.execute(text("SELECT shared FROM items WHERE id = 1")).scalar() == 0
        assert c.execute(text("SELECT imported_at FROM campaigns WHERE id = 1")).scalar() is None
    assert {c["name"] for c in inspect(e).get_columns("items")} == set(Base.metadata.tables["items"].columns.keys())
    assert add_missing_columns(e) == []
