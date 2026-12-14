"""The DM can read every player's notes in one place."""


def test_dm_sees_every_players_notes(client, seeded):
    players = client.get(f"/api/campaigns/{seeded.id}/players").json()
    npc = client.get(f"/api/campaigns/{seeded.id}/npcs").json()[0]
    p = players[0]
    client.patch(f"/api/players/{p['id']}", json={"notes": "Remember the bridge toll."})
    # A player's own note on an NPC, written through the player view.
    r = client.put(
        f"/api/campaigns/{seeded.id}/as-player/{p['id']}/npcs/{npc['id']}/note", json={"text": "Seems honest."}
    )
    assert r.status_code in (200, 201), r.text
    rows = client.get(f"/api/campaigns/{seeded.id}/player-notes").json()
    assert {x["name"] for x in rows} == {x["name"] for x in players}
    mine = next(x for x in rows if x["id"] == p["id"])
    assert mine["notes"] == "Remember the bridge toll."
    assert mine["npc_notes"] == [{**mine["npc_notes"][0], "npc_name": npc["name"], "text": "Seems honest."}]
