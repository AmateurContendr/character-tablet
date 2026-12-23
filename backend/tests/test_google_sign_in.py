"""Sign in with Google: hidden unless set up on an address Google accepts, the state check, and account linking.
Google itself is never called: the code exchange is replaced with a fake ID token."""

import base64
import json
import time
from urllib.parse import parse_qs, urlsplit

import pytest

from app.auth import google
from app.models import User
from tests.conftest import new_client, sign_in

CLIENT_ID = "test-client.apps.googleusercontent.com"


def _id_token(claims: dict) -> str:
    body = base64.urlsafe_b64encode(json.dumps(claims).encode()).rstrip(b"=").decode()
    return f"e30.{body}.sig"


@pytest.fixture()
def google_on(monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", CLIENT_ID)
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "secret")
    who: dict = {"sub": "g-1", "email": "player@gmail.com", "email_verified": True}
    seen: dict = {}

    def fake_exchange(base, code, verifier):
        seen.update(base=base, code=code, verifier=verifier)
        claims = {"iss": "https://accounts.google.com", "aud": CLIENT_ID, "exp": time.time() + 600, **who}
        claims["nonce"] = seen["nonce"]
        return {"id_token": _id_token(claims)}

    monkeypatch.setattr(google, "exchange_code", fake_exchange)
    return who, seen


def _round_trip(c, seen, invite: str | None = None, tamper_state: bool = False, remember: bool = True):
    params = {"remember": remember, **({"invite": invite} if invite else {})}
    r = c.get("/api/auth/google/start", params=params, follow_redirects=False)
    assert r.status_code == 303, r.text
    q = parse_qs(urlsplit(r.headers["location"]).query)
    assert q["client_id"] == [CLIENT_ID] and q["code_challenge_method"] == ["S256"]
    assert q["redirect_uri"] == ["http://localhost:5173/api/auth/google/callback"]
    assert "client_secret" not in q
    seen["nonce"] = q["nonce"][0]
    state = "wrong" if tamper_state else q["state"][0]
    return c.get("/api/auth/google/callback", params={"code": "abc", "state": state}, follow_redirects=False)


def test_hidden_until_set_up(anon):
    assert anon.get("/api/auth/config").json()["google"] is False
    assert anon.get("/api/auth/google/start", follow_redirects=False).status_code == 404


def test_hidden_on_a_plain_http_ip_address(google_on, monkeypatch, anon):
    monkeypatch.setenv("PUBLIC_URL", "http://192.168.1.20:8000")
    assert anon.get("/api/auth/config").json()["google"] is False
    monkeypatch.setenv("PUBLIC_URL", "https://tablet.example.com")
    assert anon.get("/api/auth/config").json()["google"] is True


def test_new_account_then_same_account_again(google_on, anon, db):
    who, seen = google_on
    with new_client() as c:
        c.base_url = "http://localhost:5173"
        assert c.get("/api/auth/config").json()["google"] is True
        r = _round_trip(c, seen)
        assert r.headers["location"] == "http://localhost:5173/#/auth/google"
        assert seen["verifier"] and seen["code"] == "abc"
        me = c.get("/api/auth/me").json()
        assert me["email"] == "player@gmail.com" and me["needs_username"] is True
        c.post("/api/auth/username", json={"username": "gplayer"})
    # The account's email changes; the Google account still finds it.
    db.query(User).filter_by(email="player@gmail.com").update({"email": "elsewhere@example.com"})
    db.commit()
    with new_client() as c:
        c.base_url = "http://localhost:5173"
        _round_trip(c, seen)
        assert c.get("/api/auth/me").json()["username"] == "gplayer"


def test_links_to_existing_email_account(google_on, anon):
    who, seen = google_on
    with new_client() as c:
        sign_in(c, "player@gmail.com", "linkme")
    with new_client() as c:
        c.base_url = "http://localhost:5173"
        _round_trip(c, seen)
        assert c.get("/api/auth/me").json()["username"] == "linkme"


def test_state_mismatch_is_refused(google_on, anon):
    _, seen = google_on
    with new_client() as c:
        c.base_url = "http://localhost:5173"
        r = _round_trip(c, seen, tamper_state=True)
        assert r.headers["location"].endswith("#/auth/google?error=expired")
        assert c.get("/api/auth/me").json() is None


def test_non_gmail_address_without_workspace_is_not_trusted(google_on, anon):
    who, seen = google_on
    who.update(sub="g-2", email="someone@example.com")
    with new_client() as c:
        c.base_url = "http://localhost:5173"
        assert _round_trip(c, seen).headers["location"].endswith("error=unverified")
    who.update(hd="example.com")  # a Google Workspace address: Google vouches for it
    with new_client() as c:
        c.base_url = "http://localhost:5173"
        _round_trip(c, seen)
        assert c.get("/api/auth/me").json()["email"] == "someone@example.com"


def test_closed_signups(google_on, monkeypatch, anon):
    _, seen = google_on
    monkeypatch.setenv("ALLOW_SIGNUPS", "false")
    with new_client() as c:
        c.base_url = "http://localhost:5173"
        assert _round_trip(c, seen).headers["location"].endswith("error=closed")


def test_email_owned_by_a_different_google_account(google_on, anon, db):
    who, seen = google_on
    with new_client() as c:
        c.base_url = "http://localhost:5173"
        _round_trip(c, seen)
    who.update(sub="g-other")
    with new_client() as c:
        c.base_url = "http://localhost:5173"
        assert _round_trip(c, seen).headers["location"].endswith("error=linked_other")


def test_setup_state_explains_a_hidden_button(google_on, monkeypatch, anon):
    anon.base_url = "http://localhost:5173"
    assert anon.get("/api/auth/config").json()["google_setup"] == "ready"
    monkeypatch.setenv("PUBLIC_URL", "http://192.168.1.20:8000")
    assert anon.get("/api/auth/config").json()["google_setup"] == "needs_https"
    monkeypatch.delenv("GOOGLE_CLIENT_ID")
    assert anon.get("/api/auth/config").json()["google_setup"] == "off"


@pytest.mark.parametrize("remember", [True, False])
def test_remember_me_survives_the_trip_to_google(google_on, anon, remember):
    _, seen = google_on
    with new_client() as c:
        c.base_url = "http://localhost:5173"
        r = _round_trip(c, seen, remember=remember)
        session = next(h for h in r.headers.get_list("set-cookie") if h.startswith("ct_session="))
        assert ("Max-Age=2592000" in session) is remember
        assert c.get("/api/auth/me").json()["email"] == "player@gmail.com"
