"""Calendar arithmetic for the Calendar add-on (pure: no clock, no database).

A calendar is a list of months with day counts. The real-world (Gregorian) calendar adds a leap day to its second
month in leap years; custom and content-pack calendars have the same months every year. Dates are (year, month,
day), with month and day counted from 1. Years may be zero or negative (there is no year-zero rule).
"""

from __future__ import annotations

from dataclasses import dataclass

# The Gregorian calendar (real-world, not game content).
GREGORIAN_MONTHS = (
    ("January", 31), ("February", 28), ("March", 31), ("April", 30), ("May", 31), ("June", 30),
    ("July", 31), ("August", 31), ("September", 30), ("October", 31), ("November", 30), ("December", 31),
)  # fmt: skip
WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")


class CalendarError(ValueError):
    pass


@dataclass(frozen=True)
class Calendar:
    months: tuple[tuple[str, int], ...]
    gregorian: bool = False

    def __post_init__(self) -> None:
        if not self.months or any(d < 1 for _, d in self.months):
            raise CalendarError("A calendar needs at least one month, each with at least one day")


@dataclass(frozen=True)
class Date:
    year: int
    month: int
    day: int


def is_leap(year: int) -> bool:
    return year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)


def month_lengths(cal: Calendar, year: int) -> list[int]:
    out = [d for _, d in cal.months]
    if cal.gregorian and is_leap(year):
        out[1] += 1
    return out


def check(cal: Calendar, d: Date) -> Date:
    lengths = month_lengths(cal, d.year)
    if not 1 <= d.month <= len(lengths):
        raise CalendarError(f"Month must be 1 to {len(lengths)}")
    if not 1 <= d.day <= lengths[d.month - 1]:
        raise CalendarError(f"{cal.months[d.month - 1][0]} has {lengths[d.month - 1]} days")
    return d


def add_days(cal: Calendar, d: Date, n: int) -> Date:
    """The date n days after d (before it, for negative n)."""
    y, m, day = d.year, d.month, d.day
    lengths = month_lengths(cal, y)
    day += n
    while day > lengths[m - 1]:
        day -= lengths[m - 1]
        m += 1
        if m > len(lengths):
            y, m = y + 1, 1
            lengths = month_lengths(cal, y)
    while day < 1:
        m -= 1
        if m < 1:
            y = y - 1
            lengths = month_lengths(cal, y)
            m = len(lengths)
        day += lengths[m - 1]
    return Date(y, m, day)


def days_between(cal: Calendar, a: Date, b: Date) -> int:
    """How many days from a to b (negative if b is earlier)."""

    def ordinal(d: Date) -> int:
        total = 0
        if cal.gregorian:
            # Days in whole years before d.year since year 0, then this year's months.
            y = d.year - 1
            total = 365 * y + y // 4 - y // 100 + y // 400
        else:
            total = sum(n for _, n in cal.months) * d.year
        return total + sum(month_lengths(cal, d.year)[: d.month - 1]) + d.day

    return ordinal(b) - ordinal(a)


def weekday(cal: Calendar, d: Date) -> str | None:
    """The day of the week, for the real-world calendar only (custom calendars have no week here)."""
    if not cal.gregorian:
        return None
    # 1 January of year 1 (proleptic Gregorian) was a Monday.
    return WEEKDAYS[(days_between(cal, Date(1, 1, 1), d)) % 7]
