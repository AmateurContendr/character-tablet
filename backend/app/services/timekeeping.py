"""The Calendar and Travel add-ons.

Calendar: the campaign's in-game date on a real-world (Gregorian) calendar, a custom calendar the DM builds (number
of months, days per month, a day count for each month), or a calendar from one of the user's content packs (their
own data, never shipped). Choosing one asks for the current year; the date starts on the first day of that year.

Travel: how long a journey takes at each pace of the SRD Travel Pace table (catalog.travel_paces()), and a log of
journeys. Setting out can move the Calendar on by the days the journey takes.
"""

from __future__ import annotations

import math
import uuid
from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator

from app.domain import calendar as cal
from app.srd import catalog

CALENDAR = "calendar"
TRAVEL = "travel"
MAX_TRIPS = 200
MAX_EVENTS = 2000


class MonthIn(BaseModel):
    name: str = Field(default="", max_length=60)
    days: int = Field(ge=1, le=400)


class CalendarChoice(BaseModel):
    """Pick a calendar. `year` defaults to the calendar's own default (the real calendar: this year); the date
    starts on day 1 of month 1."""

    kind: Literal["real", "custom", "pack"]
    year: int | None = Field(default=None, ge=-99999, le=99999)
    name: str = Field(default="", max_length=80)
    months: list[MonthIn] = Field(default=[], max_length=40)
    pack_key: str = Field(default="", max_length=200)
    year_label: str = Field(default="", max_length=20)

    @model_validator(mode="after")
    def _needs(self):
        if self.kind == "custom" and not self.months:
            raise ValueError("A custom calendar needs at least one month")
        if self.kind == "pack" and not self.pack_key:
            raise ValueError("Choose a calendar from a content pack")
        return self


class DateIn(BaseModel):
    year: int = Field(ge=-99999, le=99999)
    month: int = Field(ge=1, le=40)
    day: int = Field(ge=1, le=400)


class AdvanceIn(BaseModel):
    days: int = Field(ge=-100000, le=100000)


class EventIn(BaseModel):
    """Something that happened (or will happen) on a date of the campaign's calendar."""

    year: int = Field(ge=-99999, le=99999)
    month: int = Field(ge=1, le=40)
    day: int = Field(ge=1, le=400)
    title: str = Field(min_length=1, max_length=200)
    note: str = Field(default="", max_length=2000)
    # Players see an event unless the DM hides it.
    hidden: bool = False


class HolidayIn(BaseModel):
    month: int = Field(ge=1, le=40)
    day: int = Field(ge=1, le=400)
    name: str = Field(min_length=1, max_length=80)


class CalendarSetup(BaseModel):
    """A whole calendar as a campaign file carries it (docs/campaign-import.md): the months, the date, named days
    that come round every year, and the campaign's events."""

    kind: Literal["real", "custom", "pack"] = "custom"
    name: str = Field(default="", max_length=80)
    months: list[MonthIn] = Field(default=[], max_length=40)
    year_label: str = Field(default="", max_length=20)
    source: str = Field(default="", max_length=120)
    pack_key: str = Field(default="", max_length=200)
    date: DateIn
    holidays: list[HolidayIn] = Field(default=[], max_length=400)
    events: list[EventIn] = Field(default=[], max_length=MAX_EVENTS)


class TripIn(BaseModel):
    origin: str = Field(default="", max_length=120)
    destination: str = Field(default="", max_length=120)
    miles: float = Field(gt=0, le=100000)
    pace: str = Field(min_length=1, max_length=20)
    note: str = Field(default="", max_length=500)
    # Move the Calendar on by the days the journey takes (when the Calendar add-on is on).
    advance_calendar: bool = True


class PlanIn(BaseModel):
    miles: float = Field(gt=0, le=100000)


# ---- Calendar ------------------------------------------------------------------------------------------------


def presets(year_now: int) -> list[dict[str, Any]]:
    real = {
        "key": "real",
        "kind": "real",
        "name": "Real world (Gregorian)",
        "source": "",
        "default_year": year_now,
        "year_label": "",
        "months": [{"name": n, "days": d} for n, d in cal.GREGORIAN_MONTHS],
    }
    packs = [
        {
            "kind": "pack",
            **{k: c[k] for k in ("key", "name", "source", "default_year", "year_label", "months")},
            "holidays": c.get("holidays") or [],
        }
        for c in catalog.packs().calendars
    ]
    return [real, *packs]


def _calendar(cfg: dict[str, Any]) -> cal.Calendar:
    return cal.Calendar(tuple((m["name"], int(m["days"])) for m in cfg["months"]), cfg["kind"] == "real")


def choose(body: CalendarChoice, year_now: int) -> dict[str, Any]:
    """The calendar settings for a choice (raises CalendarError for an unknown pack calendar)."""
    if body.kind == "real":
        p = presets(year_now)[0]
        cfg = {"kind": "real", "name": p["name"], "months": p["months"], "year_label": "", "pack_key": ""}
        year = year_now if body.year is None else body.year
    elif body.kind == "pack":
        p = next((x for x in presets(year_now) if x["key"] == body.pack_key), None)
        if p is None:
            raise cal.CalendarError("That calendar isn't in your content packs")
        cfg = {
            "kind": "pack",
            "name": p["name"],
            "months": p["months"],
            "year_label": body.year_label or p["year_label"],
            "pack_key": p["key"],
            "source": p["source"],
            "holidays": p.get("holidays") or [],
        }
        year = p["default_year"] if body.year is None else body.year
    else:
        months = [{"name": m.name.strip() or f"Month {i + 1}", "days": m.days} for i, m in enumerate(body.months)]
        cfg = {
            "kind": "custom",
            "name": body.name.strip() or "Custom calendar",
            "months": months,
            "year_label": body.year_label.strip(),
            "pack_key": "",
        }
        year = 1 if body.year is None else body.year
    cfg["date"] = {"year": year, "month": 1, "day": 1}
    _calendar(cfg)  # validates the months
    return cfg


def _date(cfg: dict[str, Any]) -> cal.Date:
    d = cfg["date"]
    return cal.Date(int(d["year"]), int(d["month"]), int(d["day"]))


def label(cfg: dict[str, Any], d: cal.Date) -> str:
    c = _calendar(cfg)
    month = cfg["months"][d.month - 1]["name"]
    year = f"{d.year} {cfg['year_label']}".strip()
    wd = cal.weekday(c, d)
    return f"{wd}, {d.day} {month} {year}" if wd else f"{d.day} {month}, {year}"


def set_date(cfg: dict[str, Any], d: DateIn) -> dict[str, Any]:
    cal.check(_calendar(cfg), cal.Date(d.year, d.month, d.day))
    return {**cfg, "date": {"year": d.year, "month": d.month, "day": d.day}}


def advance(cfg: dict[str, Any], days: int) -> dict[str, Any]:
    d = cal.add_days(_calendar(cfg), _date(cfg), days)
    return {**cfg, "date": {"year": d.year, "month": d.month, "day": d.day}}


def _check_day(cfg: dict[str, Any], year: int, month: int, day: int, what: str) -> None:
    try:
        cal.check(_calendar(cfg), cal.Date(year, month, day))
    except cal.CalendarError as e:
        raise cal.CalendarError(f"{what}: {e}") from None


def _check_holiday(cfg: dict[str, Any], h: dict[str, Any]) -> None:
    months = cfg["months"]
    if h["month"] > len(months) or h["day"] > int(months[h["month"] - 1]["days"]):
        raise cal.CalendarError(f"Holiday {h['name']!r}: this calendar has no day {h['day']} in month {h['month']}")


def _event(body: EventIn) -> dict[str, Any]:
    return {"id": uuid.uuid4().hex[:10], **body.model_dump(), "title": body.title.strip(), "note": body.note.strip()}


def add_event(cfg: dict[str, Any], body: EventIn) -> dict[str, Any]:
    events = list(cfg.get("events") or [])
    if len(events) >= MAX_EVENTS:
        raise cal.CalendarError(f"A calendar holds at most {MAX_EVENTS} events")
    _check_day(cfg, body.year, body.month, body.day, "Event")
    return {**cfg, "events": [*events, _event(body)]}


def remove_event(cfg: dict[str, Any], event_id: str) -> dict[str, Any]:
    events = [e for e in cfg.get("events") or [] if e.get("id") != event_id]
    if len(events) == len(cfg.get("events") or []):
        raise cal.CalendarError("That event isn't on the calendar")
    return {**cfg, "events": events}


def keep_events(old: dict[str, Any], new: dict[str, Any]) -> dict[str, Any]:
    """Changing the calendar keeps the events whose dates the new calendar also has."""
    c = _calendar(new)
    kept = []
    for e in old.get("events") or []:
        try:
            cal.check(c, cal.Date(int(e["year"]), int(e["month"]), int(e["day"])))
        except cal.CalendarError:
            continue
        kept.append(e)
    return {**new, "events": kept}


def from_setup(body: CalendarSetup, year_now: int) -> dict[str, Any]:
    """The calendar settings for a calendar carried in a campaign file. A pack calendar keeps its months, so the
    campaign's calendar works even where the pack isn't installed."""
    if body.kind == "real":
        cfg = choose(CalendarChoice(kind="real", year=body.date.year), year_now)
    else:
        if not body.months:
            raise cal.CalendarError("The calendar needs its months")
        cfg = {
            "kind": body.kind,
            "name": body.name.strip() or "Calendar",
            "months": [{"name": m.name.strip() or f"Month {i + 1}", "days": m.days} for i, m in enumerate(body.months)],
            "year_label": body.year_label.strip(),
            "pack_key": body.pack_key if body.kind == "pack" else "",
        }
        if body.kind == "pack":
            cfg["source"] = body.source
        _calendar(cfg)
    cfg["holidays"] = [h.model_dump() for h in body.holidays]
    for h in cfg["holidays"]:
        _check_holiday(cfg, h)
    cfg = set_date(cfg, body.date)
    for e in body.events:
        cfg = add_event(cfg, e)
    return cfg


def to_setup(cfg: dict[str, Any]) -> dict[str, Any]:
    """The calendar settings as a campaign file carries them (the reverse of from_setup)."""
    out = {k: cfg.get(k, "") for k in ("kind", "name", "year_label", "source", "pack_key")}
    out["months"] = (
        [{"name": m["name"], "days": int(m["days"])} for m in cfg["months"]] if cfg["kind"] != "real" else []
    )
    out["date"] = dict(cfg["date"])
    out["holidays"] = list(cfg.get("holidays") or [])
    out["events"] = [{k: v for k, v in e.items() if k not in {"id", "session_id"}} for e in cfg.get("events") or []]
    return out


def calendar_view(settings: dict[str, Any], year_now: int | None, for_player: bool = False) -> dict[str, Any]:
    cfg = settings.get("calendar")
    out: dict[str, Any] = {"title": settings.get("title") or "Calendar", "calendar": None, "today": None}
    if not for_player and year_now is not None:
        out["presets"] = presets(year_now)
    if not cfg:
        return out
    c = _calendar(cfg)
    d = _date(cfg)
    lengths = cal.month_lengths(c, d.year)
    out["calendar"] = {
        "kind": cfg["kind"],
        "name": cfg["name"],
        "source": cfg.get("source", ""),
        "year_label": cfg.get("year_label", ""),
        "months": [{"name": m["name"], "days": n} for m, n in zip(cfg["months"], lengths, strict=True)],
        "days_in_year": sum(lengths),
        "holidays": list(cfg.get("holidays") or []),
    }
    events = [
        {k: v for k, v in e.items() if k != "session_id"}
        for e in cfg.get("events") or []
        if not (for_player and e.get("hidden"))
    ]
    out["events"] = sorted(events, key=lambda e: (e["year"], e["month"], e["day"]))
    out["today"] = {
        "year": d.year,
        "month": d.month,
        "day": d.day,
        "month_name": cfg["months"][d.month - 1]["name"],
        "weekday": cal.weekday(c, d),
        "label": label(cfg, d),
    }
    return out


# ---- Travel --------------------------------------------------------------------------------------------------


def pace(name: str) -> catalog.TravelPace:
    p = next((x for x in catalog.travel_paces() if x.name.lower() == name.lower()), None)
    if p is None:
        raise cal.CalendarError(f"Unknown pace {name!r}")
    return p


def journey(miles: float, p: catalog.TravelPace) -> dict[str, Any]:
    """How long `miles` takes at a pace: whole travel days at the pace's miles per day, then hours at its miles per
    hour for the rest (SRD 5.2.1 › Exploration › Travel Pace table). `calendar_days` counts a part day as a day."""
    days = math.floor(miles / p.miles_per_day + 1e-9)
    rest = max(0.0, miles - days * p.miles_per_day)
    hours = math.ceil(rest / p.miles_per_hour - 1e-9) if rest > 1e-9 else 0
    return {
        "pace": p.name,
        "miles": miles,
        "days": days,
        "hours": hours,
        "calendar_days": days + (1 if hours else 0),
        "miles_per_day": p.miles_per_day,
        "miles_per_hour": p.miles_per_hour,
        "effect": p.effect,
    }


def plans(miles: float) -> list[dict[str, Any]]:
    return [journey(miles, p) for p in catalog.travel_paces()]


def paces() -> list[dict[str, Any]]:
    return [
        {
            "name": p.name,
            "feet_per_minute": p.feet_per_minute,
            "miles_per_hour": p.miles_per_hour,
            "miles_per_day": p.miles_per_day,
            "effect": p.effect,
        }
        for p in catalog.travel_paces()
    ]


def new_trip(body: TripIn, cal_cfg: dict[str, Any] | None) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """A journey log entry, and the calendar moved on (None if there is no calendar or it isn't to move)."""
    j = journey(body.miles, pace(body.pace))
    trip: dict[str, Any] = {
        "id": uuid.uuid4().hex[:10],
        "origin": body.origin.strip(),
        "destination": body.destination.strip(),
        "note": body.note.strip(),
        **j,
        "set_out": None,
        "arrived": None,
    }
    moved = None
    if cal_cfg:
        trip["set_out"] = label(cal_cfg, _date(cal_cfg))
        if body.advance_calendar:
            moved = advance(cal_cfg, j["calendar_days"])
            trip["arrived"] = label(moved, _date(moved))
    return trip, moved


def travel_view(settings: dict[str, Any]) -> dict[str, Any]:
    return {"title": settings.get("title") or "Travel", "paces": paces(), "trips": list(settings.get("trips") or [])}
