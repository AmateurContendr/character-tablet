"""Magic-link sign-in, sessions, and per-campaign permissions."""

from datetime import UTC, datetime, timedelta

import pytest
from conftest import DM_EMAIL, new_client, sign_in
from sqlalchemy import select

from app.models import AuthSession, LoginToken, Map, Membership, Pin, Player


def test_public_and_protected_routes(anon):
    assert anon.get("/api/health").status_code == 200
    assert "SRD 5.2.1" in anon.get("/api/srd/meta").json()["attribution"]
    for path in ("/api/campaigns", "/api/compendium/spells", "/api/srd/classes", "/api/npcgen/options"):
        assert anon.get(path).status_code == 401, path
    assert anon.get("/api/auth/me").json() is None


def test_sign_in_flow_and_single_use_links(anon):
    r = anon.post("/api/auth/request-link", json={"email": "  Ada@Example.com "})
    assert r.status_code == 202 and r.json()["delivery"] == "console"
    link = r.json()["link"]
    assert link.startswith("http://localhost:5173/#/auth/verify?token=")
    token = link.split("token=")[1]
    me = anon.post("/api/auth/verify", json={"token": token}).json()
    assert me["email"] == "ada@example.com"
    assert anon.get("/api/auth/me").json()["email"] == "ada@example.com"
    # A link works once.
    assert anon.post("/api/auth/verify", json={"token": token}).status_code == 400
    anon.post("/api/auth/logout")
    assert anon.get("/api/auth/me").json() is None


def test_expired_and_bogus_links_are_refused(anon, db):
    token = anon.post("/api/auth/request-link", json={"email": "late@example.com"}).json()["link"].split("token=")[1]
    for lt in db.scalars(select(LoginToken)):
        lt.expires_at = datetime.now(UTC) - timedelta(minutes=1)
    db.commit()
    assert anon.post("/api/auth/verify", json={"token": token}).status_code == 400
    assert anon.post("/api/auth/verify", json={"token": "x" * 43}).status_code == 400


def test_changes_need_the_app_header(client):
    from fastapi.testclient import TestClient

    from app.main import app

    bare = TestClient(app, cookies=client.cookies)
    assert bare.post("/api/campaigns", json={"name": "X"}).status_code == 403
    assert bare.get("/api/campaigns").status_code == 200  # reads are fine


def test_links_only_point_at_trusted_addresses(anon, monkeypatch):
    r = anon.post("/api/auth/request-link", json={"email": "a@example.com"}, headers={"Origin": "https://evil.test"})
    assert r.status_code == 400 and "PUBLIC_URL" in r.json()["detail"]
    lan = anon.post(
        "/api/auth/request-link", json={"email": "a@example.com"}, headers={"Origin": "http://192.168.1.5:8000"}
    )
    assert lan.json()["link"].startswith("http://192.168.1.5:8000/#/auth/verify")
    monkeypatch.setenv("PUBLIC_URL", "https://tablet.example.org/")
    r = anon.post("/api/auth/request-link", json={"email": "a@example.com"}, headers={"Origin": "https://evil.test"})
    assert r.json()["link"].startswith("https://tablet.example.org/#/auth/verify")


def test_rate_limit_and_closed_signups(anon, monkeypatch):
    for _ in range(5):
        assert "link" in anon.post("/api/auth/request-link", json={"email": "spam@example.com"}).json()
    r = anon.post("/api/auth/request-link", json={"email": "spam@example.com"})
    assert r.status_code == 202 and "link" not in r.json()
    monkeypatch.setenv("ALLOW_SIGNUPS", "false")
    r = anon.post("/api/auth/request-link", json={"email": "stranger@example.com"})
    assert r.status_code == 403 and "closed" in r.json()["detail"]


def test_first_sign_in_claims_campaigns_made_before_accounts(anon, db):
    from app.seed import seed

    c = seed(db)
    db.commit()
    me = sign_in(anon, "owner@example.com")
    assert [(x["id"], x["role"]) for x in me["campaigns"]] == [(c.id, "dm")]
    other = new_client()
    assert sign_in(other, "second@example.com")["campaigns"] == []


@pytest.fixture
def party(client, seeded, db):
    """The DM invites a player for Brisa; returns (dm client, player client, ids)."""
    brisa = db.scalar(select(Player).where(Player.name.like("Brisa%")))
    corvin = db.scalar(select(Player).where(Player.name.like("Corvin%")))
    r = client.post(
        f"/api/campaigns/{seeded.id}/members",
        json={"email": "brisa@example.com", "role": "player", "player_id": brisa.id},
    )
    assert r.status_code == 201, r.text
    player = new_client()
    me = sign_in(player, "brisa@example.com")
    assert me["campaigns"] == [
        {
            "id": seeded.id, "name": seeded.name, "role": "player", "co_dm": False,
            "player_id": brisa.id, "player_name": brisa.name,
        }
    ]
    return client, player, seeded.id, brisa.id, corvin.id


def test_player_sees_only_their_own_character(party, db):
    dm, player, cid, brisa, corvin = party
    assert player.get(f"/api/campaigns/{cid}/as-player/{brisa}/sheet").status_code == 200
    assert player.get(f"/api/campaigns/{cid}/as-player/{corvin}/sheet").status_code == 403
    # The DM can preview any player's view.
    assert dm.get(f"/api/campaigns/{cid}/as-player/{corvin}/sheet").status_code == 200
    # Players can't use DM routes, for the campaign or for objects in it.
    assert player.get(f"/api/campaigns/{cid}").status_code == 403
    assert player.get(f"/api/creatures/{corvin}").status_code == 403
    assert player.post(f"/api/creatures/{brisa}/damage", json={"amount": 5}).status_code == 403
    pin = db.scalar(select(Pin))
    assert player.delete(f"/api/pins/{pin.id}").status_code == 403
    assert [c["role"] for c in player.get("/api/campaigns").json()] == ["player"]


def test_player_map_images_come_through_the_player_route(party, db):
    dm, player, cid, brisa, _ = party
    m = db.scalar(select(Map).where(Map.campaign_id == cid))
    maps = player.get(f"/api/campaigns/{cid}/as-player/{brisa}/maps").json()
    url = next(x["image_url"] for x in maps if x["id"] == m.id)
    assert url.startswith(f"/api/campaigns/{cid}/as-player/{brisa}/maps/{m.id}/image?key=base&v=")
    assert player.get(url).status_code == 200
    assert player.get(f"/api/maps/{m.id}/image").status_code == 403


def test_outsiders_cannot_see_a_campaign(party, db):
    _, _, cid, brisa, _ = party
    outsider = new_client()
    sign_in(outsider, "nosy@example.com")
    assert outsider.get(f"/api/campaigns/{cid}").status_code == 404
    assert outsider.get(f"/api/creatures/{brisa}").status_code == 404
    assert outsider.get(f"/api/campaigns/{cid}/as-player/{brisa}/sheet").status_code == 404
    pin = db.scalar(select(Pin))
    assert outsider.delete(f"/api/pins/{pin.id}").status_code == 404
    assert outsider.get("/api/campaigns").json() == []


def test_member_management(party, db):
    dm, _, cid, brisa, corvin = party
    members = dm.get(f"/api/campaigns/{cid}/members").json()
    assert {(m["email"], m["role"]) for m in members} == {(DM_EMAIL, "dm"), ("brisa@example.com", "player")}
    # One character, one player.
    taken = dm.post(
        f"/api/campaigns/{cid}/members", json={"email": "x@example.com", "role": "player", "player_id": brisa}
    )
    assert taken.status_code == 409
    # A campaign keeps at least one DM.
    dm_row = next(m for m in members if m["role"] == "dm")
    assert dm.delete(f"/api/campaigns/{cid}/members/{dm_row['id']}").status_code == 409
    # The DM can add a Co-DM, and still can't leave: every campaign has a DM.
    co = dm.post(f"/api/campaigns/{cid}/members", json={"email": "co@example.com", "role": "dm"}).json()
    assert co["role"] == "dm" and co["co_dm"] is True and dm_row["co_dm"] is False
    assert dm.delete(f"/api/campaigns/{cid}/members/{dm_row['id']}").status_code == 409
    assert dm.delete(f"/api/campaigns/{cid}/members/{co['id']}").status_code == 204
    assert db.scalar(select(Membership).where(Membership.id == co["id"])) is None


def test_new_campaign_makes_creator_dm(client):
    c = client.post("/api/campaigns", json={"name": "Fresh"}).json()
    assert c["role"] == "dm"
    assert [x["name"] for x in client.get("/api/campaigns").json()] == ["Fresh"]


def test_pending_campaign_access(party):
    dm, player, cid, brisa, _ = party
    url = f"/api/campaigns/{cid}"
    body = {"name": dm.get(url).json()["name"]}
    assert player.request("DELETE", url, json=body).status_code == 403
    assert dm.request("DELETE", url, json=body).status_code == 204
    assert player.get("/api/pending-campaigns").json() == []
    sheet = f"{url}/as-player/{brisa}/sheet"
    assert player.get(sheet).status_code == 404
    token = dm.get("/api/pending-campaigns").json()[0]["token"]
    action = f"{url}/pending/{token}"
    assert player.post(action + "/recover").status_code == 403
    assert player.delete(action).status_code == 403
    assert dm.post(action + "/recover").status_code == 200
    assert player.get(sheet).status_code == 200
    assert dm.request("DELETE", url, json=body).status_code == 204
    token = dm.get("/api/pending-campaigns").json()[0]["token"]
    assert dm.delete(f"{url}/pending/{token}").status_code == 204


@pytest.mark.usefixtures("coming_soon_ready")
def test_campaign_summary_respects_bastion_visibility(party, db):
    from app.models import Bastion, CampaignAddon

    dm, player, cid, pid, _ = party
    db.add(CampaignAddon(campaign_id=cid, key="bastion", enabled=True, visible_to_players=True, settings={}))
    db.add(Bastion(campaign_id=cid, name="Hidden", visible_to_players=False))
    db.add(Bastion(campaign_id=cid, name="Shown", visible_to_players=True, dm_notes="Private"))
    db.commit()
    base = f"/api/campaigns/{cid}"
    assert len(dm.get(base + "/summary").json()["bastions"]) == 2
    assert player.get(base + "/summary").status_code == 403
    data = player.get(f"{base}/as-player/{pid}/summary").json()
    assert [b["name"] for b in data["bastions"]] == ["Shown"]
    assert data["fund"] is None and "Private" not in str(data)


def _link_token(c, **body):
    r = c.post("/api/auth/request-link", json={"identifier": "ada@example.com", **body})
    return r.json()["link"].split("token=")[1]


def test_remember_me_sets_how_long_the_sign_in_lasts(anon, db):
    r = anon.post("/api/auth/verify", json={"token": _link_token(anon)})  # remembered unless unticked
    assert "Max-Age=7776000" in r.headers["set-cookie"]
    with new_client() as c:
        r = c.post("/api/auth/verify", json={"token": _link_token(c, remember=False)})
        cookie = r.headers["set-cookie"].lower()
        assert "max-age" not in cookie and "expires" not in cookie and "httponly" in cookie
        assert c.get("/api/auth/me").json()["email"] == "ada@example.com"
        long, short = db.scalars(select(AuthSession).order_by(AuthSession.id)).all()[-2:]
        assert (long.remember, short.remember) == (True, False)
        assert (long.expires_at - long.created_at).days in (89, 90)
        assert short.expires_at - short.created_at < timedelta(hours=24, minutes=1)
        # The server ends it too, whatever the browser does with the cookie.
        short.expires_at = datetime.now(UTC) - timedelta(minutes=1)
        db.commit()
        assert c.get("/api/auth/me").json() is None


def test_changing_email_keeps_the_remember_me_choice(anon):
    r = anon.post("/api/auth/verify", json={"token": _link_token(anon, remember=False)})
    if r.json()["needs_username"]:
        anon.post("/api/auth/username", json={"username": "ada"})
    link = anon.post("/api/auth/change-email", json={"email": "ada.new@example.com"}).json()["link"]
    r = anon.post("/api/auth/verify", json={"token": link.split("token=")[1]})
    assert r.json()["email_changed"] is True and "max-age" not in r.headers["set-cookie"].lower()
