"""One sign-in: accounts opened by the Cloudflare Access gate's signed note (Cloudflare is replaced by our own key)."""

import json
import time

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from app.api import join
from app.auth import access
from app.models import User
from app.services import cf_access
from tests.conftest import DM_EMAIL, new_client

TEAM, AUD = "team.cloudflareaccess.com", "aud-of-this-app"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def note(email="player@example.com", key=KEY, kid="k1", alg="RS256", **claims) -> dict:
    now = int(time.time())
    body = {"email": email, "type": "app", "aud": [AUD], "iss": f"https://{TEAM}", "iat": now, "exp": now + 3600}
    body = {k: v for k, v in {**body, **claims}.items() if v is not None}
    return {access.HEADER: jwt.encode(body, key, algorithm=alg, headers={"kid": kid})}


def fetch_keys():
    jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(KEY.public_key()))
    return {"k1": jwt.PyJWK({**jwk, "kid": "k1", "alg": "RS256"})}


@pytest.fixture()
def gate(monkeypatch):
    monkeypatch.setenv("CF_ACCESS_TEAM_DOMAIN", TEAM)
    monkeypatch.setenv("CF_ACCESS_AUD", AUD)
    monkeypatch.setenv("ALLOW_SIGNUPS", "false")
    monkeypatch.setattr(access, "_fetch_keys", fetch_keys)
    monkeypatch.setattr(access, "_keys", {})
    monkeypatch.setattr(access, "_fetched_at", float("-inf"))
    monkeypatch.setattr(access, "_tried_at", float("-inf"))


def me(c, headers):
    return c.get("/api/auth/me", headers=headers).json()


def state(c, headers):
    return c.get("/api/auth/config", headers=headers).json()["gate"]


def test_the_gate_opens_the_account_with_its_email(client, anon, gate):
    got = me(anon, note(" DM@Example.com"))
    assert got["email"] == DM_EMAIL and got["gate"] is True
    assert anon.get("/api/campaigns", headers=note(DM_EMAIL)).status_code == 200
    assert "ct_session" not in anon.cookies
    assert me(anon, {}) is None  # nothing is left behind without the gate


def test_changes_still_need_our_header(client, gate):
    with new_client() as c:
        del c.headers["X-Character-Tablet"]
        assert c.patch("/api/auth/me", json={"display_name": "x"}, headers=note(DM_EMAIL)).status_code == 403


@pytest.mark.parametrize(
    "bad",
    [
        {"key": OTHER_KEY},
        {"kid": "unknown"},
        {"aud": ["another-app"]},
        {"aud": None},
        {"iss": "https://evil.cloudflareaccess.com"},
        {"exp": int(time.time()) - 600},
        {"exp": None},
        {"type": "org"},
        {"email": None},
        {"key": "x" * 32, "alg": "HS256"},
        {"key": None, "alg": "none"},
    ],
)
def test_forged_or_foreign_notes_are_refused(client, anon, gate, bad):
    headers = note(**{"email": DM_EMAIL, **bad})
    assert me(anon, headers) is None
    assert anon.get("/api/campaigns", headers=headers).status_code == 401
    assert anon.post("/api/auth/access", json={}, headers=headers).status_code == 401
    assert state(anon, headers)["state"] == "invalid"


def test_the_gate_wins_over_a_leftover_session(client, gate):
    assert me(client, {})["email"] == DM_EMAIL  # not through the gate: the app's own session
    assert me(client, note("someone@example.com")) is None
    assert me(client, {access.HEADER: "rubbish"}) is None


def test_off_unless_both_settings_are_there(client, anon, gate, monkeypatch):
    monkeypatch.setenv("CF_ACCESS_AUD", "")
    assert me(anon, note(DM_EMAIL)) is None and state(anon, note(DM_EMAIL)) is None
    assert me(client, note("someone@example.com"))["email"] == DM_EMAIL


def test_known_keys_survive_an_outage_and_a_cold_start_says_so(client, anon, gate, monkeypatch):
    def down():
        raise OSError("down")

    monkeypatch.setattr(access, "_fetch_keys", down)
    assert state(anon, note(DM_EMAIL))["state"] == "unreachable"
    assert anon.post("/api/auth/access", json={}, headers=note(DM_EMAIL)).status_code == 503
    monkeypatch.setattr(access, "_keys", fetch_keys())
    assert me(anon, note(DM_EMAIL))["email"] == DM_EMAIL


def test_new_player_joins_with_an_invite(client, seeded, anon, gate, db):
    link = client.post(f"/api/campaigns/{seeded.id}/invites/link", json={"role": "player", "assign_later": True})
    token = link.json()["link"].rsplit("/", 1)[1]
    h = note("new@example.com")
    assert me(anon, h) is None and state(anon, h)["state"] == "closed"
    assert anon.post("/api/auth/access", json={}, headers=h).status_code == 403
    assert anon.post("/api/auth/access", json={"invite": "nope"}, headers=h).status_code == 403
    assert db.query(User).filter_by(email="new@example.com").count() == 0
    r = anon.post("/api/auth/access", json={"invite": token}, headers=h)
    assert r.status_code == 200 and r.json()["needs_username"] and r.json()["gate"]
    assert anon.post("/api/auth/username", json={"username": "newbie"}, headers=h).status_code == 200
    assert anon.post(f"/api/invites/link/{token}/accept", json={}, headers=h).status_code == 200
    assert me(anon, h)["campaigns"][0]["id"] == seeded.id


def test_the_apps_own_sign_in_is_out_of_the_way(client, anon, gate):
    h = note(DM_EMAIL)
    assert anon.post("/api/auth/request-link", json={"identifier": DM_EMAIL}, headers=h).status_code == 409
    link = anon.post("/api/auth/request-link", json={"identifier": DM_EMAIL}).json()["link"]  # on the server itself
    body = {"token": link.split("token=")[1]}
    # Someone else at the gate can't use the link to become the DM.
    assert anon.post("/api/auth/verify", json=body, headers=note("other@example.com")).status_code == 400
    assert anon.post("/api/auth/verify", json=body).status_code == 200


def test_a_deleted_account_stays_out_until_its_owner_keeps_it(client, anon, gate):
    h = note(DM_EMAIL)
    assert anon.post("/api/account/delete", json={"confirm": "dm"}, headers=h).status_code == 200
    assert me(anon, h) is None
    s = state(anon, h)
    assert s["state"] == "deleting" and s["delete_after"]
    r = anon.post("/api/auth/access", json={}, headers=h)
    assert r.json()["reactivated"] and me(anon, h)["email"] == DM_EMAIL


def test_changing_email_moves_the_gate_list_too(client, anon, gate, db, monkeypatch):
    for k in ("CF_ACCOUNT_ID", "CF_ACCESS_LIST_ID", "CF_API_TOKEN"):
        monkeypatch.setenv(k, "x")
    listed = set()
    down = [True]

    def call(method, path, body=None):
        if down[0]:
            raise cf_access.AccessListError("down")
        listed.update(i["value"] for i in (body or {}).get("append", []))
        listed.difference_update((body or {}).get("remove", []))
        return {"result": []}

    monkeypatch.setattr(cf_access, "_call", call)
    h = note(DM_EMAIL)
    link = anon.post("/api/auth/change-email", json={"email": "new@example.com"}, headers=h).json()["link"]
    body = {"token": link.split("token=")[1]}
    assert anon.post("/api/auth/verify", json=body, headers=h).status_code == 502
    assert me(anon, h)["email"] == DM_EMAIL  # nothing changed, and the link still works
    down[0] = False
    r = anon.post("/api/auth/verify", json=body, headers=h)
    assert r.json()["email_changed"] and r.json()["gate"] and "ct_session" not in anon.cookies
    assert listed == {"new@example.com"}
    assert me(anon, h) is None and me(anon, note("new@example.com"))["username"] == "dm"


def test_enter_only_leads_into_this_app(anon):
    def to(where):
        return anon.get("/api/auth/enter", params={"to": where}, follow_redirects=False).headers["location"]

    assert to("/invite/a_b-c") == "/#/invite/a_b-c"
    assert to("/auth/verify?token=a_b-c") == "/#/auth/verify?token=a_b-c"
    for bad in ("https://evil.example", "evil", "/a\r\nX: y", "/a b"):
        assert to(bad) == "/#/"


def test_join_page_sends_people_through_the_gate(client, seeded, anon, gate, monkeypatch):
    for k in ("CF_ACCOUNT_ID", "CF_ACCESS_LIST_ID", "CF_API_TOKEN"):
        monkeypatch.setenv(k, "x")
    monkeypatch.setattr(cf_access, "_call", lambda *a, **k: {"result": []})
    join._tries.clear()
    r = client.post(f"/api/campaigns/{seeded.id}/invites/link", json={"role": "player", "assign_later": True})
    token = r.json()["link"].rsplit("/", 1)[1]
    page = anon.post(f"/api/join/{token}", data={"email": "p@example.com"}).text
    assert f"/api/auth/enter?to=%2Finvite%2F{token}" in page and "create your account" not in page


def test_owner_added_by_the_setup_wizard(db, gate, anon):
    from app import accounts

    assert accounts.main(["add", "Owner@Example.com"]) == 0
    assert accounts.main(["admin", "owner@example.com"]) == 0
    got = me(anon, note("owner@example.com"))
    assert got["is_admin"] and got["needs_username"]
    assert accounts.main(["add", "nonsense"]) == 1
