"""Importing a whole campaign from one JSON file, and uploading content packs.

The fixture is original placeholder text written for these tests (no published content).
"""

import copy

from app.content import packs as content_packs
from app.srd import catalog
from tests.conftest import new_client, sign_in
from tests.test_compendium import pack_dir  # noqa: F401  (fixture)

CAMPAIGN = {
    "_format": "comment keys are ignored",
    "campaign": {"name": "Lanterns of Brindle", "description": "Test", "notes": "Act 1."},
    "locations": [
        {"name": "Brindle", "parent": None, "revealed": True, "details": "A river town.", "source": "[Homebrew]"},
        {"name": "Mill Cellar", "parent": "Brindle", "revealed": False, "dm_notes": "Smugglers."},
    ],
    "players": [
        {
            "name": "Oska",
            "race": "Human",
            "class_key": "srd-2024_wizard",
            "subclass": "Lamplighter",
            "background": "Sage",
            "features": [{"name": "Lamp sense", "desc": "Sees lamplight", "source": "homebrew"}],
            "notes": "Secret: owes the miller.",
        },
        {"name": "Brask", "race": "Dwarf", "class_key": "srd-2024_fighter"},
    ],
    "npcs": [
        {
            "name": "Miller Tove",
            "race": "Human",
            "disposition": "neutral",
            "challenge_rating": "18",
            "secrets": "Runs the smugglers.",
            "tags": ["status:alive"],
            "revealed": True,
            "location": "Mill Cellar",
            "source": "[Homebrew]",
        }
    ],
    "items": [
        {"name": "Brass Lamp", "type": "Wondrous Item", "description": "Gift to Oska from the town."},
        {"name": "Ledger", "type": "Gear", "owner": "Miller Tove"},
        {"name": "Silver Key", "type": "Gear", "description": "Owner: Nobody in particular."},
    ],
    "story_notes": [{"date": "2026-01-01", "title": "Arrival", "summary": "The party reaches Brindle."}],
    "open_items": ["Name the ferryman."],
}


def _holders(client, cid):
    out = {}
    for who in client.get(f"/api/campaigns/{cid}/players").json() + client.get(f"/api/campaigns/{cid}/npcs").json():
        sheet = client.get(f"/api/creatures/{who['id']}").json()
        out[who["name"]] = sheet
    return out


def test_import_creates_everything_and_makes_importer_dm(client):
    r = client.post("/api/campaigns/import", json=CAMPAIGN)
    assert r.status_code == 201, r.text
    c = r.json()
    assert c["role"] == "dm" and c["name"] == "Lanterns of Brindle"
    cid = c["id"]
    full = client.get(f"/api/campaigns/{cid}").json()
    assert "Session log" in full["notes"] and "Arrival" in full["notes"] and "Name the ferryman." in full["notes"]

    locs = {x["name"]: x for x in client.get(f"/api/campaigns/{cid}/locations").json()}
    assert locs["Mill Cellar"]["parent_id"] == locs["Brindle"]["id"]
    assert "Source: [Homebrew]" in locs["Brindle"]["dm_notes"]

    players = {p["name"]: p for p in client.get(f"/api/campaigns/{cid}/players").json()}
    assert players["Oska"]["subclass"] == "Lamplighter" and players["Oska"]["features"][0]["name"] == "Lamp sense"
    # A character's notes in the file are the DM's: stored as dm_notes, never shown on the player's sheet.
    assert players["Oska"]["dm_notes"] == "Secret: owes the miller." and players["Oska"]["notes"] == ""
    sheet = client.get(f"/api/campaigns/{cid}/as-player/{players['Oska']['id']}/sheet").json()
    assert "owes the miller" not in str(sheet)
    npc = client.get(f"/api/campaigns/{cid}/npcs").json()[0]
    assert npc["location_id"] == locs["Mill Cellar"]["id"] and "source:[Homebrew]" in npc["tags"]

    tx = client.get(f"/api/campaigns/{cid}/transactions").json()
    assert sorted(t["item_name"] for t in tx if t["kind"] == "item") == ["Brass Lamp", "Ledger", "Silver Key"]
    to = {t["item_name"]: t["to_label"] for t in tx if t["kind"] == "item"}
    assert "Oska" in to["Brass Lamp"] and "Miller Tove" in to["Ledger"] and "Party fund" in to["Silver Key"]


def test_import_is_all_or_nothing(client):
    before = len(client.get("/api/campaigns").json())
    bad = copy.deepcopy(CAMPAIGN)
    bad["npcs"][0]["location"] = "Nowhere"
    r = client.post("/api/campaigns/import", json=bad)
    assert r.status_code == 422 and "Nowhere" in r.text
    bad = copy.deepcopy(CAMPAIGN)
    bad["players"][0]["class_key"] = "not-a-class"
    assert client.post("/api/campaigns/import", json=bad).status_code == 422
    bad = copy.deepcopy(CAMPAIGN)
    bad["players"][0]["typo_field"] = 1
    assert client.post("/api/campaigns/import", json=bad).status_code == 422
    assert len(client.get("/api/campaigns").json()) == before


def test_imported_campaign_is_private_to_importer(client):
    cid = client.post("/api/campaigns/import", json=CAMPAIGN).json()["id"]
    other = new_client()
    sign_in(other, "stranger@example.com")
    assert cid not in [c["id"] for c in other.get("/api/campaigns").json()]
    assert other.get(f"/api/campaigns/{cid}/npcs").status_code == 404


PACK = {
    "name": "Test Homebrew",
    "items": [{"name": "Tin Whistle of Calling", "type": "Wondrous Item", "rarity": "Common"}],
}


def test_pack_upload_replace_and_delete(client, seeded, pack_dir):  # noqa: F811
    r = client.post("/api/compendium/packs", json=PACK)
    assert r.status_code == 201, r.text
    assert r.json()["file"] == "test-homebrew.json" and (pack_dir / "test-homebrew.json").is_file()
    assert any(i["name"] == "Tin Whistle of Calling" for i in catalog.items_catalog().values())

    again = {**PACK, "items": PACK["items"] + [{"name": "Second Whistle"}]}
    p = client.post("/api/compendium/packs", json=again).json()
    assert [x["counts"]["items"] for x in p["packs"]] == [2] and len(list(pack_dir.glob("*.json"))) == 1

    assert client.post("/api/compendium/packs", json={"name": "Bad", "items": [{"nme": "x"}]}).status_code == 422
    key = p["packs"][0]["key"]
    assert client.delete(f"/api/compendium/packs/{key}").status_code == 204
    assert not list(pack_dir.glob("*.json")) and client.get("/api/compendium/packs").json()["packs"] == []


def test_packs_belong_to_accounts_and_campaigns(pack_dir):  # noqa: F811
    """Anyone installs packs on their own account; a campaign picks from its DM's packs at creation, and everyone
    in that campaign sees the pack's Library entries without installing it."""
    owner, other, player = new_client(), new_client(), new_client()
    sign_in(owner, "owner@example.com")
    sign_in(other, "other@example.com")
    sign_in(player, "player@example.com")
    assert owner.post("/api/compendium/packs", json=PACK).status_code == 201
    key = owner.get("/api/compendium/packs").json()["packs"][0]["key"]
    item = owner.get("/api/compendium/items", params={"q": "Tin Whistle"}).json()
    assert item and owner.get("/api/compendium/packs").json()["packs"][0]["installed"] is True
    # Someone else doesn't see it, can't export or remove it, and can't make a campaign run on it.
    assert other.get("/api/compendium/packs").json()["packs"] == []
    assert other.get("/api/compendium/items", params={"q": "Tin Whistle"}).json() == []
    assert other.get(f"/api/compendium/items/{item[0]['key']}").status_code == 404
    assert other.delete(f"/api/compendium/packs/{key}").status_code == 403
    assert other.post("/api/campaigns", json={"name": "X", "packs": [key]}).status_code == 422
    # A different pack under the same name is installed with an independent key.
    clash = {**PACK, "items": [{"name": "Other", "type": "Wondrous Item", "rarity": "Common"}]}
    r = other.post("/api/compendium/packs", json=clash)
    assert r.status_code == 201
    other_key = r.json()["packs"][0]["key"]
    assert other_key != key
    assert other.delete(f"/api/compendium/packs/{other_key}").status_code == 204
    # The owner's campaign runs on it: its player sees the entries.
    c = owner.post("/api/campaigns", json={"name": "Framework", "packs": [key]}).json()
    assert [p["key"] for p in owner.get(f"/api/campaigns/{c['id']}/packs").json()["packs"] if p["used"]] == [key]
    pc = owner.post(f"/api/campaigns/{c['id']}/players", json={"name": "Pip"}).json()
    from app.db import SessionLocal
    from app.models import Membership, User

    with SessionLocal() as db:
        uid = db.query(User).filter_by(email="player@example.com").one().id
        db.add(Membership(campaign_id=c["id"], user_id=uid, role="player", player_id=pc["id"]))
        db.commit()
    assert player.get("/api/compendium/items", params={"q": "Tin Whistle"}).json()
    # Switching the pack off hides it again; removing it from the owner's account keeps nothing behind.
    assert owner.put(f"/api/campaigns/{c['id']}/packs", json={"packs": []}).status_code == 200
    assert player.get("/api/compendium/items", params={"q": "Tin Whistle"}).json() == []
    assert owner.delete(f"/api/compendium/packs/{key}").status_code == 204
    assert not list(pack_dir.glob("*.json"))
    assert other.post("/api/compendium/packs", json=clash).status_code == 201


def test_pack_delete_rejects_paths(pack_dir):  # noqa: F811
    import pytest

    with pytest.raises(ValueError):
        content_packs.delete_file("../secret.json", pack_dir)
