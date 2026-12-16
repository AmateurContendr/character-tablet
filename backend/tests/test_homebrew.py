"""Homebrew made in the Library: blank or from a Library entry, edit, delete, and who sees it."""

import io
import json
import zipfile

from conftest import new_client, sign_in

from app.auth import service
from app.models import Membership


def test_copy_an_srd_creature_as_a_template_and_edit_it(client):
    t = client.get("/api/homebrew/template", params={"kind": "creatures", "key": "srd-2024_goblin-warrior"}).json()
    assert t["based_on"] == "srd-2024_goblin-warrior"
    d = t["data"]
    assert d["name"] == "Goblin Warrior" and d["abilities"]["dexterity"] == 15 and d["skills"] == {"stealth": 6}
    assert d["challenge_rating"] == "1/4" and d["senses"] == {"darkvision": 60} and d["actions"]
    d["name"], d["hit_points"] = "Goblin Boss of the Marsh", 21
    r = client.post("/api/homebrew", json={"kind": "creatures", "data": d, "based_on": t["based_on"]})
    assert r.status_code == 201, r.text
    hb = r.json()
    key = hb["key"]

    rows = client.get("/api/compendium/creatures", params={"q": "marsh"}).json()
    assert [r["name"] for r in rows] == ["Goblin Boss of the Marsh"]
    assert rows[0]["user_created"] and rows[0]["mine"] and rows[0]["source"].startswith("Homebrew")
    detail = client.get(f"/api/compendium/creatures/{key}").json()
    assert detail["hit_points"] == 21 and detail["passive_perception"] == 9

    d["name"] = "Marsh Goblin"
    r = client.put(f"/api/homebrew/{hb['id']}", json={"data": d})
    assert r.status_code == 200 and r.json()["key"] == key  # the key survives a rename
    assert client.get(f"/api/compendium/creatures/{key}").json()["name"] == "Marsh Goblin"
    assert [e["name"] for e in client.get("/api/homebrew").json()] == ["Marsh Goblin"]

    assert client.delete(f"/api/homebrew/{hb['id']}").status_code == 204
    assert client.get(f"/api/compendium/creatures/{key}").status_code == 404


def test_blank_spell_weapon_and_food_item(client):
    blank = client.get("/api/homebrew/template", params={"kind": "spells"}).json()["data"]
    assert blank["level"] == 0
    spell = {**blank, "name": "Ember Wink", "school": "Evocation", "components": "V, S", "description": "A spark."}
    assert client.post("/api/homebrew", json={"kind": "spells", "data": spell}).status_code == 201
    assert [s["name"] for s in client.get("/api/compendium/spells", params={"q": "ember"}).json()] == ["Ember Wink"]

    w = client.get("/api/homebrew/template", params={"kind": "weapons", "key": "srd-2024_longbow"}).json()["data"]
    assert w["range"] == "150/600" and w["mastery"] == "Slow" and w["category"] == "martial"
    w["name"] = "Thornbow"
    assert client.post("/api/homebrew", json={"kind": "weapons", "data": w}).status_code == 201
    row = next(r for r in client.get("/api/compendium/weapons").json() if r["name"] == "Thornbow")
    assert row["mastery"] == "Slow" and row["user_created"]

    food = {"name": "Smoked Eel", "type": "Food", "cost_gp": 0.2, "weight": 0.5, "description": "Keeps a week."}
    assert client.post("/api/homebrew", json={"kind": "items", "data": food}).status_code == 201
    names = [r["name"] for r in client.get("/api/compendium/items", params={"food": True}).json()]
    assert "Smoked Eel" in names

    potion = client.get(
        "/api/homebrew/template",
        params={"kind": "items", "source_kind": "potions", "key": "srd-2024_potion-of-healing"},
    ).json()["data"]
    assert potion["type"] == "Potion"

    bad = client.post("/api/homebrew", json={"kind": "creatures", "data": {"name": "X", "hit_points": 0}})
    assert bad.status_code == 422 and "hit_points" in bad.json()["detail"]


def test_homebrew_shows_to_campaign_members_only(seeded, db, client):
    d = client.get("/api/homebrew/template", params={"kind": "items"}).json()["data"]
    key = client.post("/api/homebrew", json={"kind": "items", "data": {**d, "name": "Lucky Acorn"}}).json()["key"]

    with new_client() as stranger:
        sign_in(stranger, "stranger@example.com")
        assert stranger.get(f"/api/compendium/items/{key}").status_code == 404
        assert "Lucky Acorn" not in [r["name"] for r in stranger.get("/api/compendium/items").json()]
        assert stranger.get("/api/homebrew/template", params={"kind": "items", "key": key}).status_code == 404

    with new_client() as player:
        sign_in(player, "player@example.com")
        db.add(
            Membership(
                campaign_id=seeded.id, user_id=service.get_or_create_user(db, "player@example.com").id, role="player"
            )
        )
        db.commit()
        row = player.get(f"/api/compendium/items/{key}").json()
        assert row["name"] == "Lucky Acorn" and not row["mine"]
        entry_id = int(key.removeprefix("homebrew_"))
        assert player.delete(f"/api/homebrew/{entry_id}").status_code == 404  # only the maker can delete
        # but anyone who can see it may copy it into their own homebrew
        t = player.get("/api/homebrew/template", params={"kind": "items", "key": key}).json()
        assert t["data"]["name"] == "Lucky Acorn"


def test_homebrew_creature_becomes_an_npc_and_is_exported(seeded, client):
    d = client.get("/api/homebrew/template", params={"kind": "creatures"}).json()["data"]
    key = client.post("/api/homebrew", json={"kind": "creatures", "data": {**d, "name": "Bog Wight"}}).json()["key"]
    npc = client.post(f"/api/campaigns/{seeded.id}/npcs/from-statblock", json={"statblock_key": key})
    assert npc.status_code in (200, 201), npc.text
    assert npc.json()["name"] == "Bog Wight"

    z = zipfile.ZipFile(io.BytesIO(client.get("/api/account/export").content))
    pack = json.loads(z.read("homebrew/homebrew-pack.json"))
    assert [c["name"] for c in pack["creatures"]] == ["Bog Wight"]


def test_a_players_homebrew_shows_to_friends(client):
    with new_client() as player:
        sign_in(player, "maker@example.com", "maker")
        d = player.get("/api/homebrew/template", params={"kind": "spells"}).json()["data"]
        key = player.post("/api/homebrew", json={"kind": "spells", "data": {**d, "name": "Hearth Glow"}}).json()["key"]
        assert client.get(f"/api/compendium/spells/{key}").status_code == 404  # not friends yet
        r = client.post("/api/friends", json={"who": "maker"})
        assert r.status_code in (200, 201), r.text
        pending = player.get("/api/friends").json()
        fid = next(f["id"] for f in pending["incoming"])
        assert player.post(f"/api/friends/{fid}/accept").status_code in (200, 204)
        assert client.get(f"/api/compendium/spells/{key}").json()["name"] == "Hearth Glow"
