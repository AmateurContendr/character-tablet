"""Back-end support for the DM view pages: Vault, character pictures and gender, Location › Info, Library › Food."""

import base64
import json

# A 1x1 PNG.
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)


def test_vault_holds_items_until_given_to_a_player(client, seeded):
    cid = seeded.id
    vault = client.get(f"/api/campaigns/{cid}/vault").json()
    assert vault["type"] == "vault" and vault["hidden_from_players"] is True
    # Only one Vault, and it can't be deleted or unhidden.
    assert client.get(f"/api/campaigns/{cid}/vault").json()["id"] == vault["id"]
    assert client.post(f"/api/campaigns/{cid}/containers", json={"name": "V2", "type": "vault"}).status_code == 409
    assert client.delete(f"/api/containers/{vault['id']}").status_code == 409
    assert client.patch(f"/api/containers/{vault['id']}", json={"hidden_from_players": False}).status_code == 409

    item = client.post(f"/api/campaigns/{cid}/items", json={"name": "Moonlit Key", "container_id": vault["id"]}).json()
    assert [i["name"] for i in client.get(f"/api/campaigns/{cid}/vault").json()["items"]] == ["Moonlit Key"]

    player = client.get(f"/api/campaigns/{cid}/players").json()[0]
    sheet = client.get(f"/api/campaigns/{cid}/as-player/{player['id']}/sheet").json()
    assert "Moonlit Key" not in json.dumps(sheet)

    inv = sheet["inventory"]["id"]
    r = client.post(
        f"/api/items/{item['id']}/move", json={"to_container_id": inv, "quantity": 1, "reason": "From the Vault"}
    )
    assert r.status_code == 200, r.text
    assert client.get(f"/api/campaigns/{cid}/vault").json()["items"] == []
    sheet = client.get(f"/api/campaigns/{cid}/as-player/{player['id']}/sheet").json()
    assert "Moonlit Key" in json.dumps(sheet)


def test_vault_item_can_be_left_at_a_location(client, seeded):
    cid = seeded.id
    vault = client.get(f"/api/campaigns/{cid}/vault").json()
    item = client.post(f"/api/campaigns/{cid}/items", json={"name": "Moonlit Key", "container_id": vault["id"]}).json()
    loc = client.post(f"/api/campaigns/{cid}/locations", json={"name": "Old Mill", "revealed": True}).json()
    r = client.post(f"/api/items/{item['id']}/move", json={"to_location_id": loc["id"], "quantity": 1})
    assert r.status_code == 200, r.text
    assert client.get(f"/api/campaigns/{cid}/vault").json()["items"] == []
    here = next(x for x in client.get(f"/api/campaigns/{cid}/locations").json() if x["id"] == loc["id"])
    assert [i["name"] for i in here["items_of_interest"]] == ["Moonlit Key"]
    # Players see the revealed location, not the item lying there.
    player = client.get(f"/api/campaigns/{cid}/players").json()[0]
    seen = client.get(f"/api/campaigns/{cid}/as-player/{player['id']}/locations/{loc['id']}")
    assert seen.status_code == 200 and "Moonlit Key" not in seen.text


def test_player_gender_and_portrait(client, seeded):
    cid = seeded.id
    p = client.get(f"/api/campaigns/{cid}/players").json()[0]
    assert client.patch(f"/api/players/{p['id']}", json={"gender": "Woman"}).json()["gender"] == "Woman"
    assert client.get(f"/api/players/{p['id']}/portrait").status_code == 404
    r = client.post(f"/api/players/{p['id']}/portrait", files={"file": ("me.png", PNG, "image/png")})
    assert r.status_code == 200, r.text
    assert r.json()["portrait_file"]
    img = client.get(f"/api/players/{p['id']}/portrait")
    assert img.status_code == 200 and img.headers["content-type"] == "image/png"
    party = f"/api/campaigns/{cid}/as-player/{p['id']}/party"
    assert client.get(f"{party}/{p['id']}/portrait").content == img.content
    assert client.get(f"{party}/999999/portrait").status_code == 404
    bad = client.post(f"/api/players/{p['id']}/portrait", files={"file": ("x.txt", b"hello", "text/plain")})
    assert bad.status_code == 415
    assert client.delete(f"/api/players/{p['id']}/portrait").json()["portrait_file"] is None
    assert client.get(f"/api/players/{p['id']}/portrait").status_code == 404
    npc = client.post(f"/api/campaigns/{cid}/npcs", json={"name": "Nobody"}).json()
    assert client.get(f"/api/players/{npc['id']}/portrait").status_code == 404


def test_location_info_fields_round_trip_through_export(client, seeded):
    cid = seeded.id
    loc = client.post(
        f"/api/campaigns/{cid}/locations",
        json={
            "name": "Reedmarsh",
            "nicknames": ["The Marsh"],
            "population": "about 900",
            "population_stats": "Mostly fisherfolk",
        },
    ).json()
    assert loc["nicknames"] == ["The Marsh"] and loc["population"] == "about 900"
    loc = client.patch(f"/api/locations/{loc['id']}", json={"population": "1,200"}).json()
    assert loc["population"] == "1,200" and loc["population_stats"] == "Mostly fisherfolk"
    data = client.get(f"/api/campaigns/{cid}/export").json()
    exported = next(x for x in data["locations"] if x["name"] == "Reedmarsh")
    assert exported["nicknames"] == ["The Marsh"] and exported["population"] == "1,200"
    new = client.post("/api/campaigns/import", json=data)
    assert new.status_code == 201, new.text
    locs = client.get(f"/api/campaigns/{new.json()['id']}/locations").json()
    assert next(x for x in locs if x["name"] == "Reedmarsh")["population_stats"] == "Mostly fisherfolk"


def test_library_food_lists_rations(client):
    rows = client.get("/api/compendium/items?food=true").json()
    assert "Rations" in [r["name"] for r in rows]
    assert all(r["name"] != "Longsword" for r in rows)


def test_campaign_list_has_member_count_and_last_update(client, seeded):
    row = next(c for c in client.get("/api/campaigns").json() if c["id"] == seeded.id)
    assert row["member_count"] == 1 and row["role"] == "dm"
    preview = next(c for c in client.get("/api/campaigns?previews=true").json() if c["id"] == seeded.id)
    assert preview["created_at"] and preview["characters"]
    assert set(preview["characters"][0]) == {"id", "name", "gender", "class_name", "level", "has_portrait"}
    before = row["last_updated"]
    client.post(f"/api/campaigns/{seeded.id}/locations", json={"name": "Somewhere new"})
    after = next(c for c in client.get("/api/campaigns").json() if c["id"] == seeded.id)["last_updated"]
    assert after > before
