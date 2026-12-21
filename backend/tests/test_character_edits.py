"""Approval changes only stored inputs, and notes keep their timestamps and access boundaries."""

from conftest import new_client, sign_in

from app.models import Membership


def test_character_approval_and_player_notes(client, db):
    cid = client.post("/api/campaigns", json={"name": "Approval test"}).json()["id"]
    p = client.post(f"/api/campaigns/{cid}/players", json={
        "name": "Test player", "race": "Original", "max_hp": 12, "dm_notes": "Private old note",
        "notes": "Undated original note",
    }).json()
    pid = p["id"]
    base = f"/api/campaigns/{cid}/as-player/{pid}"
    review = f"/api/campaigns/{cid}/character-edits"
    with new_client() as pc, new_client() as second_dm:
        user = sign_in(pc, "character-player@example.com")
        dm_user = sign_in(second_dm, "character-dm@example.com")
        db.add_all([
            Membership(campaign_id=cid, user_id=user["id"], role="player", player_id=pid),
            Membership(campaign_id=cid, user_id=dm_user["id"], role="dm"),
        ])
        db.commit()
        assert pc.get(base + "/character-edits").json()["draft"]["race"] == "Original"
        assert pc.patch(base + "/sheet", json={"race": "New"}).status_code == 403
        assert pc.patch(base + "/sheet", json={"backstory": "Bypass"}).status_code == 403
        assert pc.get(review).status_code == 403
        assert pc.post(base + "/character-edits", json={
            "before": {"current_hp": 12}, "changes": {"current_hp": 99},
        }).status_code == 422
        request = pc.post(base + "/character-edits", json={
            "before": {"race": "Original", "max_hp": 12},
            "changes": {"race": "New", "max_hp": 16},
        })
        assert request.status_code == 201, request.text
        rid = request.json()["id"]
        assert pc.get(base + "/sheet").json()["race"] == "Original"
        for dm in (client, second_dm):
            assert any(n["kind"] == "character_edit" for n in dm.get("/api/notifications").json()["items"])
        assert pc.post(f"{review}/{rid}/decision", json={"decision": "approved"}).status_code == 403
        assert pc.post(base + "/damage", json={"amount": 3}).status_code == 200
        assert second_dm.post(f"{review}/{rid}/decision", json={"decision": "approved"}).status_code == 200
        sheet = pc.get(base + "/sheet").json()
        assert (sheet["race"], sheet["max_hp"], sheet["current_hp"]) == ("New", 16, 9)
        assert client.post(f"{review}/{rid}/decision", json={"decision": "approved"}).status_code == 409
        assert any(n["kind"] == "character_edit" for n in pc.get("/api/notifications").json()["items"])
        stale = pc.post(base + "/character-edits", json={
            "before": {"race": "New"}, "changes": {"race": "Proposed"},
        }).json()["id"]
        client.patch(f"/api/players/{pid}", json={"race": "DM edit"})
        assert client.post(f"{review}/{stale}/decision", json={"decision": "approved"}).status_code == 409
        assert client.post(f"{review}/{stale}/decision", json={"decision": "rejected"}).status_code == 200
        assert pc.get(base + "/sheet").json()["race"] == "DM edit"
        assert pc.post(base + "/note-entries", json={"kind": "player_note", "body": "A new note"}).status_code == 201
        assert pc.post(base + "/note-entries", json={"kind": "message", "body": "Hello DM"}).status_code == 201
        dm_notes = f"/api/campaigns/{cid}/players/{pid}/note-entries"
        assert client.post(dm_notes, json={"kind": "dm_note", "body": "Private new note"}).status_code == 201
        assert client.post(dm_notes, json={"kind": "message", "body": "Hello player"}).status_code == 201
        notes = pc.get(base + "/note-entries").json()
        assert notes[0]["created_at"] is None and notes[0]["body"] == "Undated original note"
        assert any(n["kind"] == "player_change" and n["created_at"] for n in notes)
        assert {n["body"] for n in notes} >= {"A new note", "Hello DM", "Hello player"}
        assert not any(n["dm_only"] or "Private" in n["body"] for n in notes)
        assert "Private new note" in client.get(f"/api/campaigns/{cid}/player-notes").text



def test_exploration_cast_spends_only_the_selected_slot(client):
    cid = client.post("/api/campaigns", json={"name": "Spell test"}).json()["id"]
    p = client.post(f"/api/campaigns/{cid}/players", json={
        "name": "Test caster", "class_key": "srd-2024_wizard", "level": 1,
        "dm_notes": "Hidden",
        "spells": [{"name": "Custom test spell", "level": 1, "prepared": True}],
    }).json()
    base = f"/api/campaigns/{cid}/as-player/{p['id']}"
    assert client.post(base + "/cast-spell", json={"spell_index": 0}).status_code == 422
    cast = client.post(base + "/cast-spell", json={"spell_index": 0, "slot_level": 1})
    assert cast.status_code == 200, cast.text
    assert cast.json()["spell_slots"]["used"][0] == 1
    assert "dm_notes" not in cast.json()
