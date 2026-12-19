"""Campaign files that carry their coin history, their Calendar (named days and events) and the content packs they
run on. The fixture is original placeholder text written for these tests (no published content)."""

import copy

from app.srd import catalog
from tests.conftest import new_client, sign_in
from tests.test_compendium import pack_dir  # noqa: F401  (fixture)

PACK = {
    "name": "Brindle Setting",
    "description": "Test pack",
    "calendars": [
        {
            "name": "River Reckoning",
            "default_year": 300,
            "year_label": "RR",
            "months": [{"name": "Thaw", "days": 20}, {"name": "Flood", "days": 20}],
            "holidays": [{"month": 2, "day": 5, "name": "Boat Day"}],
        }
    ],
}

CAMPAIGN = {
    "format": "character-tablet-campaign/1",
    "campaign": {"name": "Lanterns of Brindle", "description": "", "notes": ""},
    "players": [{"name": "Oska", "coins": {"gp": 12, "sp": 3}}, {"name": "Brask", "coins": {"gp": 5}}],
    "party_fund_coins": {"gp": 2},
    "ledger": [
        {"date": "2025-05-30", "to": "Oska", "coins": {"gp": 20, "sp": 3}, "reason": "Ledger check"},
        {"date": "2025-06-28", "from": "Oska", "to": "Brask", "coins": {"gp": 4}, "reason": "Paid back"},
        {"date": "2025-06-28T18:00:00", "from": "Oska", "to": "party fund", "coins": {"gp": 2}},
    ],
    "calendar": {
        "kind": "pack",
        "name": "River Reckoning",
        "source": "Brindle Setting",
        "year_label": "RR",
        "months": [{"name": "Thaw", "days": 20}, {"name": "Flood", "days": 20}],
        "holidays": [{"month": 2, "day": 5, "name": "Boat Day"}],
        "date": {"year": 301, "month": 2, "day": 7},
        "events": [
            {"year": 301, "month": 2, "day": 6, "title": "Left Brindle"},
            {"year": 301, "month": 1, "day": 3, "title": "Secret meeting", "hidden": True},
        ],
    },
    "packs": [PACK],
    "uses_packs": ["Not Installed Anywhere"],
}


def _ledger(client, cid):
    return client.get(f"/api/campaigns/{cid}/transactions").json()


def test_coin_history_calendar_and_bundled_pack_import(pack_dir):  # noqa: F811
    with new_client() as dm:
        sign_in(dm, "dm@example.com")
        r = dm.post("/api/campaigns/import", json=CAMPAIGN)
        assert r.status_code in (200, 201), r.text
        cid = r.json()["id"]

        # The bundled pack is installed on the account and the campaign runs on it; unknown names are skipped.
        rows = dm.get(f"/api/campaigns/{cid}/packs").json()["packs"]
        assert [p["key"] for p in rows if p["used"]] == ["pack-brindle-setting"]
        assert any(c["name"] == "River Reckoning" for c in catalog.packs().calendars)

        # Coin balances: the history, then only the difference to the file's balances.
        players = {p["name"]: p for p in dm.get(f"/api/campaigns/{cid}/players").json()}
        oska = dm.get(f"/api/creatures/{players['Oska']['id']}").json()
        brask = dm.get(f"/api/creatures/{players['Brask']['id']}").json()
        assert oska["wallet"]["gp"] == 12 and oska["wallet"]["sp"] == 3
        assert brask["wallet"]["gp"] == 5
        rows = _ledger(dm, cid)
        dated = [t for t in rows if t["reason"] in ("Ledger check", "Paid back")]
        assert {t["timestamp"][:10] for t in dated} == {"2025-05-30", "2025-06-28"}
        # Oska: 20 - 4 - 2 = 14 gp, the file says 12: one "Imported" entry takes 2 gp; Brask gets 1 gp more.
        imported = [t for t in rows if t["reason"] == "Imported"]
        assert len(imported) == 2

        # The calendar add-on is on, with its date, named days and events.
        cal = dm.get(f"/api/campaigns/{cid}/addons/calendar").json()
        assert cal["today"]["label"] == "7 Flood, 301 RR"
        assert cal["calendar"]["holidays"] == [{"month": 2, "day": 5, "name": "Boat Day"}]
        assert [e["title"] for e in cal["events"]] == ["Secret meeting", "Left Brindle"]

        # Exporting carries all of it, and the export imports again to the same state.
        out = dm.get(f"/api/campaigns/{cid}/export").json()
        assert out["calendar"]["date"] == {"year": 301, "month": 2, "day": 7}
        assert len(out["calendar"]["events"]) == 2 and out["calendar"]["holidays"][0]["name"] == "Boat Day"
        assert [p["name"] for p in out["packs"]] == ["Brindle Setting"]
        assert any(e["reason"] == "Paid back" and e["from"] == "Oska" and e["to"] == "Brask" for e in out["ledger"])
        again = dm.post("/api/campaigns/import", json=out)
        assert again.status_code in (200, 201), again.text
        cid2 = again.json()["id"]
        players2 = {p["name"]: p for p in dm.get(f"/api/campaigns/{cid2}/players").json()}
        assert dm.get(f"/api/creatures/{players2['Oska']['id']}").json()["wallet"]["gp"] == 12
        assert len(_ledger(dm, cid2)) == len(_ledger(dm, cid))  # the history already ends on the balances
        assert dm.get(f"/api/campaigns/{cid2}/addons/calendar").json()["today"]["label"] == "7 Flood, 301 RR"


def test_bad_ledger_or_calendar_imports_nothing_and_writes_no_pack(pack_dir):  # noqa: F811
    with new_client() as dm:
        sign_in(dm, "dm@example.com")
        before = len(dm.get("/api/campaigns").json())
        bad = copy.deepcopy(CAMPAIGN)
        bad["ledger"].append({"date": "2025-07-01", "from": "Brask", "to": "world", "coins": {"gp": 500}})
        r = dm.post("/api/campaigns/import", json=bad)
        assert r.status_code == 422 and "ledger entry 4" in r.text
        bad = copy.deepcopy(CAMPAIGN)
        bad["calendar"]["events"][0]["day"] = 40
        assert dm.post("/api/campaigns/import", json=bad).status_code == 422
        bad = copy.deepcopy(CAMPAIGN)
        bad["ledger"][0]["date"] = "last Tuesday"
        assert dm.post("/api/campaigns/import", json=bad).status_code == 422
        assert len(dm.get("/api/campaigns").json()) == before
        assert not list(pack_dir.glob("*.json"))


def test_installed_pack_is_kept_and_holidays_must_fit(pack_dir):  # noqa: F811
    with new_client() as dm:
        sign_in(dm, "dm@example.com")
        mine = copy.deepcopy(PACK)
        mine["description"] = "My newer copy"
        assert dm.post("/api/compendium/packs", json=mine).status_code in (200, 201)
        assert dm.post("/api/campaigns/import", json=CAMPAIGN).status_code in (200, 201)
        src = catalog.packs().sources["pack-brindle-setting"][1]
        assert src.description == "My newer copy"  # the account's own copy wasn't replaced
        broken = copy.deepcopy(PACK)
        broken["name"] = "Broken"
        broken["calendars"][0]["holidays"] = [{"month": 1, "day": 25, "name": "Too late"}]
        assert dm.post("/api/compendium/packs", json=broken).status_code == 422


def test_calendar_events_by_hand_and_players_never_see_hidden(db):
    from app.models import Membership

    dm, pl = new_client(), new_client()
    with dm, pl:
        sign_in(dm, "dm@example.com")
        me = sign_in(pl, "wren@example.com")
        cid = dm.post("/api/campaigns", json={"name": "Fen Road"}).json()["id"]
        wren = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Wren"}).json()["id"]
        db.add(Membership(campaign_id=cid, user_id=me["id"], role="player", player_id=wren))
        db.commit()
        url = f"/api/campaigns/{cid}/addons/calendar"
        dm.patch(url, json={"enabled": True, "visible_to_players": True})
        months = [{"name": "Thaw", "days": 30}, {"name": "Sow", "days": 31}]
        dm.put(url, json={"kind": "custom", "months": months, "year": 5})
        assert dm.post(f"{url}/events", json={"year": 5, "month": 2, "day": 32, "title": "x"}).status_code == 422
        view = dm.post(f"{url}/events", json={"year": 5, "month": 1, "day": 2, "title": "Fair"}).json()
        view = dm.post(f"{url}/events", json={"year": 5, "month": 1, "day": 3, "title": "Plot", "hidden": True}).json()
        assert [e["title"] for e in view["events"]] == ["Fair", "Plot"]
        seen = pl.get(f"/api/campaigns/{cid}/as-player/{wren}/addons/calendar").json()
        assert [e["title"] for e in seen["events"]] == ["Fair"]
        assert pl.post(f"{url}/events", json={"year": 5, "month": 1, "day": 2, "title": "Mine"}).status_code in (
            403,
            404,
        )
        # Changing the calendar keeps the events that still fit.
        view = dm.put(url, json={"kind": "custom", "months": [{"name": "Only", "days": 2}], "year": 5}).json()
        assert [e["title"] for e in view["events"]] == ["Fair"]
        fair = view["events"][0]["id"]
        assert dm.delete(f"{url}/events/{fair}").json()["events"] == []
        assert dm.delete(f"{url}/events/{fair}").status_code == 404


def test_switched_off_pack_is_not_overwritten_by_an_import(pack_dir):  # noqa: F811
    with new_client() as dm:
        sign_in(dm, "dm@example.com")
        assert dm.post("/api/campaigns/import", json=CAMPAIGN).status_code in (200, 201)
        key = "pack-brindle-setting"
        assert dm.patch(f"/api/compendium/installations/{key}", json={"disabled": True}).status_code == 204
        changed = copy.deepcopy(CAMPAIGN)
        changed["packs"][0]["description"] = "Changed copy in the file"
        r = dm.post("/api/campaigns/import", json=changed)
        assert r.status_code in (200, 201), r.text
        # The account's own copy stays as it was, and stays switched off; the campaign still runs on it.
        pack = next(p for p in dm.get("/api/compendium/packs").json()["packs"] if p["key"] == key)
        assert pack["description"] == "Test pack" and pack["disabled"] is True
        rows = dm.get(f"/api/campaigns/{r.json()['id']}/packs").json()["packs"]
        assert [p["key"] for p in rows if p["used"]] == [key]
