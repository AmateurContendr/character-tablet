"""Export writes the import format, and an exported campaign imports back the same."""


def _strip(e: dict) -> dict:
    e = {**e, "campaign": {**e["campaign"], "name": "X"}}
    return e


def test_export_round_trips(client, seeded):
    r = client.get(f"/api/campaigns/{seeded.id}/export")
    assert r.status_code == 200 and "attachment" in r.headers["content-disposition"]
    first = r.json()
    assert first["format"] == "character-tablet-campaign/1"
    assert {p["name"] for p in first["players"]} >= {"Hollis Underbough"}
    assert all("location_id" not in p for p in first["players"] + first["npcs"])
    assert any(p["coins"] for p in first["players"])

    c2 = client.post("/api/campaigns/import", json=first).json()["id"]
    second = client.get(f"/api/campaigns/{c2}/export").json()
    # Characters, NPCs, locations and money come back exactly.
    for key in ("players", "npcs", "locations", "currencies", "party_fund_coins", "current_location"):
        assert second[key] == first[key], key
    # Items keep who carries them or where they lie; items in unowned chests land in the party fund.
    held = lambda e: sorted((i["name"], i.get("owner"), i.get("location")) for i in e["items"] if i.get("owner"))  # noqa: E731
    assert held(second) == held(first)
    assert len(second["items"]) == len(first["items"])

    c3 = client.post("/api/campaigns/import", json=second).json()["id"]
    assert _strip(client.get(f"/api/campaigns/{c3}/export").json()) == _strip(second)


def test_exported_player_notes_stay_player_notes(client, seeded):
    e = client.get(f"/api/campaigns/{seeded.id}/export").json()
    e["players"][0]["notes"] = "My own note"
    e["players"][0]["dm_notes"] = "DM secret"
    cid = client.post("/api/campaigns/import", json=e).json()["id"]
    p = client.get(f"/api/campaigns/{cid}/players").json()[0]
    assert (p["notes"], p["dm_notes"]) == ("My own note", "DM secret")


def test_only_dms_export(client, seeded):
    from conftest import new_client, sign_in

    hollis = next(p for p in client.get(f"/api/campaigns/{seeded.id}/players").json() if p["name"].startswith("Hollis"))
    client.post(
        f"/api/campaigns/{seeded.id}/members",
        json={"email": "hollis@example.com", "role": "player", "player_id": hollis["id"]},
    )
    with new_client() as c:
        sign_in(c, "hollis@example.com")
        assert c.get(f"/api/campaigns/{seeded.id}/export").status_code == 403


def test_export_includes_lore(client, seeded):
    client.post(
        f"/api/campaigns/{seeded.id}/lore", json={"title": "Old map note", "body": "X marks it.", "font": "fell"}
    )
    first = client.get(f"/api/campaigns/{seeded.id}/export").json()
    assert first["lore"] == [
        {"title": "Old map note", "description": "", "body": "X marks it.", "font": "fell", "background": "parchment"}
    ]
    c2 = client.post("/api/campaigns/import", json=first).json()["id"]
    assert [d["title"] for d in client.get(f"/api/campaigns/{c2}/lore").json()] == ["Old map note"]
