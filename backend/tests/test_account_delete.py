"""Deleting an account: from Account settings (after 10 days), and by the server's owner with `app.accounts`."""

from datetime import UTC, datetime, timedelta

from conftest import DM_EMAIL, new_client, sign_in
from sqlalchemy import select

from app.models import AuthSession, Campaign, Membership, Player, User
from app.services import account_delete


def _expire_wait(db, uid):
    u = db.get(User, uid)
    u.delete_after = datetime.now(UTC) - timedelta(minutes=1)
    db.commit()


def _player_id(db, cid):
    return db.scalars(select(Player.id).where(Player.campaign_id == cid)).first()


def test_delete_my_account_removes_only_campaigns_it_alone_runs(client, seeded, db):
    other = client.post("/api/campaigns", json={"name": "Shared table"}).json()
    pid = _player_id(db, seeded.id)
    with new_client() as c:
        me = sign_in(c, "oops@exampel.com", username="Oops")
        mine = c.post("/api/campaigns", json={"name": "Typo campaign"}).json()
        # A co-DM of "Shared table" and a player in the seeded campaign.
        client.post(f"/api/campaigns/{other['id']}/members", json={"email": "Oops", "role": "dm"})
        client.post(f"/api/campaigns/{seeded.id}/members", json={"email": "Oops", "role": "player", "player_id": pid})
        plan = c.get("/api/account/delete-plan").json()
        assert [x["name"] for x in plan["campaigns_deleted"]] == ["Typo campaign"]
        assert [x["name"] for x in plan["campaigns_left"]] == ["Shared table"]
        assert [x["id"] for x in plan["characters_kept"]] == [pid]

        assert c.post("/api/account/delete", json={"confirm": "wrong"}).status_code == 422
        assert db.get(User, me["id"]) is not None
        r = c.post("/api/account/delete", json={"confirm": " oops "})
        assert r.status_code == 200, r.text
        assert r.json()["grace_days"] == 10
        assert c.get("/api/auth/me").json() is None  # signed out
    db.expire_all()
    # Kept for 10 days, signed out on every device, campaigns untouched.
    assert db.get(User, me["id"]).delete_after is not None
    assert not db.scalars(select(AuthSession).where(AuthSession.user_id == me["id"])).all()
    assert account_delete.purge_due(db) == 0 and db.get(Campaign, mine["id"]) is not None
    _expire_wait(db, me["id"])
    assert account_delete.purge_due(db) == 1
    db.expire_all()
    assert db.get(User, me["id"]) is None
    assert db.get(Campaign, mine["id"]) is None
    assert db.get(Campaign, other["id"]) is not None and db.get(Campaign, seeded.id) is not None
    assert db.get(Player, pid) is not None  # the character stays with the DM
    assert not db.scalars(select(Membership).where(Membership.user_id == me["id"])).all()
    # The DM is untouched and can still use both campaigns.
    names = {x["name"] for x in client.get("/api/auth/me").json()["campaigns"]}
    assert {"Shared table", seeded.name} <= names


def test_signing_in_during_the_ten_days_keeps_the_account(db, client):
    with new_client() as c:
        me = sign_in(c, "back@example.com", username="Back")
        c.post("/api/campaigns", json={"name": "Still mine"})
        assert c.post("/api/account/delete", json={"confirm": "Back"}).status_code == 200
        link = c.post("/api/auth/request-link", json={"identifier": "back@example.com"}).json()["link"]
        r = c.post("/api/auth/verify", json={"token": link.split("token=", 1)[1]}).json()
        assert r["reactivated"] is True and r["username"] == "Back"
        assert [x["name"] for x in r["campaigns"]] == ["Still mine"]
    db.expire_all()
    assert db.get(User, me["id"]).delete_after is None
    assert account_delete.purge_due(db) == 0


def test_a_sign_in_request_finishes_overdue_deletions(db, client):
    with new_client() as c:
        me = sign_in(c, "late@example.com", username="Late")
        c.post("/api/account/delete", json={"confirm": "late"})
    db.expire_all()
    _expire_wait(db, me["id"])
    with new_client() as c:
        assert c.post("/api/auth/request-link", json={"identifier": "late@example.com"}).json()["new_account"] is True
    db.expire_all()
    fresh = db.scalar(select(User).where(User.email == "late@example.com"))
    assert fresh.username is None  # the old account is gone; this is a brand-new, unfinished one


def test_delete_needs_sign_in_and_the_app_header(anon, client):
    assert anon.post("/api/account/delete", json={"confirm": "dm"}).status_code == 401
    from fastapi.testclient import TestClient

    from app.main import app

    bare = TestClient(app, cookies=client.cookies)
    assert bare.post("/api/account/delete", json={"confirm": "dm"}).status_code == 403


def test_server_tool_lists_and_deletes_accounts(db, client, monkeypatch, capsys):
    from app import accounts

    with new_client() as c:
        wrong = sign_in(c, "wrong@exampel.com", username="Wrong")
    answers = iter([str(wrong["id"]), "X", "no", f"#{wrong['id']}", "x", "DELETE", ""])
    monkeypatch.setattr("builtins.input", lambda _prompt="": next(answers))
    assert accounts.main([]) == 0
    out = capsys.readouterr().out
    assert "wrong@exampel.com" in out and "Kept. Nothing was deleted." in out and "Deleted." in out
    db.expire_all()
    assert db.get(User, wrong["id"]) is None
    assert db.scalar(select(User).where(User.email == DM_EMAIL)) is not None


def test_server_tool_makes_a_sign_in_link_when_sign_ups_are_off(db, client, monkeypatch, capsys):
    from app import accounts

    monkeypatch.setenv("ALLOW_SIGNUPS", "false")
    monkeypatch.setenv("PUBLIC_URL", "https://tablet.example.com")
    assert accounts.main(["link", "not-an-email"]) == 1
    capsys.readouterr()
    assert accounts.main(["link", "Owner@Example.com"]) == 0
    link = capsys.readouterr().out.strip()
    assert link.startswith("https://tablet.example.com/#/auth/verify?token=")
    r = client.post("/api/auth/verify", json={"token": link.split("token=")[1]})
    assert r.status_code == 200 and r.json()["email"] == "owner@example.com"
