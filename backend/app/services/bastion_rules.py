"""Bastion rules (`bastion-rules/1`): the numbers and lists the Bastion add-on works with.

The SRD 5.2.1 has no Bastion rules, so the app ships its own **App-made** rules
(`backend/app/data/addons/bastion/rules.json`, original writing, not from any book). A DM can switch a campaign to rules
from a content pack (`bastion_rules` in a `.tabletpack`), which is how private book content reaches the app without
ever being in this repository. Every number here comes from the rules in use; none is hard-coded.

A rules file holds: facility sizes (squares), build and enlarge costs and days per size, the free basic facilities a
new bastion starts with, the special facility slots by owner level, a basic facility list, order kinds (one may be
`whole_bastion`: the order that keeps the bastion running and calls for an event), special facilities (level,
prerequisite, size, hirelings, orders and their options), and an events table that the DM looks up after rolling at
the table.
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from app.domain.tablerolls import Prompt, TableRolls, parse_die

SCHEMA = "bastion-rules/1"
BUILTIN = Path(__file__).resolve().parents[1] / "data" / "addons" / "bastion" / "rules.json"
MAX_BYTES = 512_000


class RulesError(ValueError):
    pass


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Size(_Strict):
    key: str = Field(min_length=1, max_length=40, pattern=r"^[a-z0-9-]+$")
    name: str = Field(min_length=1, max_length=60)
    squares: int = Field(default=0, ge=0, le=10_000)


class Build(_Strict):
    size: str
    cost: float = Field(ge=0, le=10_000_000)
    days: int = Field(ge=0, le=36_500)


class Enlarge(_Strict):
    # `from` is a Python keyword, so it is read through an alias.
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    from_: str = Field(alias="from")
    to: str
    cost: float = Field(ge=0, le=10_000_000)
    days: int = Field(ge=0, le=36_500)


class Slots(_Strict):
    level: int = Field(ge=1, le=30)
    slots: int = Field(ge=0, le=50)


class Basic(_Strict):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)


class Order(_Strict):
    key: str = Field(min_length=1, max_length=40, pattern=r"^[a-z0-9-]+$")
    name: str = Field(min_length=1, max_length=60)
    description: str = Field(default="", max_length=2000)
    whole_bastion: bool = False


class Option(_Strict):
    order: str
    name: str = Field(min_length=1, max_length=120)
    text: str = Field(default="", max_length=4000)
    days: int = Field(default=0, ge=0, le=36_500)
    cost: float = Field(default=0, ge=0, le=10_000_000)
    min_level: int = Field(default=0, ge=0, le=30)


class SpecialEnlarge(_Strict):
    to: str
    cost: float = Field(ge=0, le=10_000_000)
    days: int = Field(default=0, ge=0, le=36_500)
    text: str = Field(default="", max_length=2000)


class Special(_Strict):
    name: str = Field(min_length=1, max_length=120)
    level: int = Field(default=1, ge=0, le=30)
    prerequisite: str = Field(default="", max_length=300)
    size: str = ""
    hirelings: int = Field(default=1, ge=0, le=100)
    orders: list[str] = Field(default=[], max_length=10)
    description: str = Field(default="", max_length=8000)
    options: list[Option] = Field(default=[], max_length=30)
    repeatable: bool = False
    enlarge: SpecialEnlarge | None = None


class EventRow(_Strict):
    min: int = Field(ge=0, le=10_000)
    max: int = Field(ge=0, le=10_000)
    name: str = Field(min_length=1, max_length=120)
    text: str = Field(default="", max_length=4000)


class Events(_Strict):
    die: str = Field(default="d20", max_length=20)
    rows: list[EventRow] = Field(default=[], max_length=100)


class Rules(_Strict):
    schema_: str = Field(default=SCHEMA, alias="schema")
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=4000)
    currency: str = Field(default="gp", min_length=1, max_length=12)
    turn_days: int = Field(default=10, ge=1, le=365)
    sizes: list[Size] = Field(min_length=1, max_length=10)
    build: list[Build] = Field(default=[], max_length=10)
    enlarge: list[Enlarge] = Field(default=[], max_length=10)
    starting_basic: list[str] = Field(default=[], max_length=10)
    special_slots: list[Slots] = Field(default=[], max_length=30)
    basic_facilities: list[Basic] = Field(default=[], max_length=100)
    orders: list[Order] = Field(default=[], max_length=20)
    special_facilities: list[Special] = Field(default=[], max_length=200)
    events: Events = Field(default_factory=Events)

    @model_validator(mode="after")
    def _links(self) -> Rules:
        if self.schema_ != SCHEMA:
            raise ValueError(f"schema must be {SCHEMA!r}")
        sizes = {s.key for s in self.sizes}
        if len(sizes) != len(self.sizes):
            raise ValueError("two sizes share a key")
        orders = {o.key for o in self.orders}
        if len(orders) != len(self.orders):
            raise ValueError("two orders share a key")
        if sum(o.whole_bastion for o in self.orders) > 1:
            raise ValueError("only one order can be the whole-bastion order")
        for b in self.build:
            if b.size not in sizes:
                raise ValueError(f"build: unknown size {b.size!r}")
        for e in self.enlarge:
            if e.from_ not in sizes or e.to not in sizes:
                raise ValueError(f"enlarge: unknown size {e.from_!r} or {e.to!r}")
        for s in self.starting_basic:
            if s not in sizes:
                raise ValueError(f"starting_basic: unknown size {s!r}")
        names = [f.name.lower() for f in self.special_facilities]
        if len(names) != len(set(names)):
            raise ValueError("two special facilities share a name")
        for f in self.special_facilities:
            if f.size and f.size not in sizes:
                raise ValueError(f"{f.name}: unknown size {f.size!r}")
            if f.enlarge and f.enlarge.to not in sizes:
                raise ValueError(f"{f.name}: enlarge to unknown size {f.enlarge.to!r}")
            for k in f.orders + [o.order for o in f.options]:
                if k not in orders:
                    raise ValueError(f"{f.name}: unknown order {k!r}")
        levels = [s.level for s in self.special_slots]
        if levels != sorted(set(levels)):
            raise ValueError("special_slots must go up by level, one row per level")
        for r in self.events.rows:
            if r.max < r.min:
                raise ValueError(f"event {r.name!r}: max is below min")
        return self


def check(raw: Any) -> dict[str, Any]:
    """Validate a rules object; returns it normalised (as stored in add-on settings)."""
    if not isinstance(raw, dict):
        raise RulesError("Bastion rules must be a JSON object")
    try:
        return Rules.model_validate(raw).model_dump(by_alias=True)
    except ValidationError as e:
        first = e.errors()[0]
        where = ".".join(str(x) for x in first["loc"])
        raise RulesError(f"Bastion rules: {where + ': ' if where else ''}{first['msg']}") from None


def read(data: bytes) -> dict[str, Any]:
    if len(data) > MAX_BYTES:
        raise RulesError("That rules file is too big")
    try:
        raw = json.loads(data.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise RulesError("That isn't a JSON file") from None
    return check(raw)


@lru_cache(maxsize=1)
def _builtin() -> str:
    return json.dumps(check(json.loads(BUILTIN.read_text(encoding="utf-8"))))


def builtin() -> dict[str, Any]:
    return json.loads(_builtin())


# --- Lookups ---------------------------------------------------------------------------------------------------------


def size(rules: dict[str, Any], key: str) -> dict[str, Any] | None:
    return next((s for s in rules["sizes"] if s["key"] == key), None)


def size_name(rules: dict[str, Any], key: str) -> str:
    s = size(rules, key)
    return s["name"] if s else key


def build_row(rules: dict[str, Any], key: str) -> dict[str, Any] | None:
    return next((b for b in rules["build"] if b["size"] == key), None)


def enlarge_row(rules: dict[str, Any], key: str) -> dict[str, Any] | None:
    return next((e for e in rules["enlarge"] if e["from"] == key), None)


def special(rules: dict[str, Any], name: str) -> dict[str, Any] | None:
    return next((f for f in rules["special_facilities"] if f["name"].lower() == name.lower()), None)


def order(rules: dict[str, Any], key: str) -> dict[str, Any] | None:
    return next((o for o in rules["orders"] if o["key"] == key), None)


def whole_bastion_order(rules: dict[str, Any]) -> dict[str, Any] | None:
    return next((o for o in rules["orders"] if o.get("whole_bastion")), None)


def slots_for(rules: dict[str, Any], level: int) -> int:
    """Special facility slots at this level: the last row at or below it (0 below the first row)."""
    n = 0
    for row in rules["special_slots"]:
        if level >= row["level"]:
            n = row["slots"]
    return n


def next_slots(rules: dict[str, Any], level: int) -> dict[str, Any] | None:
    return next((r for r in rules["special_slots"] if r["level"] > level), None)


def event_for(rules: dict[str, Any], roll: int) -> dict[str, Any] | None:
    return next((r for r in rules["events"]["rows"] if r["min"] <= roll <= r["max"]), None)


def roll_event(rules: dict[str, Any], rolls: TableRolls) -> dict[str, Any]:
    """The event the DM's roll means ("event" is None for a number the table leaves out)."""
    die, rows = rules["events"]["die"], rules["events"]["rows"]
    low, high = parse_die(die) or (min(r["min"] for r in rows), max(r["max"] for r in rows))
    roll = rolls.ask(Prompt(f"event:{die}", "Roll for this turn's bastion event", die, low, high))
    event = event_for(rules, roll)
    rolls.outcome(event["name"] if event else "No event on this number")
    return {"roll": roll, "event": event}
