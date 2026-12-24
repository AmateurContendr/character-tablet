"""Friends (requests, accept, decline, remove) and campaign invites (links and friend invites)."""

from __future__ import annotations

from sqlalchemy import select

from app.models import Player, User
from app.services import account_delete
from tests.conftest import make_admin, new_client, sign_in


def _players(db, cid):
    return list(db.scalars(select(Player).where(Player.campaign_id == cid).order_by(Player.id)))


def _befriend(a, b, b_name):
    r = a.post("/api/friends", json={"who": b_name})
    assert r.status_code == 201, r.text
    fid = r.json()["id"]
    r = b.post(f"/api/friends/{fid}/accept")
    assert r.status_code == 200, r.text
    return fid


def test_friend_request_by_name_email_and_id(client, db):
    with new_client() as bob:
        me_bob = sign_in(bob, "bob@example.com", username="bob")
        # by user name
        r = client.post("/api/friends", json={"who": "BOB"})
        assert r.status_code == 201 and r.json()["status"] == "pending"
        assert client.get("/api/friends").json()["outgoing"][0]["username"] == "bob"
        incoming = bob.get("/api/friends").json()["incoming"]
        assert [x["username"] for x in incoming] == ["dm"]
        notes = bob.get("/api/notifications").json()["items"]
        assert notes[0]["kind"] == "friend" and notes[0]["link"] == "/account/friends"
        # sending twice is refused; sending back accepts
        assert client.post("/api/friends", json={"who": "bob"}).status_code == 409
        r = bob.post("/api/friends", json={"who": "dm@example.com"})
        assert r.status_code == 201 and r.json()["status"] == "accepted"
        assert [x["username"] for x in client.get("/api/friends").json()["friends"]] == ["bob"]
        assert client.post("/api/friends", json={"who": f"#{me_bob['id']}"}).status_code == 409
        # remove
        fid = client.get("/api/friends").json()["friends"][0]["id"]
        assert client.delete(f"/api/friends/{fid}").status_code == 204
        assert bob.get("/api/friends").json()["friends"] == []
    assert client.post("/api/friends", json={"who": "nobody-here"}).status_code == 404
    assert client.post("/api/friends", json={"who": "ghost@example.com"}).status_code == 404
    assert client.post("/api/friends", json={"who": "dm"}).status_code == 422


def test_decline_and_only_addressee_accepts(client, db):
    with new_client() as bob:
        sign_in(bob, "bob@example.com", username="bob")
        fid = client.post("/api/friends", json={"who": "bob"}).json()["id"]
        assert client.post(f"/api/friends/{fid}/accept").status_code == 404
        assert bob.delete(f"/api/friends/{fid}").status_code == 204
        assert client.get("/api/friends").json() == {"friends": [], "incoming": [], "outgoing": []}


def test_accounts_waiting_for_deletion_are_hidden(client, db):
    with new_client() as bob:
        sign_in(bob, "bob@example.com", username="bob")
        _befriend(client, bob, "bob")
    user = db.scalar(select(User).where(User.email == "bob@example.com"))
    account_delete.schedule(db, user)
    assert client.get("/api/friends").json()["friends"] == []
    with new_client() as carl:
        sign_in(carl, "carl@example.com", username="carl")
        assert carl.post("/api/friends", json={"who": "bob"}).status_code == 404


def test_invite_link_for_a_character(client, seeded, db, anon):
    pc = _players(db, seeded.id)[0]
    r = client.post(
        f"/api/campaigns/{seeded.id}/invites/link",
        json={"role": "player", "player_id": pc.id, "email": "newbie@example.com"},
    )
    assert r.status_code == 201, r.text
    link = r.json()["link"]
    assert "/api/join/" in link and r.json()["delivery"] == "console"
    token = link.rsplit("/", 1)[1]
    listed = client.get(f"/api/campaigns/{seeded.id}/invites").json()
    assert [i["kind"] for i in listed] == ["link"] and "link" not in listed[0]
    # anyone with the link sees what it is for
    p = anon.get(f"/api/invites/link/{token}").json()
    assert p["campaign_name"] == seeded.name and p["player_name"] == pc.name and p["invited_by"] == "dm"
    # accepting needs a finished account
    assert anon.post(f"/api/invites/link/{token}/accept", json={}).status_code == 401
    with new_client() as newbie:
        sign_in(newbie, "newbie@example.com")
        r = newbie.post(f"/api/invites/link/{token}/accept", json={})
        assert r.status_code == 200, r.text
        assert r.json()["link"] == f"/c/{seeded.id}/p/{pc.id}/sheet"
        assert newbie.get(f"/api/campaigns/{seeded.id}/players/{pc.id}/sheet").status_code in (200, 404)
    # used once, then gone
    assert anon.get(f"/api/invites/link/{token}").status_code == 404
    assert client.get(f"/api/campaigns/{seeded.id}/invites").json() == []
    members = client.get(f"/api/campaigns/{seeded.id}/members").json()
    assert any(m["player_id"] == pc.id and m["email"] == "newbie@example.com" for m in members)
    assert client.get("/api/notifications").json()["items"][0]["text"].startswith("newbie accepted your invite")


def test_invite_link_lets_them_choose_a_free_character(client, seeded, db):
    pcs = _players(db, seeded.id)
    r = client.post(f"/api/campaigns/{seeded.id}/invites/link", json={"role": "player"})
    token = r.json()["link"].rsplit("/", 1)[1]
    with new_client() as p:
        sign_in(p, "pat@example.com")
        prev = p.get(f"/api/invites/link/{token}").json()
        assert prev["choose_character"] and len(prev["free_characters"]) == len(pcs)
        assert p.post(f"/api/invites/link/{token}/accept", json={}).status_code == 422
        r = p.post(f"/api/invites/link/{token}/accept", json={"player_id": pcs[1].id})
        assert r.status_code == 200 and r.json()["link"].endswith(f"/p/{pcs[1].id}/sheet")


def test_dm_invite_link_and_cancel(client, seeded):
    make_admin()
    r = client.post(f"/api/campaigns/{seeded.id}/invites/link", json={"role": "dm"})
    token = r.json()["link"].rsplit("/", 1)[1]
    iid = r.json()["id"]
    assert client.delete(f"/api/campaigns/{seeded.id}/invites/{iid}").status_code == 204
    with new_client() as p:
        sign_in(p, "codm@example.com")
        assert p.post(f"/api/invites/link/{token}/accept", json={}).status_code == 404
    r = client.post(f"/api/campaigns/{seeded.id}/invites/link", json={"role": "dm"})
    token = r.json()["link"].rsplit("/", 1)[1]
    with new_client() as p:
        sign_in(p, "codm@example.com")
        assert p.post(f"/api/invites/link/{token}/accept", json={}).json()["link"] == f"/c/{seeded.id}/dm"


def test_invite_link_opens_sign_up_when_signups_are_closed(client, seeded, anon, monkeypatch):
    make_admin()
    monkeypatch.setenv("ALLOW_SIGNUPS", "false")
    assert anon.post("/api/auth/request-link", json={"identifier": "late@example.com"}).status_code == 403
    token = (
        client.post(f"/api/campaigns/{seeded.id}/invites/link", json={"role": "dm"}).json()["link"].rsplit("/", 1)[1]
    )
    r = anon.post("/api/auth/request-link", json={"identifier": "late@example.com", "invite": token})
    assert r.status_code == 202 and r.json()["new_account"] is True


def test_invite_from_friends_list(client, seeded, db):
    pc = _players(db, seeded.id)[0]
    with new_client() as bob, new_client() as eve:
        me_bob = sign_in(bob, "bob@example.com", username="bob")
        me_eve = sign_in(eve, "eve@example.com", username="eve")
        # only friends can be invited
        r = client.post(f"/api/campaigns/{seeded.id}/invites/friend", json={"user_id": me_eve["id"], "role": "dm"})
        assert r.status_code == 404
        _befriend(client, bob, "bob")
        r = client.post(
            f"/api/campaigns/{seeded.id}/invites/friend",
            json={"user_id": me_bob["id"], "role": "player", "player_id": pc.id},
        )
        assert r.status_code == 201, r.text
        assert r.json()["invitee"]["username"] == "bob"
        mine = bob.get("/api/invites").json()
        assert len(mine) == 1 and mine[0]["player_name"] == pc.name
        assert bob.get("/api/notifications").json()["items"][0]["kind"] == "invited"
        # someone else can't accept it
        assert eve.post(f"/api/invites/{mine[0]['id']}/accept", json={}).status_code == 404
        r = bob.post(f"/api/invites/{mine[0]['id']}/accept", json={})
        assert r.status_code == 200 and bob.get("/api/invites").json() == []
        assert any(c["id"] == seeded.id for c in bob.get("/api/auth/me").json()["campaigns"])
        # already in: no second invite
        r = client.post(f"/api/campaigns/{seeded.id}/invites/friend", json={"user_id": me_bob["id"], "role": "dm"})
        assert r.status_code == 409


def test_decline_friend_invite_and_taken_character(client, seeded, db):
    pcs = _players(db, seeded.id)
    with new_client() as bob, new_client() as eve:
        me_bob = sign_in(bob, "bob@example.com", username="bob")
        me_eve = sign_in(eve, "eve@example.com", username="eve")
        _befriend(client, bob, "bob")
        _befriend(client, eve, "eve")
        body = {"role": "player", "player_id": pcs[0].id}
        client.post(f"/api/campaigns/{seeded.id}/invites/friend", json={**body, "user_id": me_bob["id"]})
        client.post(f"/api/campaigns/{seeded.id}/invites/friend", json={**body, "user_id": me_eve["id"]})
        iid = bob.get("/api/invites").json()[0]["id"]
        assert bob.post(f"/api/invites/{iid}/accept", json={}).status_code == 200
        iid = eve.get("/api/invites").json()[0]["id"]
        assert eve.post(f"/api/invites/{iid}/accept", json={}).status_code == 409
        assert eve.delete(f"/api/invites/{iid}").status_code == 204
        assert eve.get("/api/invites").json() == []


def test_players_cannot_manage_invites(client, seeded, db):
    pc = _players(db, seeded.id)[0]
    token = (
        client.post(f"/api/campaigns/{seeded.id}/invites/link", json={"role": "player", "player_id": pc.id})
        .json()["link"]
        .rsplit("/", 1)[1]
    )
    with new_client() as p:
        sign_in(p, "pat@example.com")
        p.post(f"/api/invites/link/{token}/accept", json={})
        assert p.get(f"/api/campaigns/{seeded.id}/invites").status_code == 403
        assert p.post(f"/api/campaigns/{seeded.id}/invites/link", json={"role": "dm"}).status_code == 403


def test_group_link_and_dm_status(client, seeded, anon, db):
    make_admin()
    base = f"/api/campaigns/{seeded.id}"
    create = base + "/invites/link"
    assert client.post(create, json={"role": "dm", "reusable": True}).status_code == 422
    data = {"role": "player", "reusable": True}
    link = client.post(create, json=data).json()
    url = "/api/invites/link/" + link["link"].split("/")[-1]
    assert anon.get(url).json()["free_characters"] == []
    assert anon.post(url + "/accept", json={}).status_code == 401
    pc = _players(db, seeded.id)[0]
    with new_client() as one, new_client() as two:
        for person, email in [(one, "first@example.com"), (two, "second@example.com")]:
            sign_in(person, email)
            assert person.post(url + "/accept", json={"player_id": pc.id}).json()["link"] == "/campaigns"
            assert person.post(url + "/accept", json={}).status_code == 409
            row = person.get("/api/campaigns?previews=true").json()[0]
            assert row["role"] == "player" and not row["player_id"] and not row["characters"]
            assert "notes" not in row
        members = client.get(base + "/members").json()
        mid = next(m["id"] for m in members if m["email"] == "first@example.com")
        path = f"{base}/members/{mid}"
        assert one.patch(path, json={"dm": True}).status_code == 403
        assert client.patch(path, json={"dm": True, "player_id": pc.id}).json()["role"] == "dm"
        assert one.get(base).status_code == 200
        assert client.patch(path, json={"dm": False, "player_id": pc.id}).json()["player_id"] == pc.id
        assert one.get(base).status_code == 403
        assert one.get(f"{base}/as-player/{pc.id}/sheet").status_code == 200
    new = client.post(create, json=data).json()
    assert anon.get(url).status_code == 404
    assert client.delete(f"{base}/invites/{new['id']}").status_code == 204
    assert anon.get("/api/invites/link/" + new["link"].split("/")[-1]).status_code == 404
