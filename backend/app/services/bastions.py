"""The Bastion add-on: bastions with one or more owners, special and basic facilities, hirelings, orders, bastion turns
and events.

The SRD 5.2.1 has no Bastion rules. The numbers and lists the add-on works with (sizes, build costs and days, special
facility slots by level, orders, special facilities, the events table) come from **bastion rules**
(app.services.bastion_rules): the App-made rules that ship with the app, or rules from one of the DM's content packs.
The one SRD rule used is the Hirelings table (SRD 5.2.1 › Equipment › Hirelings, catalog.hireling_rates()), offered as
the suggested minimum wage. Paying wages is left to the Vault; buying or enlarging a facility charges the payer through
money.transfer_coins, so every coin movement still writes a Transaction.

Player views carry whitelisted fields only: shown bastions, no DM notes, no hireling notes, no secret events.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain import calendar as cal
from app.models import Bastion, BastionEvent, BastionFacility, BastionHireling, Player
from app.services import addons, money, notify
from app.services import bastion_rules as R
from app.services import shops as money_fmt
from app.services import timekeeping as tk
from app.srd import catalog

KEY = "bastion"
KINDS = ("special", "basic")
STATES = ("ready", "building", "damaged", "closed")
MAX = 200
MAX_OWNERS = 10


class BastionError(ValueError):
    pass


class Wage(BaseModel):
    amount: float = Field(ge=0, le=1_000_000)
    currency: str = Field(default="gp", min_length=1, max_length=12)


class BastionIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    # One or more owners (player character ids); empty: the party. `owner_id` is the older single-owner field.
    owner_ids: list[int] = Field(default=[], max_length=MAX_OWNERS)
    owner_id: int | None = None
    location: str = Field(default="", max_length=200)
    description: str = Field(default="", max_length=20_000)
    dm_notes: str = Field(default="", max_length=20_000)
    visible_to_players: bool = False
    defenders: int = Field(default=0, ge=0, le=100_000)

    def owners(self) -> list[int]:
        ids = list(self.owner_ids) or ([self.owner_id] if self.owner_id else [])
        return list(dict.fromkeys(ids))


class FacilityIn(BaseModel):
    kind: str = Field(default="basic", pattern="^(special|basic)$")
    name: str = Field(min_length=1, max_length=200)
    size: str = Field(default="", max_length=80)
    size_key: str = Field(default="", max_length=40)
    description: str = Field(default="", max_length=10_000)
    current_order: str = Field(default="", max_length=300)
    state: str = Field(default="ready", pattern="^(ready|building|damaged|closed)$")


class SpecialIn(BaseModel):
    """A special facility from the rules' list."""

    name: str = Field(min_length=1, max_length=120)
    staff: bool = True  # add its hirelings as unnamed staff


class BuyIn(BaseModel):
    """A basic facility from the purchase menu."""

    name: str = Field(min_length=1, max_length=200)
    size_key: str = Field(min_length=1, max_length=40)
    # Who pays: a character id, or null for the party fund. Ignored when `free`.
    pay_from: int | None = None
    free: bool = False  # one of the free basic facilities a new bastion starts with


class EnlargeIn(BaseModel):
    pay_from: int | None = None


class OrderIn(BaseModel):
    order_key: str = Field(default="", max_length=40)  # "" clears the order
    option: str = Field(default="", max_length=120)
    note: str = Field(default="", max_length=200)


class TurnIn(BaseModel):
    # Use the rules' whole-bastion order (staff keep things running; no facility orders move on this turn).
    hold: bool = False
    # The event roll is manual by default; the optional Dice Roller can fill it.
    event_roll: int | None = Field(default=None, ge=0, le=10_000)


class HirelingIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    specialty: str = Field(default="", max_length=200)
    wage: Wage = Field(default_factory=lambda: Wage(amount=0))
    facility_id: int | None = None
    notes: str = Field(default="", max_length=4000)


class EventIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    text: str = Field(default="", max_length=20_000)
    # Empty: today's date on the Calendar add-on, if it is on.
    when: str = Field(default="", max_length=120)
    secret: bool = False


# --- Owners and slots ------------------------------------------------------------------------------------------------


def owner_ids(b: Bastion) -> list[int]:
    return list(b.owner_ids or ([b.owner_id] if b.owner_id else []))


def owners(db: Session, b: Bastion) -> list[Player]:
    out = []
    for pid in owner_ids(b):
        p = db.get(Player, pid)
        if p is not None and p.campaign_id == b.campaign_id:
            out.append(p)
    return out


def check_owners(db: Session, cid: int, ids: list[int]) -> None:
    for pid in ids:
        p = db.get(Player, pid)
        if p is None or p.campaign_id != cid:
            raise BastionError("That owner isn't a character in this campaign")


def set_owners(b: Bastion, ids: list[int]) -> None:
    b.owner_ids = list(ids)
    b.owner_id = ids[0] if ids else None


def top_level(db: Session, b: Bastion) -> int:
    """The highest character level among the owners (0 for a party bastion with no owners)."""
    return max((p.level or 0 for p in owners(db, b)), default=0)


def special_slots(db: Session, b: Bastion, rules: dict[str, Any]) -> dict[str, Any]:
    level = top_level(db, b)
    used = sum(1 for f in _facilities(db, b) if f.kind == "special")
    nxt = R.next_slots(rules, level)
    return {
        "top_level": level,
        "slots": R.slots_for(rules, level),
        "used": used,
        "next": {"level": nxt["level"], "slots": nxt["slots"]} if nxt else None,
    }


def _check_room(db: Session, b: Bastion, rules: dict[str, Any]) -> None:
    s = special_slots(db, b, rules)
    if s["used"] >= s["slots"]:
        if not owner_ids(b):
            raise BastionError("Add an owner first: special facility slots come from the highest-level owner")
        raise BastionError(
            f"No special facility slot free: a level {s['top_level']} owner gives {s['slots']}"
            + (f" (level {s['next']['level']} gives {s['next']['slots']})" if s["next"] else "")
        )


def check_facility(db: Session, b: Bastion, fid: int | None) -> None:
    if fid is not None:
        f = db.get(BastionFacility, fid)
        if f is None or f.bastion_id != b.id:
            raise BastionError("That facility isn't in this bastion")


# --- Rules and calendar ----------------------------------------------------------------------------------------------


def pack_rules(db: Session, cid: int) -> tuple[dict[str, Any], str] | None:
    """Bastion rules from the first content pack this campaign uses that has any (the pack's defaults)."""
    from app.services import packaccess

    used = packaccess.of_campaign(db, cid)
    for key, (_, pack) in sorted(catalog.packs().sources.items()):
        if key in used and pack.bastion_rules:
            entry = pack.bastion_rules[0]
            return R.check(entry.rules), f"{entry.name} (from {pack.name})"
    return None


def effective(db: Session, cid: int, settings: dict[str, Any]) -> tuple[dict[str, Any], str, str]:
    """The rules a campaign uses, where they come from, and which kind: "custom" (the DM edited them or chose a file),
    "pack" (a content pack the campaign uses supplies them as its defaults) or "builtin" (App-made)."""
    if settings.get("rules"):
        return settings["rules"], settings.get("rules_source") or "Edited by the DM", "custom"
    found = pack_rules(db, cid)
    if found:
        return found[0], found[1], "pack"
    return R.builtin(), "App-made", "builtin"


def rules_of(db: Session, cid: int) -> dict[str, Any]:
    a = addons.get_addon(db, cid, KEY)
    return effective(db, cid, (a.settings if a else None) or {})[0]


class LimitsIn(BaseModel):
    """The DM's own limits: any field left out keeps the current value."""

    turn_days: int | None = Field(default=None, ge=1, le=365)
    currency: str | None = Field(default=None, min_length=1, max_length=12)
    sizes: list[dict[str, Any]] | None = Field(default=None, max_length=10)
    build: list[dict[str, Any]] | None = Field(default=None, max_length=10)
    enlarge: list[dict[str, Any]] | None = Field(default=None, max_length=10)
    starting_basic: list[str] | None = Field(default=None, max_length=10)
    special_slots: list[dict[str, Any]] | None = Field(default=None, max_length=30)
    basic_facilities: list[dict[str, Any]] | None = Field(default=None, max_length=100)


def edit_limits(db: Session, cid: int, settings: dict[str, Any], body: LimitsIn) -> tuple[dict[str, Any], str]:
    rules, source, kind = effective(db, cid, settings)
    changes = body.model_dump(exclude_none=True)
    new = R.check({**rules, **changes})
    if kind != "custom":
        source = f"Your limits, based on {source}"
    return new, source


def _calendar_cfg(db: Session, cid: int) -> dict[str, Any] | None:
    a = addons.get_addon(db, cid, tk.CALENDAR)
    if not (a and a.enabled and (a.settings or {}).get("calendar")):
        return None
    return (a.settings or {})["calendar"]


def calendar_today(db: Session, cid: int) -> str:
    """Today's date on the Calendar add-on, or "" if it is off or no calendar is chosen."""
    a = addons.get_addon(db, cid, tk.CALENDAR)
    if not (a and a.enabled and (a.settings or {}).get("calendar")):
        return ""
    return tk.calendar_view(a.settings or {}, None, for_player=True)["today"]["label"]


def anchor_schedule(db: Session, cid: int, cfg: dict[str, Any] | None) -> None:
    """Start a schedule for existing unstarted bastions before time moves."""
    a = addons.get_addon(db, cid, KEY)
    if not cfg or not a or not a.enabled:
        return
    for b in bastions(db, cid):
        if not b.last_turn_date and not b.schedule_start_date:
            b.schedule_start_date = dict(cfg["date"])


def _week_start(cfg: dict[str, Any], date: cal.Date, days: int) -> cal.Date:
    c = tk._calendar(cfg)
    offset = cal.days_between(c, cal.Date(1, 1, 1), date) % days
    return cal.add_days(c, date, -offset)


def schedule(db: Session, b: Bastion, rules: dict[str, Any]) -> dict[str, Any]:
    """Turns become due on calendar week boundaries; the DM resolves them manually."""
    days_per_turn = rules["turn_days"]
    out: dict[str, Any] = {"turn": b.turn, "turn_days": days_per_turn, "days_since": None, "due": None}
    cfg = _calendar_cfg(db, b.campaign_id)
    if not cfg:
        return out
    c = tk._calendar(cfg)
    today = tk._date(cfg)
    try:
        last = cal.check(c, cal.Date(**(b.last_turn_date or b.schedule_start_date or cfg["date"])))
        last_week = _week_start(cfg, last, days_per_turn)
        this_week = _week_start(cfg, today, days_per_turn)
        out["days_since"] = cal.days_between(c, last, today)
        out["due"] = max(0, cal.days_between(c, last_week, this_week) // days_per_turn)
        out["next_turn"] = tk.label(cfg, cal.add_days(c, last_week, days_per_turn))
        if b.last_turn_date:
            out["last_turn"] = tk.label(cfg, last)
    except (KeyError, TypeError, ValueError):
        pass
    return out


def suggested_wages() -> list[dict[str, Any]]:
    # SRD 5.2.1 › Equipment › Hirelings table (catalog.hireling_rates): the day rates, as minimums.
    return [{"service": h.service, "cost_cp": h.cost_cp} for h in catalog.hireling_rates() if h.per == "day"]


# --- Money -----------------------------------------------------------------------------------------------------------


def cost_cp(db: Session, cid: int, rules: dict[str, Any], cost: float) -> int:
    return money_fmt.to_cp(db, cid, cost, rules["currency"])


def _charge(db: Session, b: Bastion, rules: dict[str, Any], pay_from: int | None, cost: float, reason: str) -> int:
    cid = b.campaign_id
    cp = cost_cp(db, cid, rules, cost)
    if cp <= 0:
        return 0
    if pay_from is not None:
        p = db.get(Player, pay_from)
        if p is None or p.campaign_id != cid:
            raise BastionError("That payer isn't a character in this campaign")
    value = money_fmt.values(db, cid)[rules["currency"]]
    amounts = {rules["currency"]: cp // value} if cp % value == 0 else {"cp": cp}
    try:
        money.transfer_coins(db, cid, money_fmt.holder_ref(db, cid, pay_from), "world", amounts, reason=reason)
    except money.MoneyError as e:
        raise BastionError(f"Can't pay: {e}") from e
    return cp


# --- Facilities ------------------------------------------------------------------------------------------------------


def _facilities(db: Session, b: Bastion) -> list[BastionFacility]:
    q = select(BastionFacility).where(BastionFacility.bastion_id == b.id)
    return list(db.scalars(q.order_by(BastionFacility.kind.desc(), BastionFacility.position, BastionFacility.id)))


def _hirelings(db: Session, b: Bastion) -> list[BastionHireling]:
    q = select(BastionHireling).where(BastionHireling.bastion_id == b.id)
    return list(db.scalars(q.order_by(BastionHireling.name, BastionHireling.id)))


def _events(db: Session, b: Bastion, dm: bool) -> list[BastionEvent]:
    q = select(BastionEvent).where(BastionEvent.bastion_id == b.id)
    if not dm:
        q = q.where(BastionEvent.secret.is_(False))
    return list(db.scalars(q.order_by(BastionEvent.created_at.desc(), BastionEvent.id.desc()).limit(200)))


def check_new_special(db: Session, b: Bastion, rules: dict[str, Any]) -> None:
    """A DM-written special facility still takes a slot."""
    _check_room(db, b, rules)


def add_special(db: Session, b: Bastion, rules: dict[str, Any], body: SpecialIn) -> BastionFacility:
    spec = R.special(rules, body.name)
    if spec is None:
        raise BastionError(f"The bastion rules have no special facility named {body.name!r}")
    _check_room(db, b, rules)
    level = top_level(db, b)
    if level < spec["level"]:
        raise BastionError(f"{spec['name']} needs an owner of level {spec['level']} or higher")
    have = [f for f in _facilities(db, b) if f.catalog.lower() == spec["name"].lower()]
    if have and not spec["repeatable"]:
        raise BastionError(f"This bastion already has a {spec['name']}")
    f = BastionFacility(
        bastion_id=b.id,
        kind="special",
        name=spec["name"],
        catalog=spec["name"],
        size_key=spec["size"],
        size=R.size_name(rules, spec["size"]) if spec["size"] else "",
        description=spec["description"],
        state="ready",
    )
    db.add(f)
    db.flush()
    if body.staff:
        for i in range(spec["hirelings"]):
            label = f"{spec['name']} hireling" + (f" {i + 1}" if spec["hirelings"] > 1 else "")
            db.add(BastionHireling(bastion_id=b.id, name=label, facility_id=f.id))
    return f


def free_left(db: Session, b: Bastion, rules: dict[str, Any]) -> list[str]:
    """Sizes of the free starting basic facilities not yet chosen."""
    left = list(rules["starting_basic"])
    for f in _facilities(db, b):
        if f.kind == "basic" and f.free and f.size_key in left:
            left.remove(f.size_key)
    return left


def buy_basic(db: Session, b: Bastion, rules: dict[str, Any], body: BuyIn) -> BastionFacility:
    row = R.build_row(rules, body.size_key)
    if R.size(rules, body.size_key) is None or (row is None and not body.free):
        raise BastionError("The bastion rules have no price for that size")
    if body.free:
        if body.size_key not in free_left(db, b, rules):
            raise BastionError("No free starting facility of that size is left")
        days, paid = 0, 0
    else:
        assert row is not None
        days = row["days"]
        paid = _charge(db, b, rules, body.pay_from, row["cost"], f"Bastion: build {body.name.strip()} ({b.name})")
    f = BastionFacility(
        bastion_id=b.id,
        kind="basic",
        name=body.name.strip(),
        size_key=body.size_key,
        size=R.size_name(rules, body.size_key),
        description=next((x["description"] for x in rules["basic_facilities"] if x["name"] == body.name.strip()), ""),
        state="building" if days > 0 else "ready",
        build_days_left=days,
        free=body.free,
    )
    db.add(f)
    db.flush()
    _log(db, b, f"{f.name} {'started' if days else 'added'}", _paid_text(db, b, paid, days))
    return f


def _paid_text(db: Session, b: Bastion, cp: int, days: int) -> str:
    parts = []
    if cp:
        parts.append(f"Cost {money_fmt.price_label(db, b.campaign_id, cp)}.")
    if days:
        parts.append(f"Ready in {days} days.")
    return " ".join(parts)


def enlarge_option(rules: dict[str, Any], f: BastionFacility) -> dict[str, Any] | None:
    if f.kind == "basic":
        row = R.enlarge_row(rules, f.size_key)
        return {"to": row["to"], "cost": row["cost"], "days": row["days"], "text": ""} if row else None
    spec = R.special(rules, f.catalog) if f.catalog else None
    e = spec and spec.get("enlarge")
    if not e or f.size_key == e["to"]:
        return None
    return {"to": e["to"], "cost": e["cost"], "days": e["days"], "text": e["text"]}


def enlarge(db: Session, b: Bastion, rules: dict[str, Any], f: BastionFacility, body: EnlargeIn) -> None:
    if f.state != "ready":
        raise BastionError("Only a ready facility can be enlarged")
    opt = enlarge_option(rules, f)
    if opt is None:
        raise BastionError("The bastion rules don't let this facility grow")
    paid = _charge(db, b, rules, body.pay_from, opt["cost"], f"Bastion: enlarge {f.name} ({b.name})")
    if opt["days"] > 0:
        f.state, f.build_days_left, f.enlarging_to = "building", opt["days"], opt["to"]
    else:
        f.size_key, f.size = opt["to"], R.size_name(rules, opt["to"])
    _log(db, b, f"{f.name}: enlarging to {R.size_name(rules, opt['to'])}", _paid_text(db, b, paid, opt["days"]))


def orders_for(rules: dict[str, Any], f: BastionFacility) -> list[dict[str, Any]]:
    """The orders this facility can take, each with its options."""
    if f.kind != "special":
        return []
    spec = R.special(rules, f.catalog) if f.catalog else None
    keys = spec["orders"] if spec else [o["key"] for o in rules["orders"] if not o.get("whole_bastion")]
    out = []
    for k in keys:
        o = R.order(rules, k)
        if o is None or o.get("whole_bastion"):
            continue
        opts = [x for x in (spec["options"] if spec else []) if x["order"] == k]
        out.append({"key": k, "name": o["name"], "description": o["description"], "options": opts})
    return out


def set_order(db: Session, b: Bastion, rules: dict[str, Any], f: BastionFacility, body: OrderIn) -> None:
    if not body.order_key:
        f.order_key, f.order_option, f.order_days_left, f.current_order = "", "", 0, ""
        return
    if f.state != "ready":
        raise BastionError("Only a ready facility can take an order")
    o = next((x for x in orders_for(rules, f) if x["key"] == body.order_key), None)
    if o is None:
        raise BastionError("This facility can't take that order")
    opt = None
    if o["options"]:
        opt = next((x for x in o["options"] if x["name"] == body.option), None)
        if opt is None:
            raise BastionError("Pick one of this order's options")
        if opt.get("min_level") and top_level(db, b) < opt["min_level"]:
            raise BastionError(f"{opt['name']} needs an owner of level {opt['min_level']} or higher")
    days = (opt["days"] if opt else 0) or rules["turn_days"]
    label = o["name"] + (f": {opt['name']}" if opt else "") + (f" ({body.note.strip()})" if body.note.strip() else "")
    f.order_key, f.order_option, f.order_days_left, f.current_order = (
        o["key"],
        opt["name"] if opt else "",
        days,
        label[:300],
    )


def take_turn(db: Session, b: Bastion, rules: dict[str, Any], body: TurnIn) -> dict[str, Any]:
    """One bastion turn: building and orders move on by the rules' turn length; finished work is logged. With `hold`,
    no orders move on and the DM's roll (if given) is looked up on the events table."""
    days = rules["turn_days"]
    hold = R.whole_bastion_order(rules) if body.hold else None
    if body.hold and hold is None:
        raise BastionError("These bastion rules have no whole-bastion order")
    event = None
    if body.event_roll is not None:
        event = R.event_for(rules, body.event_roll)
        if event is None:
            raise BastionError(f"No row of the events table covers {body.event_roll}")
    lines: list[str] = []
    for f in _facilities(db, b):
        if f.state == "building":
            f.build_days_left = max(0, f.build_days_left - days)
            if f.build_days_left == 0:
                if f.enlarging_to:
                    f.size_key, f.size, f.enlarging_to = f.enlarging_to, R.size_name(rules, f.enlarging_to), ""
                    lines.append(f"{f.name} is now {f.size}.")
                else:
                    lines.append(f"{f.name} is built.")
                f.state = "ready"
            else:
                lines.append(f"{f.name}: {f.build_days_left} days of building left.")
        elif f.order_key and not hold and f.state == "ready":
            f.order_days_left = max(0, f.order_days_left - days)
            if f.order_days_left == 0:
                lines.append(f"{f.name} finished: {f.current_order}.")
                f.order_key, f.order_option, f.current_order = "", "", ""
            else:
                lines.append(f"{f.name}: {f.current_order}, {f.order_days_left} days left.")
    if hold:
        lines.insert(0, f"Order: {hold['name']}. No facility orders moved on.")
    b.turn += 1
    cfg = _calendar_cfg(db, b.campaign_id)
    if cfg:
        sch = schedule(db, b, rules)
        if sch["due"]:
            previous = cal.Date(**(b.last_turn_date or b.schedule_start_date or cfg["date"]))
            due_date = cal.add_days(tk._calendar(cfg), _week_start(cfg, previous, days), days)
            b.last_turn_date = {"year": due_date.year, "month": due_date.month, "day": due_date.day}
        else:
            b.last_turn_date = dict(cfg["date"])
    when = tk.label(cfg, cal.Date(**b.last_turn_date)) if cfg and b.last_turn_date else None
    _log(db, b, f"Bastion turn {b.turn}", "\n".join(lines) or "Nothing to report.", when=when)
    if event:
        _log(
            db,
            b,
            f"Turn {b.turn} event: {event['name']}",
            f"Rolled {body.event_roll}. {event['text']}".strip(),
            when=when,
        )
    notify.to_players(db, b.campaign_id, owner_ids(b), "bastion", f"{b.name}: bastion turn {b.turn}", "addons/bastion")
    return {"turn": b.turn, "lines": lines, "event": event}


def _log(db: Session, b: Bastion, title: str, text: str, secret: bool = False, when: str | None = None) -> None:
    db.add(
        BastionEvent(
            bastion_id=b.id,
            title=title[:200],
            text=text,
            when=calendar_today(db, b.campaign_id) if when is None else when,
            secret=secret,
        )
    )


def wages_for(db: Session, b: Bastion, days: int) -> dict[str, Any]:
    cp = sum(h.wage_cp for h in _hirelings(db, b)) * days
    return {"days": days, "total_cp": cp, "total": money_fmt.coins_for(db, b.campaign_id, cp)}


# --- Views -----------------------------------------------------------------------------------------------------------


def bastions(db: Session, cid: int) -> list[Bastion]:
    return list(db.scalars(select(Bastion).where(Bastion.campaign_id == cid).order_by(Bastion.name, Bastion.id)))


def _price(db: Session, cid: int, rules: dict[str, Any], cost: float) -> str:
    return money_fmt.price_label(db, cid, cost_cp(db, cid, rules, cost))


def bastion_out(db: Session, b: Bastion, dm: bool, rules: dict[str, Any]) -> dict[str, Any]:
    cid = b.campaign_id
    own = owners(db, b)
    facilities = _facilities(db, b)
    hirelings = _hirelings(db, b)
    names = {f.id: f.name for f in facilities}
    per_day = sum(h.wage_cp for h in hirelings)

    def facility(f: BastionFacility) -> dict[str, Any]:
        grow = enlarge_option(rules, f)
        return {
            "id": f.id,
            "kind": f.kind,
            "name": f.name,
            "catalog": f.catalog,
            "size": f.size,
            "size_key": f.size_key,
            "description": f.description,
            "current_order": f.current_order,
            "order_key": f.order_key,
            "order_option": f.order_option,
            "order_days_left": f.order_days_left,
            "build_days_left": f.build_days_left,
            "enlarging_to": R.size_name(rules, f.enlarging_to) if f.enlarging_to else "",
            "state": f.state,
            "free": f.free,
            "staff": [h.name for h in hirelings if h.facility_id == f.id],
            "orders": orders_for(rules, f),
            "enlarge": (
                {**grow, "to_name": R.size_name(rules, grow["to"]), "price": _price(db, cid, rules, grow["cost"])}
                if grow
                else None
            ),
        }

    out: dict[str, Any] = {
        "id": b.id,
        "name": b.name,
        "owner_ids": [p.id for p in own],
        "owner_id": own[0].id if own else None,
        "owners": [{"id": p.id, "name": p.name, "level": p.level or 0} for p in own],
        "owner_name": ", ".join(p.name for p in own) or "The party",
        "location": b.location,
        "description": b.description,
        "defenders": b.defenders,
        "slots": special_slots(db, b, rules),
        "schedule": schedule(db, b, rules),
        "free_left": [{"key": k, "name": R.size_name(rules, k)} for k in free_left(db, b, rules)],
        "facilities": [facility(f) for f in facilities],
        "hirelings": [
            {
                "id": h.id,
                "name": h.name,
                "specialty": h.specialty,
                "wage_cp": h.wage_cp,
                "wage": money_fmt.coins_for(db, cid, h.wage_cp),
                "facility_id": h.facility_id,
                "facility_name": names.get(h.facility_id, "") if h.facility_id else "",
                "notes": h.notes if dm else "",
            }
            for h in hirelings
        ],
        "wages_per_day": money_fmt.coins_for(db, cid, per_day),
        "wages_per_day_cp": per_day,
        "events": [
            {"id": e.id, "title": e.title, "text": e.text, "when": e.when, **({"secret": e.secret} if dm else {})}
            for e in _events(db, b, dm)
        ],
    }
    if dm:
        out |= {"dm_notes": b.dm_notes, "visible_to_players": b.visible_to_players}
    return out


def rules_out(db: Session, cid: int, settings: dict[str, Any]) -> dict[str, Any]:
    """What the page shows of the rules in use, with prices in the campaign's coins."""
    rules, source, kind = effective(db, cid, settings)
    hold = R.whole_bastion_order(rules)
    return {
        "name": rules["name"],
        "description": rules["description"],
        "source": source,
        "kind": kind,
        "builtin": kind == "builtin",
        "currency": rules["currency"],
        "turn_days": rules["turn_days"],
        "sizes": rules["sizes"],
        "menu": [
            {**s, "cost": row["cost"], "days": row["days"], "price": _price(db, cid, rules, row["cost"])}
            for s in rules["sizes"]
            if (row := R.build_row(rules, s["key"]))
        ],
        "enlarge": [
            {
                **e,
                "from_name": R.size_name(rules, e["from"]),
                "to_name": R.size_name(rules, e["to"]),
                "price": _price(db, cid, rules, e["cost"]),
            }
            for e in rules["enlarge"]
        ],
        "starting_basic": [R.size_name(rules, k) for k in rules["starting_basic"]],
        "special_slots": rules["special_slots"],
        "basic_facilities": rules["basic_facilities"],
        "orders": rules["orders"],
        "hold_order": hold["name"] if hold else None,
        "special_facilities": [
            {**f, "size_name": R.size_name(rules, f["size"]) if f["size"] else ""} for f in rules["special_facilities"]
        ],
        "events": rules["events"],
    }


def dm_view(db: Session, cid: int, settings: dict[str, Any]) -> dict[str, Any]:
    rules = effective(db, cid, settings)[0]
    return {
        "title": settings.get("title") or "Bastions",
        "rules": rules_out(db, cid, settings),
        "bastions": [bastion_out(db, b, True, rules) for b in bastions(db, cid)],
        "players": [
            {"id": p.id, "name": p.name, "level": p.level or 0}
            for p in db.scalars(select(Player).where(Player.campaign_id == cid).order_by(Player.name))
        ],
        "suggested_wages": [{**w, "coins": money_fmt.coins_for(db, cid, w["cost_cp"])} for w in suggested_wages()],
        "today": calendar_today(db, cid),
    }


def player_view(db: Session, cid: int, settings: dict[str, Any], pid: int) -> dict[str, Any]:
    rules, source, _ = effective(db, cid, settings)
    out = []
    for b in bastions(db, cid):
        if not b.visible_to_players:
            continue
        row = bastion_out(db, b, False, rules)
        row["mine"] = pid in owner_ids(b)
        out.append(row)
    return {
        "title": settings.get("title") or "Bastions",
        "rules": {"name": rules["name"], "source": source, "turn_days": rules["turn_days"]},
        "bastions": out,
    }
