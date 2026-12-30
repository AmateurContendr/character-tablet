"""The join page and the Cloudflare Access allow list (Cloudflare itself is replaced by a fake)."""

import pytest

from app.api import join
from app.models import AccessGrant
from app.services import cf_access
from tests.conftest import new_client, sign_in


def _link(client, cid) -> str:
    r = client.post(f"/api/campaigns/{cid}/invites/link", json={"role": "player", "assign_later": True})
    assert r.status_code == 201, r.text
    return r.json()["link"]


@pytest.fixture()
def cloudflare(monkeypatch):
    for k in ("CF_ACCOUNT_ID", "CF_ACCESS_LIST_ID", "CF_API_TOKEN"):
        monkeypatch.setenv(k, "x")
    calls: list = []
    listed: set = set()

    def fake_call(method, path, body=None):
        calls.append((method, path, body))
        if method == "PATCH":
            listed.update(i["value"] for i in body.get("append", []))
            listed.difference_update(body.get("remove", []))
        return {"result": [{"value": v} for v in listed]}

    monkeypatch.setattr(cf_access, "_call", fake_call)
    join._tries.clear()
    return calls, listed


@pytest.mark.parametrize("setting", [None, "", "false"])
def test_hello_is_silent_unless_the_host_said_yes(anon, monkeypatch, setting):
    monkeypatch.delenv("FRONT_PAGE_SIGN_IN", raising=False)
    if setting is not None:
        monkeypatch.setenv("FRONT_PAGE_SIGN_IN", setting)
    r = anon.get("/api/join/hello", headers={"Origin": "https://dragontablet.com"})
    assert r.status_code == 404 and "access-control-allow-origin" not in r.headers


def test_hello_tells_any_site_it_is_a_server_and_nothing_else(seeded, anon, monkeypatch):
    monkeypatch.setenv("FRONT_PAGE_SIGN_IN", "true")
    monkeypatch.delenv("FRONT_PAGE_NAME", raising=False)
    r = anon.get("/api/join/hello", headers={"Origin": "https://dragontablet.com"})
    assert r.status_code == 200 and r.json() == {"app": "dragon-tablet"}
    assert r.headers["access-control-allow-origin"] == "*"
    assert "access-control-allow-credentials" not in r.headers and "set-cookie" not in r.headers
    # Only this page: an invite can't be read from another site.
    other = anon.get("/api/join/nope", headers={"Origin": "https://dragontablet.com"})
    assert "access-control-allow-origin" not in other.headers


@pytest.mark.parametrize("name, said", [("grik", "grik"), ("", None), ("Not A Name", None), ("<b>x</b>", None)])
def test_hello_says_the_name_the_host_picked(anon, monkeypatch, name, said):
    monkeypatch.setenv("FRONT_PAGE_SIGN_IN", "true")
    monkeypatch.setenv("FRONT_PAGE_NAME", name)
    assert anon.get("/api/join/hello").json().get("name") == said


def test_new_players_are_told_the_name(client, seeded, anon, cloudflare, monkeypatch):
    token = _link(client, seeded.id).rsplit("/", 1)[1]
    email = {"email": "player@example.com"}
    assert "dragontablet.com" not in anon.post(f"/api/join/{token}", data=email).text
    monkeypatch.setenv("FRONT_PAGE_SIGN_IN", "true")
    monkeypatch.setenv("FRONT_PAGE_NAME", "grik")
    assert "type <strong>grik</strong>" in anon.post(f"/api/join/{token}", data=email).text


def test_without_cloudflare_the_link_goes_to_the_invite_page(client, seeded, anon):
    link = _link(client, seeded.id)
    assert "/api/join/" in link
    token = link.rsplit("/", 1)[1]
    r = anon.get(f"/api/join/{token}", follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"].endswith(f"/#/invite/{token}")


def test_join_adds_the_email_then_removal_takes_it_off(client, seeded, anon, db, cloudflare):
    calls, listed = cloudflare
    token = _link(client, seeded.id).rsplit("/", 1)[1]
    page = anon.get(f"/api/join/{token}")
    assert page.status_code == 200 and seeded.name in page.text and "<script" not in page.text
    bad = anon.post(f"/api/join/{token}", data={"email": "not-an-email"})
    assert bad.status_code == 422 and not listed
    ok = anon.post(f"/api/join/{token}", data={"email": " Player@Example.com "})
    assert ok.status_code == 200 and f"/api/auth/enter?to=%2Finvite%2F{token}" in ok.text
    assert listed == {"player@example.com"}
    assert db.query(AccessGrant).count() == 1
    # Again (e.g. a second device): no second Cloudflare call.
    n = len(calls)
    anon.post(f"/api/join/{token}", data={"email": "player@example.com"})
    assert len(calls) == n
    # They accept, then the DM removes them from the only campaign: off the list.
    with new_client() as p:
        sign_in(p, "player@example.com")
        assert p.post(f"/api/invites/link/{token}/accept", json={}).status_code == 200
    mid = next(
        m["id"] for m in client.get(f"/api/campaigns/{seeded.id}/members").json() if m["email"] == "player@example.com"
    )
    assert client.delete(f"/api/campaigns/{seeded.id}/members/{mid}").status_code == 204
    assert listed == set() and db.query(AccessGrant).count() == 0


def test_bad_or_used_tokens_and_rate_limit(client, seeded, anon, cloudflare):
    _, listed = cloudflare
    assert anon.get("/api/join/nope").status_code == 404
    assert anon.post("/api/join/nope", data={"email": "a@example.com"}).status_code == 404
    token = _link(client, seeded.id).rsplit("/", 1)[1]
    codes = [anon.post(f"/api/join/{token}", data={"email": f"p{i}@example.com"}).status_code for i in range(7)]
    assert codes[:5] == [200] * 5 and codes[5:] == [429, 429]
    assert len(listed) == 5


def test_wrong_origin_refused(client, seeded, anon, cloudflare, monkeypatch):
    monkeypatch.setenv("PUBLIC_URL", "https://tablet.example.com")
    token = _link(client, seeded.id).rsplit("/", 1)[1]
    r = anon.post(f"/api/join/{token}", data={"email": "a@example.com"}, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403


def test_cloudflare_failure_shows_a_retry_page(client, seeded, anon, cloudflare, monkeypatch):
    def broken(*a, **k):
        raise cf_access.AccessListError("down")

    monkeypatch.setattr(cf_access, "_call", broken)
    token = _link(client, seeded.id).rsplit("/", 1)[1]
    r = anon.post(f"/api/join/{token}", data={"email": "a@example.com"})
    assert r.status_code == 502 and "Try again" in r.text


def test_one_person_invite_lets_only_its_own_email_through(client, seeded, anon, cloudflare):
    _, listed = cloudflare
    r = client.post(
        f"/api/campaigns/{seeded.id}/invites/link",
        json={"role": "player", "assign_later": True, "email": "Invited@Example.com"},
    )
    assert r.status_code == 201, r.text
    token = r.json()["link"].rsplit("/", 1)[1]
    other = anon.post(f"/api/join/{token}", data={"email": "someone-else@example.com"})
    assert other.status_code == 403 and "another email address" in other.text and not listed
    ok = anon.post(f"/api/join/{token}", data={"email": "invited@example.com"})
    assert ok.status_code == 200 and listed == {"invited@example.com"}
