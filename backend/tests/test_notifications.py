"""Notifications, player note sharing and lore documents."""

import pytest
from sqlalchemy import select

from app.models import Player
from tests.conftest import new_client, sign_in


@pytest.fixture
def party(client, seeded, db):
    """The DM invites a player for Brisa; returns (dm client, player client, campaign id, brisa id, corvin id)."""
    brisa = db.scalar(select(Player).where(Player.name.like("Brisa%")))
    corvin = db.scalar(select(Player).where(Player.name.like("Corvin%")))
    r = client.post(
        f"/api/campaigns/{seeded.id}/members",
        json={"email": "brisa@example.com", "role": "player", "player_id": brisa.id},
    )
    assert r.status_code == 201, r.text
    player = new_client()
    sign_in(player, "brisa@example.com")
    return client, player, seeded.id, brisa.id, corvin.id


def _texts(c) -> list[str]:
    return [n["text"] for n in c.get("/api/notifications").json()["items"]]


def test_invite_inventory_and_level_up_notify(party):
    dm, player, cid, brisa, _ = party
    assert any("You were added to" in t and "as the player of Brisa" in t for t in _texts(player))

    r = dm.post(
        f"/api/campaigns/{cid}/money/transfer",
        json={"from_ref": "world", "to_ref": f"creature:{brisa}", "amounts": {"gp": 5}},
    )
    assert r.status_code == 200, r.text
    assert any(t.startswith("Added to your inventory: 5 gp") for t in _texts(player))

    level = dm.get(f"/api/creatures/{brisa}").json()["level"]
    dm.patch(f"/api/players/{brisa}", json={"level": level + 1})
    assert f"The DM raised Brisa Tamsworth to level {level + 1}." in _texts(player)

    # Damage and healing show on the sheet, not as notifications.
    before = len(_texts(player))
    dm.post(f"/api/creatures/{brisa}/damage", json={"amount": 2})
    dm.post(f"/api/creatures/{brisa}/heal", json={"amount": 2})
    assert len(_texts(player)) == before

    out = player.get("/api/notifications").json()
    assert out["unread"] == len(out["items"]) > 0
    assert player.post("/api/notifications/read-all").status_code == 204
    assert player.get("/api/notifications").json()["unread"] == 0
    # Only your own: the DM can't dismiss the player's notifications.
    nid = out["items"][0]["id"]
    assert dm.delete(f"/api/notifications/{nid}").status_code == 404
    assert player.delete(f"/api/notifications/{nid}").status_code == 204


def test_lore_documents_shared_per_player(party):
    dm, player, cid, brisa, corvin = party
    doc = dm.post(
        f"/api/campaigns/{cid}/lore",
        json={
            "title": "A torn letter",
            "description": "Found on the road",
            "body": "Meet me at dusk.",
            "font": "caveat",
            "background": "stone",
        },
    ).json()
    assert doc["shared_with"] == []
    assert dm.post(f"/api/campaigns/{cid}/lore", json={"title": "x", "font": "comic"}).status_code == 422
    assert player.get(f"/api/campaigns/{cid}/as-player/{brisa}/lore").json() == []

    r = dm.put(f"/api/campaigns/{cid}/lore/{doc['id']}/share", json={"player_ids": [brisa]})
    assert r.json()["shared_with"] == [brisa]
    got = player.get(f"/api/campaigns/{cid}/as-player/{brisa}/lore").json()
    assert [d["title"] for d in got] == ["A torn letter"]
    assert set(got[0]) == {"id", "title", "description", "body", "font", "background", "updated_at"}
    assert "The DM shared a lore document with you: A torn letter." in _texts(player)
    # Not shared with Corvin; Brisa's player can't open Corvin's view; players can't use the DM routes.
    assert dm.get(f"/api/campaigns/{cid}/as-player/{corvin}/lore").json() == []
    assert player.get(f"/api/campaigns/{cid}/as-player/{corvin}/lore").status_code == 403
    assert player.get(f"/api/campaigns/{cid}/lore").status_code == 403
    assert player.post(f"/api/campaigns/{cid}/lore", json={"title": "mine"}).status_code == 403

    dm.patch(f"/api/campaigns/{cid}/lore/{doc['id']}", json={"body": "Meet me at dawn."})
    assert player.get(f"/api/campaigns/{cid}/as-player/{brisa}/lore").json()[0]["body"] == "Meet me at dawn."
    assert dm.delete(f"/api/campaigns/{cid}/lore/{doc['id']}").status_code == 204
    assert player.get(f"/api/campaigns/{cid}/as-player/{brisa}/lore").json() == []


def test_players_share_notes(party):
    dm, player, cid, brisa, corvin = party
    base = f"/api/campaigns/{cid}/as-player/{brisa}"
    player.patch(f"{base}/sheet", json={"notes": "The miller lies."})
    sharing = player.get(f"{base}/notes/sharing").json()
    assert sharing["shared_with"] == [] and corvin in [p["id"] for p in sharing["party"]]
    assert brisa not in [p["id"] for p in sharing["party"]]
    assert player.put(f"{base}/notes/sharing", json={"player_ids": [brisa]}).status_code == 422
    # Players can't set sharing through the sheet either.
    assert player.patch(f"{base}/sheet", json={"notes_shared_with": [corvin]}).status_code == 403

    assert player.put(f"{base}/notes/sharing", json={"player_ids": [corvin]}).json() == {"shared_with": [corvin]}
    seen = dm.get(f"/api/campaigns/{cid}/as-player/{corvin}/notes/shared-with-me").json()
    assert seen == [{"id": brisa, "name": "Brisa Tamsworth", "notes": "The miller lies."}]

    player.put(f"{base}/notes/sharing", json={"player_ids": []})
    assert dm.get(f"/api/campaigns/{cid}/as-player/{corvin}/notes/shared-with-me").json() == []
