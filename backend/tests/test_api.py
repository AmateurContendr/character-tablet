"""REST API: CRUD on every object, combat and money actions, NPC generation, and player-view filtering."""

import json

import pytest
from sqlalchemy import select

from app.models import NPC, Player


def _cid(client):
    return client.post("/api/campaigns", json={"name": "Test"}).json()["id"]


def test_campaign_crud_seeds_srd_coins_and_party_fund(client):
    cid = _cid(client)
    c = client.get(f"/api/campaigns/{cid}").json()
    assert [x["abbreviation"] for x in c["currencies"]] == ["cp", "sp", "ep", "gp", "pp"]
    # Every campaign uses the four base coins; electrum comes with a content pack that uses it.
    assert [x["abbreviation"] for x in c["currencies"] if x["active"]] == ["cp", "sp", "gp", "pp"]
    assert c["party_fund"]["type"] == "party_fund"
    assert client.patch(f"/api/campaigns/{cid}", json={"notes": "hi"}).json()["notes"] == "hi"
    url = f"/api/campaigns/{cid}"
    assert client.request("DELETE", url, json={"name": "test"}).status_code == 422
    assert client.delete(url).status_code == 422
    assert client.request("DELETE", url, json={"name": "Test"}).status_code == 204
    assert client.get(url).status_code == 404
    assert not any(c["id"] == cid for c in client.get("/api/campaigns").json())
    assert not any(c["id"] == cid for c in client.get("/api/auth/me").json()["campaigns"])
    pending = client.get("/api/pending-campaigns").json()[0]
    assert pending["name"] == "Test"
    action = f"{url}/pending/{pending['token']}"
    assert client.post(action + "/recover").status_code == 200
    assert client.get(url).json()["notes"] == "hi"
    assert client.request("DELETE", url, json={"name": "Test"}).status_code == 204
    assert client.delete(action).status_code == 409
    token = client.get("/api/pending-campaigns").json()[0]["token"]
    assert client.delete(f"{url}/pending/{token}").status_code == 204
    assert client.get("/api/pending-campaigns").json() == []
    assert client.get(f"/api/campaigns/{cid}").status_code == 404


@pytest.mark.usefixtures("coming_soon_ready")
def test_currency_crud_and_conversion(client):
    cid = _cid(client)
    body = {"name": "Trade bar", "abbreviation": "bar", "value_in_copper": 5000}
    assert client.post(f"/api/campaigns/{cid}/currencies", json=body).status_code == 409  # needs the Currency add-on
    client.patch(f"/api/campaigns/{cid}/addons/currency", json={"enabled": True})
    r = client.post(
        f"/api/campaigns/{cid}/currencies", json={"name": "Trade bar", "abbreviation": "bar", "value_in_copper": 5000}
    )
    assert r.status_code == 201
    bar = r.json()["id"]
    assert (
        client.get(f"/api/campaigns/{cid}/convert", params={"amount": 3, "from_abbr": "bar", "to_abbr": "gp"}).json()[
            "amount"
        ]
        == 150
    )
    assert client.patch(f"/api/currencies/{bar}", json={"value_in_copper": 2500}).json()["value_in_copper"] == 2500
    gp = next(c for c in client.get(f"/api/campaigns/{cid}/currencies").json() if c["abbreviation"] == "gp")
    assert client.patch(f"/api/currencies/{gp['id']}", json={"value_in_copper": 7}).status_code == 409
    assert client.delete(f"/api/currencies/{gp['id']}").status_code == 409
    assert (
        client.post(
            f"/api/campaigns/{cid}/currencies", json={"name": "x", "abbreviation": "z", "value_in_copper": 0}
        ).status_code
        == 422
    )
    assert client.delete(f"/api/currencies/{bar}").status_code == 204


def test_player_crud_and_derived_stats(client):
    cid = _cid(client)
    r = client.post(
        f"/api/campaigns/{cid}/players",
        json={
            "name": "Ada",
            "class_key": "srd-2024_wizard",
            "level": 5,
            "intelligence": 18,
            "wisdom": 12,
            "max_hp": 22,
            "skill_proficiencies": ["perception"],
            "attacks": [{"name": "Dagger", "ability": "dexterity", "damage_dice": "1d4"}],
        },
    )
    assert r.status_code == 201, r.text
    p = r.json()
    d = p["derived"]
    assert d["proficiency_bonus"] == 3 and d["spell_save_dc"] == 15 and d["passive_perception"] == 14
    assert p["save_proficiencies"] == ["intelligence", "wisdom"]
    assert p["spell_slots"]["max"][:3] == [4, 3, 2]
    assert p["attacks"][0]["to_hit"] == 3 and p["attacks"][0]["damage_bonus"] == 0
    assert p["current_hp"] == 22 and p["inventory_container_id"]
    assert any(f["name"] == "Arcane Recovery" for f in p["class_features"])
    # derived values can't be typed in
    assert client.patch(f"/api/players/{p['id']}", json={"passive_perception": 30}).status_code == 422
    p2 = client.patch(f"/api/players/{p['id']}", json={"wisdom": 16}).json()
    assert p2["derived"]["passive_perception"] == 16
    assert client.patch(f"/api/players/{p['id']}", json={"level": 0}).status_code == 422
    assert (
        client.post(f"/api/campaigns/{cid}/players", json={"name": "X", "class_key": "srd-2024_artificer"}).status_code
        == 422
    )
    assert client.delete(f"/api/creatures/{p['id']}").status_code == 204


def test_npc_crud_search_and_statblock(client):
    cid = _cid(client)
    r = client.post(f"/api/campaigns/{cid}/npcs/from-statblock", json={"statblock_key": "srd-2024_mage", "name": "Zed"})
    assert r.status_code == 201
    n = r.json()
    assert n["derived"]["spell_save_dc"] == 14 and n["derived"]["passive_perception"] == 14
    client.patch(f"/api/npcs/{n['id']}", json={"tags": ["tower", "ally"], "faction": "Blue Order"})
    assert [x["name"] for x in client.get(f"/api/campaigns/{cid}/npcs", params={"q": "blue"}).json()] == ["Zed"]
    assert len(client.get(f"/api/campaigns/{cid}/npcs", params={"tag": "ally"}).json()) == 1
    assert client.get(f"/api/campaigns/{cid}/npc-tags").json() == ["ally", "tower"]
    assert client.patch(f"/api/npcs/{n['id']}", json={"disposition": "grumpy"}).status_code == 422


def test_location_map_pin_crud(client, tmp_path):
    cid = _cid(client)
    town = client.post(f"/api/campaigns/{cid}/locations", json={"name": "Town"}).json()
    inn = client.post(f"/api/campaigns/{cid}/locations", json={"name": "Inn", "parent_id": town["id"]}).json()
    assert client.patch(f"/api/locations/{town['id']}", json={"parent_id": inn["id"]}).status_code == 422  # loop
    m = client.post(f"/api/campaigns/{cid}/maps", json={"name": "World"}).json()
    png = (
        b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\rIHDR" + (64).to_bytes(4, "big") + (32).to_bytes(4, "big") + b"\x00" * 20
    )
    up = client.post(f"/api/maps/{m['id']}/image", files={"file": ("m.png", png, "image/png")}).json()
    assert up["image_width"] == 64 and up["image_url"]
    assert client.get(up["image_url"]).content == png
    bad = client.post(
        f"/api/maps/{m['id']}/image", files={"file": ("x.svg", b"<svg onload=alert(1)>", "image/svg+xml")}
    )
    assert bad.status_code == 415
    pin = client.post(f"/api/maps/{m['id']}/pins", json={"x": 0.5, "y": 0.25, "location_id": town["id"]}).json()
    assert client.post(f"/api/maps/{m['id']}/pins", json={"x": 1.5, "y": 0}).status_code == 422
    assert client.patch(f"/api/pins/{pin['id']}", json={"x": 0.1}).json()["x"] == 0.1
    sub = client.post(f"/api/campaigns/{cid}/maps", json={"name": "Town map", "location_id": town["id"]}).json()
    assert client.get(f"/api/locations/{town['id']}").json()["sub_map_id"] == sub["id"]
    assert client.delete(f"/api/pins/{pin['id']}").status_code == 204
    assert client.delete(f"/api/maps/{m['id']}").status_code == 204
    other = _cid(client)
    assert (
        client.post(f"/api/campaigns/{other}/locations", json={"name": "X", "parent_id": town["id"]}).status_code == 422
    )


def test_items_containers_and_moves_are_logged(client):
    cid = _cid(client)
    p = client.post(f"/api/campaigns/{cid}/players", json={"name": "Bo"}).json()
    chest = client.post(f"/api/campaigns/{cid}/containers", json={"name": "Chest", "type": "chest"}).json()
    rope = client.post(
        f"/api/campaigns/{cid}/items/from-srd",
        json={"srd_key": "srd-2024_rope", "quantity": 3, "container_id": chest["id"]},
    ).json()
    assert rope["source"] == "srd" and rope["value_cp"] == 100 and rope["weight"] == 5
    custom = client.post(f"/api/campaigns/{cid}/items", json={"name": "Odd key", "container_id": chest["id"]}).json()
    assert custom["source"] == "custom"
    moved = client.post(
        f"/api/items/{rope['id']}/move",
        json={"to_container_id": p["inventory_container_id"], "quantity": 2, "reason": "Looted"},
    ).json()
    assert moved["quantity"] == 2 and moved["id"] != rope["id"]
    assert client.get(f"/api/items/{rope['id']}").json()["quantity"] == 1
    tree = client.get(f"/api/containers/{chest['id']}").json()
    assert tree["total_weight"] == 5
    log = client.get(f"/api/campaigns/{cid}/transactions").json()
    assert any(t["kind"] == "item" and t["reason"] == "Looted" and t["amount"] == 2 for t in log)
    assert client.patch(f"/api/items/{custom['id']}", json={"container_id": None}).status_code == 409
    assert client.post(f"/api/items/{custom['id']}/move", json={"quantity": 5}).status_code == 409
    assert client.delete(f"/api/containers/{chest['id']}").status_code == 204
    fund = client.get(f"/api/campaigns/{cid}").json()["party_fund"]
    assert client.delete(f"/api/containers/{fund['id']}").status_code == 409


def test_inventory_source_metadata_preserves_custom_items(client):
    cid = _cid(client)
    chest = client.post(f"/api/campaigns/{cid}/containers", json={"name": "Chest", "type": "chest"}).json()
    for name in ("Crowbar", "Invented brass key"):
        r = client.post(
            f"/api/campaigns/{cid}/items",
            json={"name": name, "container_id": chest["id"], "weight": 12},
        )
        assert r.status_code == 201
    r = client.post(
        f"/api/campaigns/{cid}/items/from-srd",
        json={"srd_key": "srd-2024_rope", "quantity": 1, "container_id": chest["id"]},
    )
    assert r.status_code == 201
    items = {i["name"]: i for i in client.get(f"/api/containers/{chest['id']}").json()["items"]}
    crowbar = items["Crowbar"]
    assert crowbar["source"] == "custom" and crowbar["srd_key"] is None and crowbar["weight"] == 12
    assert crowbar["source_label"] == "SRD 5.2.1" and crowbar["source_is_reference"]
    assert items["Invented brass key"]["source_label"] is None
    assert items["Rope"]["source_label"] == "SRD 5.2.1" and not items["Rope"]["source_is_reference"]


def test_money_transfer_change_split_trade(client):
    cid = _cid(client)
    a = client.post(f"/api/campaigns/{cid}/players", json={"name": "A"}).json()
    b = client.post(f"/api/campaigns/{cid}/players", json={"name": "B"}).json()
    A, B = f"creature:{a['id']}", f"creature:{b['id']}"
    assert (
        client.post(
            f"/api/campaigns/{cid}/money/transfer", json={"from_ref": "world", "to_ref": A, "amounts": {"gp": 2}}
        ).status_code
        == 200
    )
    # A pays 15 sp holding only gold: change is made automatically
    r = client.post(f"/api/campaigns/{cid}/money/transfer", json={"from_ref": A, "to_ref": B, "amounts": {"sp": 15}})
    assert r.status_code == 200, r.text
    assert client.get(f"/api/campaigns/{cid}/holders/{A}").json()["coins"] == {"sp": 5}
    assert client.get(f"/api/campaigns/{cid}/holders/{B}").json()["coins"] == {"sp": 15}
    assert (
        client.post(
            f"/api/campaigns/{cid}/money/transfer", json={"from_ref": A, "to_ref": B, "amounts": {"gp": 1}}
        ).status_code
        == 409
    )
    r = client.post(
        f"/api/campaigns/{cid}/money/exchange", json={"holder": B, "from_abbr": "sp", "to_abbr": "gp", "amount": 15}
    )
    assert r.json()["coins"] == {"gp": 1, "sp": 5}
    r = client.post(
        f"/api/campaigns/{cid}/money/split", json={"from_ref": "world", "to_refs": [A, B], "amounts": {"gp": 3}}
    ).json()
    assert r["share_cp"] == 150 and r["coins_each"] == {"gp": 1, "sp": 5}
    item = client.post(
        f"/api/campaigns/{cid}/items", json={"name": "Lute", "container_id": b["inventory_container_id"]}
    ).json()
    t = client.post(
        f"/api/campaigns/{cid}/money/trade",
        json={
            "a": {"holder": A, "coins": {"sp": 5}, "receive_container_id": a["inventory_container_id"]},
            "b": {"holder": B, "items": [[item["id"], 1]], "receive_container_id": b["inventory_container_id"]},
            "reason": "Bought a lute",
        },
    )
    assert t.status_code == 200, t.text
    assert client.get(f"/api/items/{item['id']}").json()["container_id"] == a["inventory_container_id"]
    hist = client.get(f"/api/campaigns/{cid}/transactions", params={"holder": A}).json()
    assert any(x["reason"] == "Bought a lute" for x in hist)
    # A failed trade changes nothing
    before = client.get(f"/api/campaigns/{cid}/holders/{A}").json()["coins"]
    bad = client.post(
        f"/api/campaigns/{cid}/money/trade",
        json={"a": {"holder": A, "coins": {"pp": 50}}, "b": {"holder": B, "coins": {"sp": 1}}},
    )
    assert bad.status_code == 409
    assert client.get(f"/api/campaigns/{cid}/holders/{A}").json()["coins"] == before


def test_transaction_crud(client):
    cid = _cid(client)
    t = client.post(
        f"/api/campaigns/{cid}/transactions", json={"amount": 3, "currency_abbr": "gp", "reason": "Bar tab (note)"}
    ).json()
    assert client.patch(f"/api/transactions/{t['id']}", json={"reason": "Bar tab"}).json()["reason"] == "Bar tab"
    assert client.delete(f"/api/transactions/{t['id']}").status_code == 204


def test_combat_actions_and_encounter_flow(client):
    cid = _cid(client)
    p = client.post(
        f"/api/campaigns/{cid}/players", json={"name": "P", "max_hp": 20, "dexterity": 14, "concentrating_on": "Bless"}
    ).json()
    n = client.post(f"/api/campaigns/{cid}/npcs/from-statblock", json={"statblock_key": "srd-2024_bandit"}).json()
    r = client.post(f"/api/creatures/{p['id']}/temp-hp", json={"amount": 5}).json()
    assert r["creature"]["temp_hp"] == 5
    r = client.post(f"/api/creatures/{p['id']}/damage", json={"amount": 24}).json()
    assert r["result"]["temp_absorbed"] == 5 and r["result"]["concentration_dc"] == 12
    assert r["creature"]["current_hp"] == 1
    r = client.post(f"/api/creatures/{p['id']}/heal", json={"amount": 50}).json()
    assert r["creature"]["current_hp"] == 20
    assert client.post(f"/api/creatures/{p['id']}/conditions", json={"add": ["Prone"]}).json()["creature"][
        "conditions"
    ] == ["Prone"]
    assert client.post(f"/api/creatures/{p['id']}/conditions", json={"add": ["Sad"]}).status_code == 422
    e = client.post(
        f"/api/campaigns/{cid}/encounters", json={"name": "Fight", "creature_ids": [p["id"], n["id"]]}
    ).json()
    assert e["loot_container_id"]
    parts = {x["creature_id"]: x["id"] for x in e["participants"]}
    client.patch(f"/api/participants/{parts[p['id']]}", json={"initiative": 12})
    e = client.patch(f"/api/participants/{parts[n['id']]}", json={"initiative": 17}).json()
    assert [x["creature_id"] for x in e["participants"]] == [n["id"], p["id"]]
    e = client.post(f"/api/encounters/{e['id']}/start").json()
    assert e["round"] == 1 and e["current_participant_id"] == parts[n["id"]]
    e = client.post(f"/api/encounters/{e['id']}/next").json()
    assert e["current_participant_id"] == parts[p["id"]]
    e = client.post(f"/api/encounters/{e['id']}/next").json()
    assert e["round"] == 2
    # re-sorting initiative keeps the turn on the same creature
    e = client.patch(f"/api/participants/{parts[p['id']]}", json={"initiative": 25}).json()
    assert e["current_participant_id"] == parts[n["id"]]
    assert client.post(f"/api/encounters/{e['id']}/end").json()["status"] == "ended"


def test_spell_slots(client):
    cid = _cid(client)
    p = client.post(f"/api/campaigns/{cid}/players", json={"name": "W", "class_key": "srd-2024_wizard"}).json()
    r = client.post(f"/api/players/{p['id']}/slots", json={"level": 1, "delta": 1}).json()
    assert r["spell_slots"]["used"][0] == 1
    client.post(f"/api/players/{p['id']}/slots", json={"level": 1, "delta": 1})
    assert client.post(f"/api/players/{p['id']}/slots", json={"level": 1, "delta": 1}).status_code == 409
    assert client.post(f"/api/players/{p['id']}/slots", json={"level": 2, "delta": 1}).status_code == 409
    assert client.post(f"/api/players/{p['id']}/long-rest").json()["spell_slots"]["used"][0] == 0


def test_npc_generator_endpoints(client):
    cid = _cid(client)
    opts = client.get("/api/npcgen/options").json()
    assert {"race", "class", "gender", "role", "alignment", "disposition", "cr"} <= set(opts)
    npc = client.post(
        "/api/npcgen/generate", json={"locks": {"race": "orc", "disposition": "hostile"}, "seed": 4}
    ).json()
    assert npc["race"] == "orc" and npc["disposition"] == "hostile"
    re = client.post("/api/npcgen/reroll", json={"npc": npc, "field": "name", "seed": 8}).json()
    assert {k for k in npc if npc[k] != re[k]} <= {"name"}
    saved = client.post(f"/api/campaigns/{cid}/npcgen/save", json={"npc": re}).json()
    assert saved["name"] == re["name"] and saved["race"] == "Orc" and saved["secrets"] == re["secret"]
    assert saved["derived"]["passive_perception"] >= 1
    assert client.post("/api/npcgen/generate", json={"locks": {"race": "dragon"}}).status_code == 422


def test_seed_data_shape(seeded, client):
    cid = seeded.id
    assert len(client.get(f"/api/campaigns/{cid}/players").json()) == 3
    assert len(client.get(f"/api/campaigns/{cid}/npcs").json()) == 5
    maps = client.get(f"/api/campaigns/{cid}/maps").json()
    assert len(maps) == 1 and len(maps[0]["pins"]) == 3 and maps[0]["image_width"] == 1200
    assert len(client.get(f"/api/campaigns/{cid}/items").json()) >= 10
    assert client.get(f"/api/campaigns/{cid}").json()["party_fund"]["coins"] == {"gp": 40, "sp": 20}


SECRET_FIELDS = ("secrets", "voice", "mannerisms", "goals", "dm_notes", "personality", "statblock_key", "actions")


def test_player_views_never_leak_dm_secrets(seeded, client, db):
    cid = seeded.id
    npcs = db.scalars(select(NPC)).all()
    secrets = [n.secrets for n in npcs] + [n.goals for n in npcs] + [n.voice for n in npcs]
    hidden_names = [n.name for n in npcs if not n.revealed]
    players = db.scalars(select(Player)).all()
    for p in players:
        client.patch(f"/api/players/{p.id}", json={"dm_notes": f"DM-ONLY-{p.id}"})
    secrets += [f"DM-ONLY-{p.id}" for p in players]
    # put the party somewhere revealed so the location view has content
    revealed = client.get(f"/api/campaigns/{cid}/locations").json()
    here = next(x for x in revealed if x["revealed"])
    client.patch(f"/api/campaigns/{cid}", json={"current_location_id": here["id"]})
    # start the encounter so the combat view has content
    enc = client.get(f"/api/campaigns/{cid}/encounters").json()[0]
    client.post(f"/api/encounters/{enc['id']}/start")
    for p in players:
        base = f"/api/campaigns/{cid}/as-player/{p.id}"
        paths = ("/sheet", "/party", "/npcs", "/combat", "/maps", "/here", "/shared-items")
        bodies = [client.get(base + path) for path in paths]
        for r in bodies:
            assert r.status_code == 200, r.text
        blob = json.dumps([r.json() for r in bodies])
        for s in secrets:
            assert s not in blob, s
        assert "Veshra" not in blob  # hidden from players in the encounter and not yet met
        for name in hidden_names:
            assert name not in json.loads(json.dumps(bodies[2].json())).__repr__()
        for f in SECRET_FIELDS:
            assert f'"{f}"' not in json.dumps(bodies[2].json())
        assert "Cult stash" not in blob and "The Hollow Well" not in json.dumps(bodies[4].json())
        assert '"dm_notes"' not in blob
    # NPC notes are private per player
    p1, p2 = players[0], players[1]
    met = client.get(f"/api/campaigns/{cid}/as-player/{p1.id}/npcs").json()[0]
    client.put(f"/api/campaigns/{cid}/as-player/{p1.id}/npcs/{met['id']}/note", json={"text": "seems shifty"})
    assert "seems shifty" not in json.dumps(client.get(f"/api/campaigns/{cid}/as-player/{p2.id}/npcs").json())
    unmet = next(n for n in npcs if not n.revealed)
    assert (
        client.put(f"/api/campaigns/{cid}/as-player/{p1.id}/npcs/{unmet.id}/note", json={"text": "x"}).status_code
        == 404
    )
    # players may directly edit only their own notes; sheet edits go through approval
    assert client.patch(f"/api/campaigns/{cid}/as-player/{p1.id}/sheet", json={"max_hp": 99}).status_code == 403
    assert client.get(f"/api/campaigns/{cid}/as-player/{npcs[0].id}/sheet").status_code == 404


def test_player_combat_view_hides_hidden_turns(seeded, client, db):
    cid = seeded.id
    enc = client.get(f"/api/campaigns/{cid}/encounters").json()[0]
    client.post(f"/api/encounters/{enc['id']}/start")
    pid = next(p["id"] for p in client.get(f"/api/campaigns/{cid}/players").json())
    seen = []
    for _ in range(len(enc["participants"])):
        v = client.get(f"/api/campaigns/{cid}/as-player/{pid}/combat").json()["encounter"]
        seen.append(v["current_hidden"])
        assert all("hp" not in json.dumps(o).lower() for o in v["order"])
        client.post(f"/api/encounters/{enc['id']}/next")
    assert seen.count(True) == 1  # exactly one hidden creature's turn


def test_old_srd_51_keys_are_upgraded(seeded, db):
    from sqlalchemy import select

    from app.migrate import upgrade_srd_keys
    from app.models import NPC, Item, Player

    p = db.scalar(select(Player).where(Player.class_key == "srd-2024_wizard"))
    n = db.scalar(select(NPC).where(NPC.statblock_key == "srd-2024_warrior-veteran"))
    i = db.scalar(select(Item).where(Item.srd_key == "srd-2024_rope"))
    p.class_key, n.statblock_key, i.srd_key = "srd_wizard", "srd_veteran", "srd_rope-hempen-50-feet"
    p.spells = [{**s, "srd_key": s["srd_key"].replace("srd-2024_", "srd_")} for s in p.spells]
    db.commit()
    assert upgrade_srd_keys(db) == 3 + len(p.spells)
    db.commit()
    assert (p.class_key, n.statblock_key, i.srd_key) == ("srd-2024_wizard", "srd-2024_warrior-veteran", "srd-2024_rope")
    assert all(s["srd_key"].startswith("srd-2024_") for s in p.spells)
    assert upgrade_srd_keys(db) == 0
