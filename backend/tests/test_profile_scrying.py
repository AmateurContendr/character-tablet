"""Profile picture, notification history paging, Scrying (DM reads and deletes a player's notifications), adding
members by user ID, and demo players."""

import base64

from sqlalchemy import select

from app.models import Player
from tests.conftest import new_client, sign_in

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
)


def _brisa(db):
    return db.scalar(select(Player).where(Player.name.like("Brisa%")))


def test_profile_picture(client):
    me = client.get("/api/auth/me").json()
    assert me["avatar"] is None and me["id"]
    r = client.post("/api/auth/me/avatar", files={"file": ("me.png", PNG, "image/png")})
    assert r.status_code == 200, r.text
    assert r.json()["avatar"]
    got = client.get("/api/auth/me/avatar")
    assert got.status_code == 200 and got.content == PNG
    assert client.delete("/api/auth/me/avatar").json()["avatar"] is None
    assert client.get("/api/auth/me/avatar").status_code == 404


def test_add_member_by_user_id(client, seeded, db):
    other = new_client()
    me = sign_in(other, "rowan@example.com", "rowan")
    brisa = _brisa(db)
    r = client.post(
        f"/api/campaigns/{seeded.id}/members", json={"email": f"#{me['id']}", "role": "player", "player_id": brisa.id}
    )
    assert r.status_code == 201, r.text
    assert r.json()["username"] == "rowan" and r.json()["user_id"] == me["id"]
    bad = client.post(f"/api/campaigns/{seeded.id}/members", json={"email": "#999999", "role": "dm"})
    assert bad.status_code == 404


def test_history_paging_and_read_one(client, seeded, db):
    brisa = _brisa(db)
    client.post(
        f"/api/campaigns/{seeded.id}/members",
        json={"email": "brisa@example.com", "role": "player", "player_id": brisa.id},
    )
    player = new_client()
    sign_in(player, "brisa@example.com")
    for n in range(3):
        client.post(
            f"/api/campaigns/{seeded.id}/money/transfer",
            json={"from_ref": "world", "to_ref": f"creature:{brisa.id}", "amounts": {"gp": n + 1}},
        )
    first = player.get("/api/notifications?limit=2").json()
    assert len(first["items"]) == 2 and first["more"] and first["total"] == 4
    rest = player.get(f"/api/notifications?limit=2&before={first['items'][-1]['id']}").json()
    assert len(rest["items"]) == 2 and not rest["more"]
    nid = first["items"][0]["id"]
    assert player.post(f"/api/notifications/{nid}/read").status_code == 204
    assert player.get("/api/notifications").json()["unread"] == 3
    assert client.post(f"/api/notifications/{nid}/read").status_code == 404


def test_scrying_dm_deletes_player_notifications(client, seeded, db):
    brisa = _brisa(db)
    client.post(
        f"/api/campaigns/{seeded.id}/members",
        json={"email": "brisa@example.com", "role": "player", "player_id": brisa.id},
    )
    player = new_client()
    sign_in(player, "brisa@example.com")
    client.patch(f"/api/campaigns/{seeded.id}/addons/scrying", json={"enabled": True})
    url = f"/api/campaigns/{seeded.id}/scrying/players/{brisa.id}/notifications"
    seen = client.get(url).json()
    assert seen["total"] == 1 and "as the player of Brisa" in seen["items"][0]["text"]
    # Players can't scry.
    assert player.get(url).status_code == 403
    nid = seen["items"][0]["id"]
    assert player.delete(f"{url}/{nid}").status_code == 403
    assert client.delete(f"{url}/{nid}").status_code == 204
    assert player.get("/api/notifications").json()["total"] == 0


def test_demo_players(client, seeded, db):
    r = client.post(f"/api/campaigns/{seeded.id}/members/demo")
    assert r.status_code == 201, r.text
    made = r.json()
    players = db.scalars(select(Player).where(Player.campaign_id == seeded.id)).all()
    assert len(made) == min(5, len(players)) and all(m["demo"] and m["username"].startswith("demo-") for m in made)
    assert all(m["email"].endswith("@demo.invalid") for m in made)
    # Each demo player got notifications the DM can see by scrying.
    pid = made[0]["player_id"]
    client.patch(f"/api/campaigns/{seeded.id}/addons/scrying", json={"enabled": True})
    assert client.get(f"/api/campaigns/{seeded.id}/scrying/players/{pid}/notifications").json()["total"] == 2
    assert client.post(f"/api/campaigns/{seeded.id}/members/demo").status_code == 409
    assert client.delete(f"/api/campaigns/{seeded.id}/members/demo").status_code == 204
    left = client.get(f"/api/campaigns/{seeded.id}/members").json()
    assert not any(m["demo"] for m in left)


def test_demo_pack_creates_separate_campaign(client, seeded):
    before = client.get(f"/api/campaigns/{seeded.id}/members").json()
    result = client.post("/api/campaigns/demo-pack")
    assert result.status_code == 201, result.text
    cid = result.json()["id"]
    assert cid != seeded.id
    members = client.get(f"/api/campaigns/{cid}/members").json()
    assert sum(m["demo"] for m in members) == 3
    assert client.get(f"/api/campaigns/{seeded.id}/members").json() == before
    summary = client.get(f"/api/campaigns/{cid}/summary").json()
    assert len(summary["characters"]) == 3 and summary["currencies"]
    assert "notes" not in summary
