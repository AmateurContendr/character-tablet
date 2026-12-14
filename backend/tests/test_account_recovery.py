"""Changing an account's email, and getting a locked-out DM back into their campaign."""

from conftest import new_client, sign_in


def _verify(c, link: str):
    return c.post("/api/auth/verify", json={"token": link.split("token=", 1)[1]})


def test_change_email_needs_the_new_address_to_confirm(client, capsys):
    r = client.post("/api/auth/change-email", json={"email": "dm.new@example.com"})
    assert r.status_code == 202, r.text
    assert client.get("/api/auth/me").json()["email"] == "dm@example.com"  # nothing changes until confirmed
    me = _verify(client, r.json()["link"]).json()
    assert me["email"] == "dm.new@example.com" and me["email_changed"] is True and me["username"] == "dm"
    assert "now uses dm.new@example.com" in capsys.readouterr().out  # the old address is told
    with new_client() as c:
        assert (
            c.post("/api/auth/request-link", json={"identifier": "dm.new@example.com"}).json()["new_account"] is False
        )
        assert c.post("/api/auth/request-link", json={"identifier": "dm@example.com"}).json()["new_account"] is True
        # The user name keeps working and now sends the link to the new address.
        r = c.post("/api/auth/request-link", json={"identifier": "dm"})
        assert _verify(c, r.json()["link"]).json()["email"] == "dm.new@example.com"


def test_change_email_refuses_addresses_in_use_and_merges_invitations(client, seeded):
    with new_client() as c:
        sign_in(c, "taken@example.com", username="Taken")
    assert client.post("/api/auth/change-email", json={"email": "taken@example.com"}).status_code == 409
    assert client.post("/api/auth/change-email", json={"email": "DM@example.com"}).status_code == 422
    # An invitation waiting on the new address moves to this account.
    client.post(f"/api/campaigns/{seeded.id}/members", json={"email": "invite@example.com", "role": "dm"})
    r = client.post("/api/auth/change-email", json={"email": "invite@example.com"})
    me = _verify(client, r.json()["link"]).json()
    assert me["email"] == "invite@example.com"
    assert [c["role"] for c in me["campaigns"]] == ["dm"]


def test_recovery_key_lets_a_locked_out_dm_back_in_once(client, seeded):
    cid = seeded.id
    assert client.get(f"/api/campaigns/{cid}/recovery-key").json()["exists"] is False
    key = client.post(f"/api/campaigns/{cid}/recovery-key").json()["key"]
    assert client.get(f"/api/campaigns/{cid}/recovery-key").json()["exists"] is True
    assert "key" not in client.get(f"/api/campaigns/{cid}").text and key not in client.get(f"/api/campaigns/{cid}").text

    with new_client() as c:  # the DM's new account, with no access yet
        sign_in(c, "dm.again@example.com", username="DmAgain")
        assert c.get(f"/api/campaigns/{cid}/players").status_code == 404
        assert c.post(f"/api/campaigns/{cid}/recovery-key").status_code == 404  # only DMs make keys
        assert c.post("/api/auth/recover-campaign", json={"key": "WRONG-KEY-0000"}).status_code == 404
        r = c.post("/api/auth/recover-campaign", json={"key": key.lower().replace("-", " ")})
        assert r.status_code == 200 and r.json()["id"] == cid
        assert c.get(f"/api/campaigns/{cid}/players").status_code == 200
    with new_client() as c:
        sign_in(c, "someone.else@example.com", username="Else")
        assert c.post("/api/auth/recover-campaign", json={"key": key}).status_code == 404  # used up


def test_new_key_replaces_the_old_one(client, seeded):
    old = client.post(f"/api/campaigns/{seeded.id}/recovery-key").json()["key"]
    new = client.post(f"/api/campaigns/{seeded.id}/recovery-key").json()["key"]
    with new_client() as c:
        sign_in(c, "x@example.com", username="Xen")
        assert c.post("/api/auth/recover-campaign", json={"key": old}).status_code == 404
        assert c.post("/api/auth/recover-campaign", json={"key": new}).status_code == 200


def test_server_command_makes_an_email_dm(seeded, db, capsys):
    from sqlalchemy import select

    from app.models import Membership, User
    from app.recover import main

    assert main([]) == 0 and "DMs:" in capsys.readouterr().out
    assert main([str(seeded.id), "Rescue@Example.com"]) == 0
    db.expire_all()
    u = db.scalar(select(User).where(User.email == "rescue@example.com"))
    assert db.scalar(select(Membership).where(Membership.user_id == u.id)).role == "dm"
    assert main(["999", "a@example.com"]) == 1
