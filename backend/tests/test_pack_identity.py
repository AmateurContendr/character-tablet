from tests.conftest import new_client, sign_in
from tests.creature_fixtures import sb

MIRE_HOUND = sb("my-pack_mire-hound", "Mire Hound", "Monstrosity", "Large", 3, 13, 59, (18, 12, 17, 3, 12, 7))


def test_same_name_packs_keep_separate_identity(client, pack_dir):
    url = "/api/compendium/packs"
    base = {"name": "Coast notes", "items": [{"name": "Old lantern"}], "statblocks": [MIRE_HOUND]}
    r = client.post(url, json=base)
    assert r.status_code == 201, r.text
    key = r.json()["packs"][0]["key"]
    cid = client.post("/api/campaigns", json={"name": "First", "packs": [key]}).json()["id"]
    # Another account uploads different content with the exact same display name.
    with new_client() as other:
        sign_in(other, "other@example.com")
        other_pack = {
            "name": base["name"],
            "items": [{"name": "New lantern"}],
            "statblocks": [{**MIRE_HOUND, "name": "Other hound"}],
        }
        r = other.post(url, json=other_pack)
        assert r.status_code == 201, r.text
        other_key = r.json()["packs"][0]["key"]
        assert other_key != key and r.json()["packs"][0]["name"] == base["name"]
        assert other.get(f"/api/compendium/items/{key}_old-lantern").status_code == 404
        assert client.get(f"/api/compendium/items/{other_key}_new-lantern").status_code == 404
        # The stat block key from the other pack cannot overwrite the original.
        assert client.get(f"/api/compendium/creatures/{MIRE_HOUND['key']}").json()["name"] == MIRE_HOUND["name"]
        assert other.get(f"/api/compendium/creatures/{MIRE_HOUND['key']}").status_code == 404

    # Uninstalling a pack leaves the campaign linked, but uploading another with the same name is allowed.
    assert client.delete(f"{url}/{key}").status_code == 204
    r = client.post(url, json={"name": base["name"], "items": [{"name": "Third lantern"}]})
    assert r.status_code == 201, r.text
    installed = [p for p in r.json()["packs"] if p["installed"]]
    assert len(installed) == 1 and installed[0]["key"] != key
    assert client.get(f"/api/compendium/items/{key}_old-lantern").status_code == 200
    links = client.get(f"/api/campaigns/{cid}/packs").json()["packs"]
    assert [p["key"] for p in links if p["used"]] == [key]


def test_import_same_name_pack_remaps_creatures(client, pack_dir):
    base = {"name": "Coast notes", "statblocks": [MIRE_HOUND]}
    assert client.post("/api/compendium/packs", json=base).status_code == 201
    with new_client() as other:
        sign_in(other, "other@example.com")
        r = other.post("/api/compendium/packs", json={"name": base["name"], "items": [{"name": "Other item"}]})
        assert r.status_code == 201, r.text
        r = other.post("/api/campaigns/import", json={
            "campaign": {"name": "Adventure"},
            "packs": [base],
            "npcs": [{"name": "Guide", "statblock_key": MIRE_HOUND["key"]}],
        })
        assert r.status_code == 201, r.text
        cid = r.json()["id"]
        npc = other.get(f"/api/campaigns/{cid}/npcs").json()[0]
        assert npc["statblock_key"] != MIRE_HOUND["key"]
        assert other.get(f"/api/compendium/creatures/{npc['statblock_key']}").json()["name"] == MIRE_HOUND["name"]
