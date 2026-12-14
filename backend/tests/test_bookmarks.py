"""Compendium bookmarks: any kind of entry, per account, listed for the Notes Bookmarks tab."""

from tests.conftest import new_client, sign_in


def _first_key(client, kind: str) -> tuple[str, str]:
    row = client.get(f"/api/compendium/{kind}").json()[0]
    return row["key"], row["name"]


def test_bookmark_every_kind(client):
    expected = []
    for kind in ("spells", "weapons", "creatures", "potions", "conditions"):
        key, name = _first_key(client, kind)
        r = client.post("/api/compendium/bookmarks", json={"kind": kind, "key": key})
        assert r.status_code == 201, r.text
        assert r.json()["name"] == name
        # Bookmarking twice keeps one bookmark.
        client.post("/api/compendium/bookmarks", json={"kind": kind, "key": key})
        expected.append((kind, key))
    got = [(b["kind"], b["key"]) for b in client.get("/api/compendium/bookmarks").json()]
    assert sorted(got) == sorted(expected)

    kind, key = expected[0]
    assert client.delete(f"/api/compendium/bookmarks/{kind}/{key}").status_code == 204
    assert (kind, key) not in [(b["kind"], b["key"]) for b in client.get("/api/compendium/bookmarks").json()]


def test_condition_detail_and_unknown_entries(client):
    key, name = _first_key(client, "conditions")
    assert client.get(f"/api/compendium/conditions/{key}").json()["name"] == name
    assert client.get("/api/compendium/conditions/nope").status_code == 404
    assert client.post("/api/compendium/bookmarks", json={"kind": "spells", "key": "nope"}).status_code == 404
    assert client.post("/api/compendium/bookmarks", json={"kind": "maps", "key": "x"}).status_code == 422


def test_bookmarks_are_per_account(client, anon):
    key, _ = _first_key(client, "spells")
    client.post("/api/compendium/bookmarks", json={"kind": "spells", "key": key})
    assert anon.get("/api/compendium/bookmarks").status_code == 401
    with new_client() as other:
        sign_in(other, "wren@example.com")
        assert other.get("/api/compendium/bookmarks").json() == []
