"""Sending stones add-on. Original placeholder names only."""

import pytest

from app.models import Membership
from app.srd import catalog
from tests.conftest import new_client, sign_in


def test_word_limit_comes_from_the_srd_sending_spell():
    assert catalog.sending_word_limit() == 25


def _setup(db):
    dm, wren_c, oswin_c = new_client(), new_client(), new_client()
    for c in (dm, wren_c, oswin_c):
        c.__enter__()
    sign_in(dm, "dm@example.com")
    me = sign_in(wren_c, "wren@example.com")
    me2 = sign_in(oswin_c, "oswin@example.com")
    cid = dm.post("/api/campaigns", json={"name": "Fen Road"}).json()["id"]
    wren = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Wren"}).json()["id"]
    oswin = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Oswin"}).json()["id"]
    db.add(Membership(campaign_id=cid, user_id=me["id"], role="player", player_id=wren))
    db.add(Membership(campaign_id=cid, user_id=me2["id"], role="player", player_id=oswin))
    db.commit()
    return dm, wren_c, oswin_c, cid, wren, oswin


def _close(*clients):
    for c in clients:
        c.__exit__(None, None, None)


def _inv(dm, cid, pid):
    return dm.get(f"/api/campaigns/{cid}/as-player/{pid}/sheet").json()["inventory"]["id"]


def _texts(c):
    return [n["text"] for n in c.get("/api/notifications").json()["items"]]


@pytest.mark.usefixtures("coming_soon_ready")
def test_pairs_links_daily_use_free_reply_and_dawn(db):
    dm, wren_c, oswin_c, cid, wren, oswin = _setup(db)
    url = f"/api/campaigns/{cid}/addons/sending-stones"
    wren_url = f"/api/campaigns/{cid}/as-player/{wren}/addons/sending-stones"
    oswin_url = f"/api/campaigns/{cid}/as-player/{oswin}/addons/sending-stones"
    try:
        assert dm.get(url).status_code == 404  # not switched on
        dm.patch(f"/api/campaigns/{cid}/addons/sending-stones", json={"enabled": True})
        assert dm.get(url).json()["word_limit"] == 25

        # A new pair lands in the Vault, linked, with a Transaction for each stone.
        a_id, b_id = dm.post(f"{url}/pair", json={}).json()["ids"]
        view = dm.get(url).json()
        assert [s["place"]["kind"] for s in view["stones"]] == ["vault", "vault"]
        assert view["stones"][0]["partner"]["id"] == b_id
        log = dm.get(f"/api/campaigns/{cid}/transactions").json()
        assert sum(1 for t in log if t.get("item_name") == "Sending stone") >= 2

        # Hand one stone to each player.
        items = {s["id"]: s["item_id"] for s in view["stones"]}
        for sid, pid in ((a_id, wren), (b_id, oswin)):
            r = dm.post(f"/api/items/{items[sid]}/move", json={"to_container_id": _inv(dm, cid, pid), "quantity": 1})
            assert r.status_code == 200, r.text

        # Players see nothing until the DM shows the add-on.
        assert wren_c.get(wren_url).status_code == 404
        dm.patch(f"/api/campaigns/{cid}/addons/sending-stones", json={"visible_to_players": True})
        mine = wren_c.get(wren_url).json()
        assert [s["id"] for s in mine["stones"]] == [a_id] and mine["stones"][0]["can_send"]
        assert "partner" not in mine["stones"][0] and "place" not in mine["stones"][0]
        # A player can't touch someone else's stone.
        assert wren_c.patch(f"{wren_url}/{b_id}", json={"label": "Mine now"}).status_code == 404
        assert wren_c.post(f"{wren_url}/{b_id}/send", json={"text": "hi"}).status_code == 404
        assert wren_c.patch(f"{wren_url}/{a_id}", json={"label": "Blue stone", "note": "Warm"}).status_code == 200

        # 26 words is one too many; the DM can't send with a stone a player carries.
        assert wren_c.post(f"{wren_url}/{a_id}/send", json={"text": "word " * 26}).status_code == 422
        assert dm.post(f"{url}/{a_id}/send", json={"text": "hi"}).status_code == 409

        assert wren_c.post(f"{wren_url}/{a_id}/send", json={"text": "Meet at the  mill."}).status_code == 201
        assert any('"Meet at the mill."' in t for t in _texts(oswin_c))
        assert not any("mill" in t for t in _texts(dm))
        # Wren's stone is spent for the day; Oswin's was used by receiving but may answer once.
        assert wren_c.post(f"{wren_url}/{a_id}/send", json={"text": "Again"}).status_code == 409
        o = oswin_c.get(oswin_url).json()["stones"][0]
        assert o["used_today"] and o["free_reply"] and o["can_send"]
        assert oswin_c.post(f"{oswin_url}/{b_id}/send", json={"text": "On my way."}).status_code == 201
        assert any("an answer" in t and "On my way." in t for t in _texts(wren_c))
        # The answer earns no further free reply, so both stones are done until dawn.
        assert not wren_c.get(wren_url).json()["stones"][0]["can_send"]
        assert oswin_c.post(f"{oswin_url}/{b_id}/send", json={"text": "And more"}).status_code == 409

        msgs = wren_c.get(wren_url).json()["messages"]
        assert [(m["direction"], m["text"], m["stone"]) for m in msgs] == [
            ("received", "On my way.", "Blue stone"),
            ("sent", "Meet at the mill.", "Blue stone"),
        ]
        assert "from_name" not in msgs[0]

        # Dawn (the DM's button) gives every stone its use back.
        assert dm.post(f"{url}/dawn").status_code == 200
        assert wren_c.get(wren_url).json()["stones"][0]["can_send"]
    finally:
        _close(dm, wren_c, oswin_c)


@pytest.mark.usefixtures("coming_soon_ready")
def test_calendar_day_resets_stones_and_dm_holds_unplaced_stones(db):
    dm, wren_c, oswin_c, cid, wren, oswin = _setup(db)
    url = f"/api/campaigns/{cid}/addons/sending-stones"
    wren_url = f"/api/campaigns/{cid}/as-player/{wren}/addons/sending-stones"
    try:
        dm.patch(f"/api/campaigns/{cid}/addons/sending-stones", json={"enabled": True, "visible_to_players": True})
        dm.patch(f"/api/campaigns/{cid}/addons/calendar", json={"enabled": True})
        dm.put(f"/api/campaigns/{cid}/addons/calendar", json={"kind": "real"})

        # Two ordinary items made into stones: one at a location, one in Wren's pack.
        loc = dm.post(f"/api/campaigns/{cid}/locations", json={"name": "Old Mill"}).json()["id"]
        lamp = dm.post(f"/api/campaigns/{cid}/items", json={"name": "Grey pebble", "location_id": loc}).json()
        pebble = dm.post(
            f"/api/campaigns/{cid}/items", json={"name": "White pebble", "container_id": _inv(dm, cid, wren)}
        ).json()
        rope = dm.post(f"/api/campaigns/{cid}/items", json={"name": "Rope", "quantity": 3}).json()
        found = [i["name"] for i in dm.get(f"{url}/items", params={"q": "pebble"}).json()]
        assert sorted(found) == ["Grey pebble", "White pebble"]
        assert dm.post(url, json={"item_id": rope["id"]}).status_code == 409  # a stack, not one stone
        g = dm.post(url, json={"item_id": lamp["id"]}).json()["id"]
        w = dm.post(url, json={"item_id": pebble["id"]}).json()["id"]
        assert dm.post(url, json={"item_id": pebble["id"]}).status_code == 409

        # Unlinked stones can't send; linking lists where each one is.
        assert wren_c.post(f"{wren_url}/{w}/send", json={"text": "Hello?"}).status_code == 409
        stones = {s["id"]: s for s in dm.get(url).json()["stones"]}
        assert stones[g]["place"] == {"kind": "location", "label": "Old Mill", "player_id": None}
        assert stones[w]["place"]["kind"] == "player"
        assert dm.put(f"{url}/{g}/link", json={"partner_id": g}).status_code == 422
        assert dm.put(f"{url}/{g}/link", json={"partner_id": w}).status_code == 200
        assert dm.put(f"{url}/{w}/link", json={"partner_id": g}).status_code == 409  # already linked

        # Nobody carries the Old Mill stone, so its messages go to the DM, who can answer with it.
        assert wren_c.post(f"{wren_url}/{w}/send", json={"text": "Anyone there?"}).status_code == 201
        assert any("Anyone there?" in t and "Old Mill" in t for t in _texts(dm))
        view = dm.get(url).json()
        assert view["today"] and view["messages"][0]["when"] == view["today"]
        assert view["messages"][0]["from_name"].startswith("White pebble (Wren")
        assert dm.post(f"{url}/{g}/send", json={"text": "Only the wind."}).status_code == 201
        assert any("Only the wind." in t for t in _texts(wren_c))
        assert not wren_c.get(wren_url).json()["stones"][0]["can_send"]

        # Moving the calendar to the next day is dawn.
        dm.post(f"/api/campaigns/{cid}/addons/calendar/advance", json={"days": 1})
        assert wren_c.get(wren_url).json()["stones"][0]["can_send"]

        # The DM can spend or restore a stone's use, unlink, and unmark (the item stays).
        dm.patch(f"{url}/{w}", json={"used_today": True})
        assert not wren_c.get(wren_url).json()["stones"][0]["can_send"]
        assert dm.delete(f"{url}/{w}/link").status_code == 200
        assert dm.get(url).json()["stones"][0]["partner"] is None
        assert dm.delete(f"{url}/{g}").status_code == 200
        assert dm.get(f"/api/items/{lamp['id']}").status_code == 200

        # Deleting a stone's item removes the stone.
        assert dm.delete(f"/api/items/{pebble['id']}").status_code in (200, 204)
        assert dm.get(url).json()["stones"] == []
    finally:
        _close(dm, wren_c, oswin_c)


@pytest.mark.usefixtures("coming_soon_ready")
def test_players_never_reach_dm_routes(db):
    dm, wren_c, oswin_c, cid, wren, oswin = _setup(db)
    url = f"/api/campaigns/{cid}/addons/sending-stones"
    try:
        dm.patch(f"/api/campaigns/{cid}/addons/sending-stones", json={"enabled": True, "visible_to_players": True})
        a, b = dm.post(f"{url}/pair", json={}).json()["ids"]
        assert wren_c.get(url).status_code in (403, 404)
        assert wren_c.post(f"{url}/pair", json={}).status_code in (403, 404)
        assert wren_c.post(f"{url}/dawn").status_code in (403, 404)
        # Stones in the Vault aren't the player's, and another player's page is off limits.
        assert wren_c.get(f"/api/campaigns/{cid}/as-player/{wren}/addons/sending-stones").json()["stones"] == []
        assert wren_c.get(f"/api/campaigns/{cid}/as-player/{oswin}/addons/sending-stones").status_code in (403, 404)
    finally:
        _close(dm, wren_c, oswin_c)
