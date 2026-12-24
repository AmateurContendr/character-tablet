"""Account roles (app/services/roles.py): only an Admin can add new DMs, and only the server tool makes Admins."""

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


def test_an_account_without_the_dm_role_cannot_get_a_campaign(db, client, seeded):
    archive = client.get(f"/api/campaigns/{seeded.id}/file").content
    backup = client.get("/api/account/export").content
    key = client.post(f"/api/campaigns/{seeded.id}/recovery-key").json()["key"]
    with new_client() as c:
        me = sign_in(c, "player@example.com", dm=False)
        assert me["may_dm"] is False and me["is_admin"] is False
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
        # Once an Admin makes them a DM, all of it opens up; the refused key still works.
        _make_admin(db, "dm@example.com")
        assert client.patch(f"/api/admin/accounts/{me['id']}", json={"dm": True}).status_code == 200
        assert c.get("/api/auth/me").json()["may_dm"] is True
        assert c.post("/api/campaigns", json={"name": "Mine"}).status_code == 201
        assert c.post("/api/auth/recover-campaign", json={"key": key}).status_code == 200


def test_only_an_admin_can_add_a_new_dm_to_a_campaign(db, client, seeded):
    cid = seeded.id
    with new_client() as c, new_client() as c2:
        pal = sign_in(c, "pal@example.com", dm=False)
        sign_in(c2, "veteran@example.com")
        pid = client.get(f"/api/campaigns/{cid}/players").json()[0]["id"]
        m = client.post(
            f"/api/campaigns/{cid}/members", json={"email": "pal@example.com", "role": "player", "player_id": pid}
        ).json()
        assert m["may_dm"] is False
        r = client.post(f"/api/campaigns/{cid}/members", json={"email": "pal@example.com", "role": "dm"})
        assert r.status_code == 403
        assert client.patch(f"/api/campaigns/{cid}/members/{m['id']}", json={"dm": True}).status_code == 403
        assert client.post(f"/api/campaigns/{cid}/invites/link", json={"role": "dm"}).status_code == 403
        fid = client.post("/api/friends", json={"who": "pal"}).json()["id"]
        assert c.post(f"/api/friends/{fid}/accept").status_code == 200
        # Someone who is a DM already isn't a new DM: any DM can add them.
        r = client.post(f"/api/campaigns/{cid}/members", json={"email": "veteran@example.com", "role": "dm"})
        assert r.status_code == 201
        assert client.patch(f"/api/campaigns/{cid}/members/{m['id']}", json={"dm": False}).status_code == 200
        # An Admin can add a new one, and that account then has the DM role.
        _make_admin(db, "dm@example.com")
        assert client.patch(f"/api/campaigns/{cid}/members/{m['id']}", json={"dm": True}).status_code == 200
        assert _user(db, "pal@example.com").is_dm
        assert pal["id"] in {a["user_id"] for a in client.get("/api/admin/accounts").json() if a["is_dm"]}


def test_dm_invites_are_checked_when_sent_and_when_accepted(db, client, seeded):
    cid = seeded.id
    with new_client() as c:
        pal = sign_in(c, "pal@example.com", dm=False)
        fid = client.post("/api/friends", json={"who": "pal"}).json()["id"]
        c.post(f"/api/friends/{fid}/accept")
        invite = {"role": "dm", "user_id": pal["id"]}
        assert client.post(f"/api/campaigns/{cid}/invites/friend", json=invite).status_code == 403
        _make_admin(db, "dm@example.com")
        assert client.post(f"/api/campaigns/{cid}/invites/friend", json=invite).status_code == 201
        link = client.post(f"/api/campaigns/{cid}/invites/link", json={"role": "dm"}).json()["link"]
        token = link.rsplit("/", 1)[1]
        # The inviter stops being an Admin before it is accepted.
        assert accounts.main(["remove-admin", "dm"]) == 0
        iid = c.get("/api/invites").json()[0]["id"]
        assert c.post(f"/api/invites/{iid}/accept", json={}).status_code == 403
        assert c.post(f"/api/invites/link/{token}/accept", json={}).status_code == 403
        assert db.scalar(select(CampaignInvite.id).where(CampaignInvite.id == iid))  # still there to use later
        assert not _user(db, "pal@example.com").is_dm
        _make_admin(db, "dm@example.com")
        assert c.post(f"/api/invites/link/{token}/accept", json={}).status_code == 200
        assert _user(db, "pal@example.com").is_dm


def test_the_admin_page_is_for_admins_and_cannot_make_admins(db, client):
    with new_client() as c:
        pal = sign_in(c, "pal@example.com", dm=False)
        assert client.get("/api/admin/accounts").status_code == 403  # a DM isn't an Admin
        assert client.patch(f"/api/admin/accounts/{pal['id']}", json={"dm": True}).status_code == 403
        assert new_client().get("/api/admin/accounts").status_code == 401
        _make_admin(db, "dm@example.com")
        rows = client.get("/api/admin/accounts").json()
        assert {r["username"] for r in rows} == {"dm", "pal"}
        assert "example.com" not in str(rows)  # no email addresses
        client.patch(f"/api/admin/accounts/{pal['id']}", json={"dm": True, "is_admin": True, "admin": True})
        assert _user(db, "pal@example.com").is_dm and not _user(db, "pal@example.com").is_admin
        assert "made you a DM" in c.get("/api/notifications").text
        me = client.get("/api/auth/me").json()
        assert client.patch(f"/api/admin/accounts/{me['id']}", json={"dm": False}).status_code == 409
        # Taking the role away stops new campaigns and leaves the ones they run.
        mine = c.post("/api/campaigns", json={"name": "Kept"}).json()["id"]
        client.patch(f"/api/admin/accounts/{pal['id']}", json={"dm": False})
        assert c.post("/api/campaigns", json={"name": "New"}).status_code == 403
        assert c.get(f"/api/campaigns/{mine}/players").status_code == 200


def test_campaigns_without_a_dm_go_to_the_first_admin_not_the_first_visitor(db):
    from app.seed import seed

    cid = seed(db).id
    db.commit()
    with new_client() as c:
        assert sign_in(c, "visitor@example.com", dm=False)["campaigns"] == []
        sign_in(c, "owner@example.com", dm=False)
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
    assert not _user(db, "dm@example.com").is_admin and _user(db, "dm@example.com").is_dm


def test_an_update_keeps_everyone_who_runs_a_campaign_a_dm(tmp_path):
    from app.db import Base, make_engine
    from app.migrate import add_missing_columns

    engine = make_engine(f"sqlite:///{tmp_path / 'old.db'}")
    Base.metadata.create_all(engine)
    with Session(engine) as s:
        s.add_all([Campaign(id=1, name="Old"), User(id=1, email="dm@x.org"), User(id=2, email="player@x.org")])
        s.flush()
        s.add_all([Membership(campaign_id=1, user_id=i, role=r) for i, r in ((1, "dm"), (2, "player"))])
        s.commit()
    with engine.begin() as conn:  # as it was before the roles
        for col in ("is_admin", "is_dm"):
            conn.execute(text(f"ALTER TABLE users DROP COLUMN {col}"))
    assert {"users.is_admin", "users.is_dm"} <= set(add_missing_columns(engine))
    with engine.connect() as conn:
        assert conn.execute(text("SELECT is_admin, is_dm FROM users ORDER BY id")).all() == [(0, 1), (0, 0)]
