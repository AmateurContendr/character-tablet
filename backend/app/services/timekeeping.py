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
        {"kind": "pack", **{k: c[k] for k in ("key", "name", "source", "default_year", "year_label", "months")}}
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
    }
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
