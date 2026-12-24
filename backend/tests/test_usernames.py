"""Accounts are created by choosing a user name; sign-in works with the email or the user name."""

from conftest import make_admin, new_client, sign_in


def _link(c, identifier: str):
    return c.post("/api/auth/request-link", json={"identifier": identifier})


def _redeem(c, r):
    return c.post("/api/auth/verify", json={"token": r.json()["link"].split("token=", 1)[1]}).json()


def test_new_email_creates_account_only_after_choosing_a_free_user_name(anon):
    r = _link(anon, "new.person@example.com")
    assert r.status_code == 202 and r.json()["new_account"] is True
    me = _redeem(anon, r)
    assert me["needs_username"] is True and me["username"] is None
    # Partly signed in: nothing but /api/auth works until the account has a user name.
    assert anon.get("/api/campaigns").status_code == 403
    assert anon.post("/api/auth/username", json={"username": "no spaces"}).status_code == 422
    assert anon.get("/api/auth/username-available", params={"name": "Wren"}).json() == {"available": True}
    me = anon.post("/api/auth/username", json={"username": "Wren"}).json()
    assert me["needs_username"] is False and me["username"] == "Wren"
    assert anon.get("/api/campaigns").status_code == 200

    # From now on the email and the user name (any letter case) both send a normal sign-in link to the email.
    with new_client() as c:
        r = _link(c, "NEW.person@example.com")
        assert r.json()["new_account"] is False
        r = _link(c, "wREN")
        assert r.status_code == 202 and r.json()["new_account"] is False
        assert _redeem(c, r)["email"] == "new.person@example.com"


def test_user_names_are_unique_and_unknown_names_are_refused(anon):
    sign_in(anon, "first@example.com", username="Bramble")
    with new_client() as c:
        me = _redeem(c, _link(c, "second@example.com"))
        assert me["needs_username"]
        assert c.get("/api/auth/username-available", params={"name": "bramble"}).json() == {"available": False}
        r = c.post("/api/auth/username", json={"username": "BRAMBLE"})
        assert r.status_code == 409 and "taken" in r.json()["detail"]
    r = _link(anon, "nobody-by-that-name")
    assert r.status_code == 404 and "create one" in r.json()["detail"]
    assert _link(anon, "not@an@email").status_code == 422


def test_members_list_user_names_and_can_be_added_by_user_name(client, seeded):
    with new_client() as c:
        sign_in(c, "codm@example.com", username="CoDM_Ash")
    r = client.post(f"/api/campaigns/{seeded.id}/members", json={"email": "codm_ash", "role": "dm"})
    assert r.status_code == 201, r.text
    members = client.get(f"/api/campaigns/{seeded.id}/members").json()
    dms = sorted(m["username"] for m in members if m["role"] == "dm")
    assert dms == ["CoDM_Ash", "dm"]
    r = client.post(f"/api/campaigns/{seeded.id}/members", json={"email": "ghost", "role": "dm"})
    assert r.status_code == 404


def test_invited_email_still_creates_its_account(client, seeded):
    make_admin()
    client.post(f"/api/campaigns/{seeded.id}/members", json={"email": "invited@example.com", "role": "dm"})
    with new_client() as c:
        r = _link(c, "invited@example.com")
        assert r.json()["new_account"] is True
        me = _redeem(c, r)
        assert me["needs_username"] and me["campaigns"][0]["role"] == "dm"


def test_existing_database_gains_user_name_columns_and_unique_index(tmp_path):
    import sqlalchemy as sa

    from app.migrate import add_missing_columns

    eng = sa.create_engine(f"sqlite:///{tmp_path / 'old.db'}")
    with eng.begin() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE users (id INTEGER PRIMARY KEY, email VARCHAR(320) UNIQUE, display_name VARCHAR(120),"
            " created_at DATETIME, last_login_at DATETIME)"
        )
        conn.exec_driver_sql("INSERT INTO users (email, display_name) VALUES ('old@example.com', 'old')")
    added = add_missing_columns(eng)
    assert {"users.username", "users.username_key"} <= set(added)
    assert any(ix["name"] == "ix_users_username_key" and ix["unique"] for ix in sa.inspect(eng).get_indexes("users"))
    assert add_missing_columns(eng) == []
