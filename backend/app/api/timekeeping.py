"""Calendar and Travel add-on endpoints (app.services.timekeeping).

`dm_router` needs the DM of the campaign; `player_router` needs that player's membership (or the DM previewing) and
the add-on switched on and shown to players. Players see the date and the journey log, nothing to change.
"""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.api.deps import campaign_or_404
from app.auth.deps import require_dm, require_player_view
from app.db import get_session
from app.domain.calendar import CalendarError
from app.services import addons, bastions
from app.services import timekeeping as tk

dm_router = APIRouter(prefix="/api/campaigns/{cid}", dependencies=[Depends(require_dm)])
player_router = APIRouter(prefix="/api/campaigns/{cid}/as-player/{pid}", dependencies=[Depends(require_player_view)])
DB = Depends(get_session)


def _year() -> int:
    return datetime.now(UTC).year


def _commit(db: Session) -> None:
    db.commit()


def _calendar_or_409(db: Session, cid: int):
    a = addons.enabled_addon(db, cid, tk.CALENDAR)
    cfg = (a.settings or {}).get("calendar")
    if not cfg:
        raise HTTPException(409, "Choose a calendar first")
    return a, cfg


# ---- Calendar ------------------------------------------------------------------------------------------------


@dm_router.get(f"/addons/{tk.CALENDAR}")
def calendar(cid: int, db: Session = DB):
    campaign_or_404(db, cid)
    a = addons.enabled_addon(db, cid, tk.CALENDAR)
    return tk.calendar_view(a.settings or {}, _year())


@dm_router.put(f"/addons/{tk.CALENDAR}")
def choose_calendar(cid: int, body: tk.CalendarChoice, db: Session = DB):
    a = addons.enabled_addon(db, cid, tk.CALENDAR)
    try:
        cfg = tk.choose(body, _year())
    except CalendarError as e:
        raise HTTPException(422, str(e)) from e
    old = (a.settings or {}).get("calendar")
    if old:
        cfg = tk.keep_events(old, cfg)
    addons.set_settings(a, calendar=cfg)
    bastions.anchor_schedule(db, cid, cfg)
    _commit(db)
    return tk.calendar_view(a.settings, _year())


@dm_router.put(f"/addons/{tk.CALENDAR}/date")
def set_date(cid: int, body: tk.DateIn, db: Session = DB):
    a, cfg = _calendar_or_409(db, cid)
    bastions.anchor_schedule(db, cid, cfg)
    try:
        addons.set_settings(a, calendar=tk.set_date(cfg, body))
    except CalendarError as e:
        raise HTTPException(422, str(e)) from e
    _commit(db)
    return tk.calendar_view(a.settings, _year())


@dm_router.post(f"/addons/{tk.CALENDAR}/advance")
def advance(cid: int, body: tk.AdvanceIn, db: Session = DB):
    a, cfg = _calendar_or_409(db, cid)
    bastions.anchor_schedule(db, cid, cfg)
    addons.set_settings(a, calendar=tk.advance(cfg, body.days))
    _commit(db)
    return tk.calendar_view(a.settings, _year())


@dm_router.post(f"/addons/{tk.CALENDAR}/events", status_code=201)
def add_event(cid: int, body: tk.EventIn, db: Session = DB):
    a, cfg = _calendar_or_409(db, cid)
    try:
        addons.set_settings(a, calendar=tk.add_event(cfg, body))
    except CalendarError as e:
        raise HTTPException(422, str(e)) from e
    _commit(db)
    return tk.calendar_view(a.settings, _year())


@dm_router.delete(f"/addons/{tk.CALENDAR}/events/{{event_id}}")
def remove_event(cid: int, event_id: str, db: Session = DB):
    a, cfg = _calendar_or_409(db, cid)
    try:
        addons.set_settings(a, calendar=tk.remove_event(cfg, event_id))
    except CalendarError as e:
        raise HTTPException(404, str(e)) from e
    _commit(db)
    return tk.calendar_view(a.settings, _year())


@player_router.get(f"/addons/{tk.CALENDAR}")
def player_calendar(cid: int, pid: int, db: Session = DB):
    a = addons.enabled_addon(db, cid, tk.CALENDAR, for_player=True)
    return tk.calendar_view(a.settings or {}, None, for_player=True)


# ---- Travel --------------------------------------------------------------------------------------------------


def _travel_view(db: Session, cid: int, settings: dict) -> dict:
    out = tk.travel_view(settings)
    cal = addons.get_addon(db, cid, tk.CALENDAR)
    cfg = (cal.settings or {}).get("calendar") if cal and cal.enabled else None
    out["calendar"] = tk.calendar_view(cal.settings or {}, None, for_player=True)["today"] if cfg else None
    return out


@dm_router.get(f"/addons/{tk.TRAVEL}")
def travel(cid: int, db: Session = DB):
    a = addons.enabled_addon(db, cid, tk.TRAVEL)
    return _travel_view(db, cid, a.settings or {})


@dm_router.post(f"/addons/{tk.TRAVEL}/plan")
def plan(cid: int, body: tk.PlanIn, db: Session = DB):
    """How long the distance takes at each pace."""
    addons.enabled_addon(db, cid, tk.TRAVEL)
    return tk.plans(body.miles)


@dm_router.post(f"/addons/{tk.TRAVEL}/trips", status_code=201)
def set_out(cid: int, body: tk.TripIn, db: Session = DB):
    """Log a journey and, if the Calendar add-on is on and has a calendar, move the date on by its days."""
    a = addons.enabled_addon(db, cid, tk.TRAVEL)
    cal = addons.get_addon(db, cid, tk.CALENDAR)
    cfg = (cal.settings or {}).get("calendar") if cal and cal.enabled else None
    try:
        trip, moved = tk.new_trip(body, cfg)
    except CalendarError as e:
        raise HTTPException(422, str(e)) from e
    addons.set_settings(a, trips=[trip, *((a.settings or {}).get("trips") or [])][: tk.MAX_TRIPS])
    if moved is not None and cal is not None:
        bastions.anchor_schedule(db, cid, cfg)
        addons.set_settings(cal, calendar=moved)
    _commit(db)
    return _travel_view(db, cid, a.settings)


@dm_router.delete(f"/addons/{tk.TRAVEL}/trips/{{tid}}")
def delete_trip(cid: int, tid: str, db: Session = DB):
    """Remove a journey from the log (the calendar date stays as it is)."""
    a = addons.enabled_addon(db, cid, tk.TRAVEL)
    addons.set_settings(a, trips=[t for t in (a.settings or {}).get("trips") or [] if t.get("id") != tid])
    _commit(db)
    return _travel_view(db, cid, a.settings)


@player_router.get(f"/addons/{tk.TRAVEL}")
def player_travel(cid: int, pid: int, db: Session = DB):
    a = addons.enabled_addon(db, cid, tk.TRAVEL, for_player=True)
    out = _travel_view(db, cid, a.settings or {})
    cal = addons.get_addon(db, cid, tk.CALENDAR)
    if not (cal and cal.enabled and cal.visible_to_players):
        out["calendar"] = None
        out["trips"] = [{**t, "set_out": None, "arrived": None} for t in out["trips"]]
    return out
