"""Roles (app/services/roles.py): Admins choose who can create campaigns; each has one DM, who picks its Co-DMs."""

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app import accounts
from app.models import Campaign, CampaignInvite, Membership, User
from tests.conftest import new_client, sign_in


def _user(db, email: str) -> User:
    db.expire_all()
    return db.scalar(select(User).where(User.email == email))


def _make_admin(db, email: str) -> None:
    assert accounts.main(["admin", email]) == 0
    assert _user(db, email).is_admin


def test_an_account_that_cannot_create_campaigns_cannot_get_one(db, client, seeded):
    archive = client.get(f"/api/campaigns/{seeded.id}/file").content
    backup = client.get("/api/account/export").content
    key = client.post(f"/api/campaigns/{seeded.id}/recovery-key").json()["key"]
    with new_client() as c:
        me = sign_in(c, "player@example.com", creator=False)
        assert me["can_create"] is False and me["is_admin"] is False
        tries = [
            c.post("/api/campaigns", json={"name": "Mine"}),
            c.post("/api/campaigns/demo-pack"),
            c.post("/api/campaigns/import", json={"campaign": {"name": "Mine"}}),
            c.post("/api/account/import-campaign", files={"file": ("a.tablet", archive)}),
            c.post("/api/account/import-file", files={"file": ("a.tablet", archive)}),
            c.post("/api/account/import", files={"file": ("a.tabletbackup", backup)}),
            c.post("/api/auth/recover-campaign", json={"key": key}),
        ]
        assert [r.status_code for r in tries] == [403] * len(tries), [r.text for r in tries]
        assert "Admin" in tries[0].json()["detail"]
        assert c.get("/api/campaigns").json() == []
        # Once an Admin lets them, all of it opens up; the refused key still works.
        _make_admin(db, "dm@example.com")
        assert client.patch(f"/api/admin/accounts/{me['id']}", json={"can_create": True}).status_code == 200
        assert c.get("/api/auth/me").json()["can_create"] is True
        assert c.post("/api/campaigns", json={"name": "Mine"}).status_code == 201
        assert c.post("/api/auth/recover-campaign", json={"key": key}).status_code == 200


def _member(client, cid: int, email: str) -> dict:
    return next(m for m in client.get(f"/api/campaigns/{cid}/members").json() if m["email"] == email)


def test_the_dm_adds_co_dms_who_manage_players_but_not_co_dms(db, client, seeded):
    cid = seeded.id
    base = f"/api/campaigns/{cid}"
    with new_client() as co, new_client() as pal:
        sign_in(co, "co@example.com", creator=False)  # being a Co-DM takes no permission
        sign_in(pal, "pal@example.com", creator=False)
        r = client.post(f"{base}/members", json={"email": "co@example.com", "role": "dm"})
        assert r.status_code == 201 and r.json()["co_dm"] is True
        assert co.post("/api/campaigns", json={"name": "Mine"}).status_code == 403  # and gives none
        assert not _user(db, "co@example.com").can_create
        # A Co-DM manages the campaign and its players.
        assert co.patch(base, json={"description": "By the Co-DM"}).status_code == 200
        pid = co.get(f"{base}/players").json()[0]["id"]
        player = {"email": "pal@example.com", "role": "player", "player_id": pid}
        assert co.post(f"{base}/members", json=player).status_code == 201
        assert co.post(f"{base}/invites/link", json={"role": "player", "player_id": None}).status_code == 201
        mid = _member(co, cid, "pal@example.com")["id"]
        assert co.patch(f"{base}/members/{mid}", json={"dm": False, "player_id": None}).status_code == 200
        assert co.delete(f"{base}/members/{mid}").status_code == 204
        co.post(f"{base}/members", json=player)
        mid = _member(co, cid, "pal@example.com")["id"]
        # But adds or removes no Co-DMs, and can't touch the DM, delete the campaign or make its recovery key.
        client.post(f"{base}/members", json={"email": "co2@example.com", "role": "dm"})
        co2, main = _member(co, cid, "co2@example.com")["id"], _member(co, cid, "dm@example.com")["id"]
        invite = client.post(f"{base}/invites/link", json={"role": "dm"}).json()["id"]
        name = co.get(base).json()["name"]
        tries = [
            co.patch(f"{base}/members/{mid}", json={"dm": True}),
            co.post(f"{base}/members", json={"email": "pal@example.com", "role": "dm"}),
            co.post(f"{base}/invites/link", json={"role": "dm"}),
            co.delete(f"{base}/invites/{invite}"),
            co.patch(f"{base}/members/{co2}", json={"dm": False}),
            co.post(f"{base}/members", json={**player, "email": "co2@example.com"}),
            co.delete(f"{base}/members/{co2}"),
            co.patch(f"{base}/members/{main}", json={"dm": False}),
            co.request("DELETE", base, json={"name": name}),
            co.post(f"{base}/recovery-key"),
        ]
        assert [r.status_code for r in tries] == [403] * len(tries), [r.text for r in tries]
        assert co.delete(f"{base}/members/{main}").status_code == 409
        assert pal.get(f"{base}/members").status_code == 403
        # The DM removes a Co-DM, one can leave by themselves, and the DM can't.
        assert client.delete(f"{base}/members/{co2}").status_code == 204
        assert co.delete(f"{base}/members/{_member(co, cid, 'co@example.com')['id']}").status_code == 204
        assert client.delete(f"{base}/members/{main}").status_code == 409


def test_co_dm_invites_come_from_the_dm(db, client, seeded):
    base = f"/api/campaigns/{seeded.id}"
    with new_client() as co, new_client() as pal:
        co_id = sign_in(co, "co@example.com", creator=False)["id"]
        pal_id = sign_in(pal, "pal@example.com", creator=False)["id"]
        for c, who in ((client, "pal"), (client, "co"), (co, "pal")):
            fid = c.post("/api/friends", json={"who": who}).json()["id"]
            (pal if who == "pal" else co).post(f"/api/friends/{fid}/accept")
        assert client.post(f"{base}/invites/friend", json={"role": "dm", "user_id": co_id}).status_code == 201
        iid = co.get("/api/invites").json()[0]["id"]
        assert co.post(f"/api/invites/{iid}/accept", json={}).status_code == 200
        assert _member(client, seeded.id, "co@example.com")["co_dm"] is True
        # A Co-DM can't invite one, or replace the DM's Co-DM invite with a player's.
        assert co.post(f"{base}/invites/friend", json={"role": "dm", "user_id": pal_id}).status_code == 403
        assert client.post(f"{base}/invites/friend", json={"role": "dm", "user_id": pal_id}).status_code == 201
        assert co.post(f"{base}/invites/friend", json={"role": "player", "user_id": pal_id}).status_code == 403
        # An invite from someone who isn't the DM any more doesn't work.
        db.query(CampaignInvite).update({"invited_by": co_id})
        db.commit()
        iid = pal.get("/api/invites").json()[0]["id"]
        assert pal.post(f"/api/invites/{iid}/accept", json={}).status_code == 403


def test_a_campaign_always_has_one_dm(db, client, seeded):
    from app.services import account_delete

    cid = seeded.id

    def dms() -> dict:
        db.expire_all()
        rows = db.execute(
            select(User.email, Membership.co_dm).join(Membership, Membership.user_id == User.id).where(
                Membership.campaign_id == cid, Membership.role == "dm")
        )
        return {email: co for email, co in rows}

    with new_client() as c:
        sign_in(c, "new@example.com")
        key = client.post(f"/api/campaigns/{cid}/recovery-key").json()["key"]
        assert c.post("/api/auth/recover-campaign", json={"key": key}).status_code == 200
        assert dms() == {"dm@example.com": True, "new@example.com": False}
    # The DM's account goes: the Co-DM takes over and the campaign stays.
    account_delete.delete_account(db, _user(db, "new@example.com"))
    assert dms() == {"dm@example.com": False}


def test_the_admin_page_is_for_admins_and_cannot_make_admins(db, client):
    with new_client() as c:
        pal = sign_in(c, "pal@example.com", creator=False)
        assert client.get("/api/admin/accounts").status_code == 403  # running a campaign isn't enough
        assert client.patch(f"/api/admin/accounts/{pal['id']}", json={"can_create": True}).status_code == 403
        assert new_client().get("/api/admin/accounts").status_code == 401
        _make_admin(db, "dm@example.com")
        rows = client.get("/api/admin/accounts").json()
        assert {r["username"] for r in rows} == {"dm", "pal"}
        assert "example.com" not in str(rows)  # no email addresses
        client.patch(f"/api/admin/accounts/{pal['id']}", json={"can_create": True, "is_admin": True})
        assert _user(db, "pal@example.com").can_create and not _user(db, "pal@example.com").is_admin
        assert "lets you create campaigns" in c.get("/api/notifications").text
        me = client.get("/api/auth/me").json()
        assert client.patch(f"/api/admin/accounts/{me['id']}", json={"can_create": False}).status_code == 409
        # Taking it away stops new campaigns and leaves the ones they run.
        mine = c.post("/api/campaigns", json={"name": "Kept"}).json()["id"]
        client.patch(f"/api/admin/accounts/{pal['id']}", json={"can_create": False})
        assert c.post("/api/campaigns", json={"name": "New"}).status_code == 403
        assert c.get(f"/api/campaigns/{mine}/players").status_code == 200


def test_campaigns_without_a_dm_go_to_the_first_admin_not_the_first_visitor(db):
    from app.seed import seed

    cid = seed(db).id
    db.commit()
    with new_client() as c:
        assert sign_in(c, "visitor@example.com", creator=False)["campaigns"] == []
        sign_in(c, "owner@example.com", creator=False)
        _make_admin(db, "owner@example.com")
        assert [x["id"] for x in c.get("/api/auth/me").json()["campaigns"]] == [cid]


def test_server_tool_makes_and_removes_admins(db, client, monkeypatch, capsys):
    assert accounts.main(["admin", "nobody@example.com"]) == 1
    assert accounts.main(["list"]) == 0
    assert "No account is an Admin yet" in capsys.readouterr().out
    uid = _user(db, "dm@example.com").id
    answers = iter([str(uid), "a", ""])
    monkeypatch.setattr("builtins.input", lambda _prompt="": next(answers))
    assert accounts.main([]) == 0
    assert "[Admin]" in capsys.readouterr().out and _user(db, "dm@example.com").is_admin
    assert accounts.main(["remove-admin", "DM@example.com"]) == 0
    assert not _user(db, "dm@example.com").is_admin and _user(db, "dm@example.com").can_create


def test_an_update_keeps_dms_and_gives_each_campaign_one(tmp_path):
    from app.db import Base, make_engine
    from app.migrate import add_missing_columns

    engine = make_engine(f"sqlite:///{tmp_path / 'old.db'}")
    Base.metadata.create_all(engine)
    with Session(engine) as s:
        s.add_all([Campaign(id=1, name="Old"), User(id=1, email="dm@x.org"), User(id=2, email="player@x.org"),
                   User(id=3, email="second@x.org")])
        s.flush()
        s.add_all([Membership(campaign_id=1, user_id=i, role=r) for i, r in ((2, "player"), (1, "dm"), (3, "dm"))])
        s.commit()
    with engine.begin() as conn:  # as it was before the roles
        for col in ("is_admin", "is_dm"):
            conn.execute(text(f"ALTER TABLE users DROP COLUMN {col}"))
        conn.execute(text("ALTER TABLE memberships DROP COLUMN co_dm"))
    assert {"users.is_admin", "users.is_dm"} <= set(add_missing_columns(engine))
    with engine.connect() as conn:
        assert conn.execute(text("SELECT is_admin, is_dm FROM users ORDER BY id")).all() == [(0, 1), (0, 0), (0, 1)]
        rows = conn.execute(text("SELECT user_id, co_dm FROM memberships ORDER BY user_id")).all()
        assert rows == [(1, 0), (2, 0), (3, 1)]
