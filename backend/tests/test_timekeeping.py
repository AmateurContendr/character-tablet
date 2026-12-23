"""Calendar and Travel add-ons. Original placeholder names only."""

import json
from datetime import UTC, datetime

import pytest

from app.domain import calendar as cal
from app.models import Membership
from app.srd import catalog
from tests.conftest import new_client, sign_in

GREG = cal.Calendar(cal.GREGORIAN_MONTHS, gregorian=True)


def test_gregorian_leap_years_and_weekdays():
    assert cal.month_lengths(GREG, 2024)[1] == 29 and cal.month_lengths(GREG, 2023)[1] == 28
    assert cal.month_lengths(GREG, 1900)[1] == 28 and cal.month_lengths(GREG, 2000)[1] == 29
    assert cal.add_days(GREG, cal.Date(2024, 2, 28), 1) == cal.Date(2024, 2, 29)
    assert cal.add_days(GREG, cal.Date(2023, 12, 31), 1) == cal.Date(2024, 1, 1)
    assert cal.add_days(GREG, cal.Date(2024, 1, 1), -1) == cal.Date(2023, 12, 31)
    # Checked against Python's own calendar.
    for d in (cal.Date(2026, 1, 1), cal.Date(1999, 12, 31), cal.Date(2024, 2, 29)):
        assert cal.weekday(GREG, d) == cal.WEEKDAYS[datetime(d.year, d.month, d.day).weekday()]


def test_custom_calendar_rolls_over_months_and_years():
    c = cal.Calendar((("Thaw", 30), ("Feast", 1), ("Sow", 30)))
    assert cal.add_days(c, cal.Date(1, 1, 30), 1) == cal.Date(1, 2, 1)
    assert cal.add_days(c, cal.Date(1, 3, 30), 1) == cal.Date(2, 1, 1)
    assert cal.add_days(c, cal.Date(0, 1, 1), -1) == cal.Date(-1, 3, 30)
    assert cal.add_days(c, cal.Date(5, 1, 1), 61 * 3) == cal.Date(8, 1, 1)
    assert cal.days_between(c, cal.Date(5, 1, 1), cal.Date(8, 1, 1)) == 183
    with pytest.raises(cal.CalendarError):
        cal.check(c, cal.Date(1, 2, 2))
    assert cal.weekday(c, cal.Date(1, 1, 1)) is None


def test_travel_paces_come_from_the_srd_table():
    paces = {p.name: p for p in catalog.travel_paces()}
    assert (paces["Normal"].miles_per_hour, paces["Normal"].miles_per_day) == (3, 24)
    assert "Stealth" in paces["Fast"].effect


def _setup(db):
    dm, pl = new_client(), new_client()
    dm.__enter__()
    pl.__enter__()
    sign_in(dm, "dm@example.com")
    me = sign_in(pl, "wren@example.com")
    cid = dm.post("/api/campaigns", json={"name": "Fen Road"}).json()["id"]
    wren = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Wren"}).json()["id"]
    db.add(Membership(campaign_id=cid, user_id=me["id"], role="player", player_id=wren))
    db.commit()
    return dm, pl, cid, wren


def test_calendar_choices_defaults_and_moving_the_date(db):
    dm, pl, cid, wren = _setup(db)
    url = f"/api/campaigns/{cid}/addons/calendar"
    try:
        assert dm.get(url).status_code == 404  # not switched on
        dm.patch(f"/api/campaigns/{cid}/addons/calendar", json={"enabled": True})
        view = dm.get(url).json()
        assert view["calendar"] is None and view["presets"][0]["key"] == "real"
        assert dm.post(f"{url}/advance", json={"days": 1}).status_code == 409

        # The real calendar defaults to this year, on 1 January.
        view = dm.put(url, json={"kind": "real"}).json()
        year = datetime.now(UTC).year
        assert view["today"]["year"] == year and (view["today"]["month"], view["today"]["day"]) == (1, 1)
        assert view["today"]["label"].endswith(f"1 January {year}")

        # A custom calendar: month names optional, each with its own day count; the year is entered.
        months = [{"name": "Thaw", "days": 30}, {"name": "", "days": 1}, {"name": "Sow", "days": 31}]
        view = dm.put(url, json={"kind": "custom", "name": "Fen", "months": months, "year": 412, "year_label": "FR"})
        view = view.json()
        assert [m["name"] for m in view["calendar"]["months"]] == ["Thaw", "Month 2", "Sow"]
        assert view["calendar"]["days_in_year"] == 62 and view["today"]["label"] == "1 Thaw, 412 FR"
        view = dm.post(f"{url}/advance", json={"days": 31}).json()
        assert view["today"]["label"] == "1 Sow, 412 FR"
        assert dm.put(f"{url}/date", json={"year": 413, "month": 2, "day": 2}).status_code == 422
        view = dm.put(f"{url}/date", json={"year": 413, "month": 3, "day": 31}).json()
        assert view["today"]["label"] == "31 Sow, 413 FR"
        assert dm.put(url, json={"kind": "custom", "months": []}).status_code == 422
        assert dm.put(url, json={"kind": "pack", "pack_key": "pack-nope_x"}).status_code == 422

        # Players see the date once the DM shows the add-on to them, and never the presets.
        p_url = f"/api/campaigns/{cid}/as-player/{wren}/addons/calendar"
        assert pl.get(p_url).status_code == 404
        dm.patch(f"/api/campaigns/{cid}/addons/calendar", json={"visible_to_players": True})
        seen = pl.get(p_url).json()
        assert seen["today"]["label"] == "31 Sow, 413 FR" and "presets" not in seen
        assert pl.put(url, json={"kind": "real"}).status_code in (403, 404)
    finally:
        dm.__exit__(None, None, None)
        pl.__exit__(None, None, None)


def test_pack_calendar_starts_on_its_default_year(db, tmp_path, monkeypatch):
    from app.content import packs

    (tmp_path / "mine.json").write_text(
        json.dumps(
            {
                "name": "My World",
                "calendars": [
                    {
                        "name": "Reckoning",
                        "default_year": 900,
                        "year_label": "AR",
                        "months": [{"name": "Firstmonth", "days": 20}, {"name": "Lastmonth", "days": 20}],
                    }
                ],
            }
        ),  # fmt: skip
        encoding="utf-8",
    )
    monkeypatch.setattr(packs, "PACKS_DIR", tmp_path)
    catalog.reload_packs()
    dm, pl, cid, wren = _setup(db)
    url = f"/api/campaigns/{cid}/addons/calendar"
    try:
        dm.patch(f"/api/campaigns/{cid}/addons/calendar", json={"enabled": True})
        p = next(x for x in dm.get(url).json()["presets"] if x["kind"] == "pack")
        assert p["name"] == "Reckoning" and p["source"] == "My World" and p["default_year"] == 900
        view = dm.put(url, json={"kind": "pack", "pack_key": p["key"]}).json()
        assert view["today"]["label"] == "1 Firstmonth, 900 AR"
        view = dm.put(url, json={"kind": "pack", "pack_key": p["key"], "year": 950}).json()
        assert view["today"]["year"] == 950
    finally:
        dm.__exit__(None, None, None)
        pl.__exit__(None, None, None)
        monkeypatch.undo()
        catalog.reload_packs()


@pytest.mark.usefixtures("coming_soon_ready")
def test_travel_times_log_and_calendar(db):
    dm, pl, cid, wren = _setup(db)
    base = f"/api/campaigns/{cid}/addons"
    try:
        dm.patch(f"{base}/travel", json={"enabled": True, "visible_to_players": True})
        plans = {p["pace"]: p for p in dm.post(f"{base}/travel/plan", json={"miles": 50}).json()}
        # Normal: 24 miles a day, 3 an hour: 2 days and 2 miles, which take 1 hour.
        assert (plans["Normal"]["days"], plans["Normal"]["hours"], plans["Normal"]["calendar_days"]) == (2, 1, 3)
        assert (plans["Fast"]["days"], plans["Fast"]["hours"]) == (1, 5)
        assert plans["Slow"]["days"] == 2 and plans["Slow"]["hours"] == 7

        # Without a calendar the journey is logged with no dates.
        view = dm.post(
            f"{base}/travel/trips", json={"origin": "Mill", "destination": "Ford", "miles": 24, "pace": "Normal"}
        )
        assert view.status_code == 201 and view.json()["trips"][0]["set_out"] is None
        assert dm.post(f"{base}/travel/trips", json={"miles": 5, "pace": "Sprint"}).status_code == 422

        dm.patch(f"{base}/calendar", json={"enabled": True, "visible_to_players": True})
        dm.put(f"{base}/calendar", json={"kind": "custom", "months": [{"name": "Thaw", "days": 30}], "year": 3})
        view = dm.post(f"{base}/travel/trips", json={"destination": "Tor", "miles": 50, "pace": "Normal"}).json()
        trip = view["trips"][0]
        assert trip["set_out"] == "1 Thaw, 3" and trip["arrived"] == "4 Thaw, 3"
        assert view["calendar"]["label"] == "4 Thaw, 3"
        # Not moving the calendar.
        view = dm.post(f"{base}/travel/trips", json={"miles": 10, "pace": "Slow", "advance_calendar": False}).json()
        assert view["trips"][0]["arrived"] is None and view["calendar"]["label"] == "4 Thaw, 3"

        seen = pl.get(f"/api/campaigns/{cid}/as-player/{wren}/addons/travel").json()
        assert [t["destination"] for t in seen["trips"]][:2] == ["", "Tor"]
        dm.delete(f"{base}/travel/trips/{trip['id']}")
        assert all(t["id"] != trip["id"] for t in dm.get(f"{base}/travel").json()["trips"])
        # Players can't log journeys.
        assert pl.post(f"{base}/travel/trips", json={"miles": 3, "pace": "Normal"}).status_code in (403, 404)
    finally:
        dm.__exit__(None, None, None)
        pl.__exit__(None, None, None)
