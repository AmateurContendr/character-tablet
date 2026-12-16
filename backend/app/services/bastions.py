"""The Bastion add-on: bastions with their special and basic facilities, hirelings and events.

The SRD 5.2.1 has no Bastion rules, so the app ships no facilities, orders, events or costs: everything here is typed
in by the DM (labelled User-created in the page). The one SRD rule used is the Hirelings table (SRD 5.2.1 › Equipment
› Hirelings, catalog.hireling_rates()), offered as the suggested minimum wage for skilled and untrained hirelings.
The back end adds up the wages (per day and for a number of days); paying them is left to the Vault, so every coin
movement still goes through a Transaction there.

Player views carry whitelisted fields only: shown bastions, no DM notes, no secret events.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Bastion, BastionEvent, BastionFacility, BastionHireling, Player
from app.services import addons
from app.services import shops as money_fmt
from app.services import timekeeping as tk
from app.srd import catalog

KEY = "bastion"
KINDS = ("special", "basic")
STATES = ("ready", "building", "damaged", "closed")
MAX = 200


class BastionError(ValueError):
    pass


class Wage(BaseModel):
    amount: float = Field(ge=0, le=1_000_000)
    currency: str = Field(default="gp", min_length=1, max_length=12)


class BastionIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    owner_id: int | None = None
    location: str = Field(default="", max_length=200)
    description: str = Field(default="", max_length=20_000)
    dm_notes: str = Field(default="", max_length=20_000)
    visible_to_players: bool = False


class FacilityIn(BaseModel):
    kind: str = Field(default="basic", pattern="^(special|basic)$")
    name: str = Field(min_length=1, max_length=200)
    size: str = Field(default="", max_length=80)
    description: str = Field(default="", max_length=10_000)
    current_order: str = Field(default="", max_length=300)
    state: str = Field(default="ready", pattern="^(ready|building|damaged|closed)$")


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


def check_owner(db: Session, cid: int, owner_id: int | None) -> None:
    if owner_id is not None:
        p = db.get(Player, owner_id)
        if p is None or p.campaign_id != cid:
            raise BastionError("That owner isn't a character in this campaign")


def check_facility(db: Session, b: Bastion, fid: int | None) -> None:
    if fid is not None:
        f = db.get(BastionFacility, fid)
        if f is None or f.bastion_id != b.id:
            raise BastionError("That facility isn't in this bastion")


def calendar_today(db: Session, cid: int) -> str:
    """Today's date on the Calendar add-on, or "" if it is off or no calendar is chosen."""
    a = addons.get_addon(db, cid, tk.CALENDAR)
    if not (a and a.enabled and (a.settings or {}).get("calendar")):
        return ""
    return tk.calendar_view(a.settings or {}, None, for_player=True)["today"]["label"]


def suggested_wages() -> list[dict[str, Any]]:
    # SRD 5.2.1 › Equipment › Hirelings table (catalog.hireling_rates): the day rates, as minimums.
    return [{"service": h.service, "cost_cp": h.cost_cp} for h in catalog.hireling_rates() if h.per == "day"]


def bastions(db: Session, cid: int) -> list[Bastion]:
    return list(db.scalars(select(Bastion).where(Bastion.campaign_id == cid).order_by(Bastion.name, Bastion.id)))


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


def bastion_out(db: Session, b: Bastion, dm: bool) -> dict[str, Any]:
    cid = b.campaign_id
    owner = db.get(Player, b.owner_id) if b.owner_id else None
    facilities = _facilities(db, b)
    hirelings = _hirelings(db, b)
    names = {f.id: f.name for f in facilities}
    per_day = sum(h.wage_cp for h in hirelings)
    out: dict[str, Any] = {
        "id": b.id,
        "name": b.name,
        "owner_id": b.owner_id,
        "owner_name": owner.name if owner else "The party",
        "location": b.location,
        "description": b.description,
        "facilities": [
            {
                "id": f.id,
                "kind": f.kind,
                "name": f.name,
                "size": f.size,
                "description": f.description,
                "current_order": f.current_order,
                "state": f.state,
                "staff": [h.name for h in hirelings if h.facility_id == f.id],
            }
            for f in facilities
        ],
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


def wages_for(db: Session, b: Bastion, days: int) -> dict[str, Any]:
    cp = sum(h.wage_cp for h in _hirelings(db, b)) * days
    return {"days": days, "total_cp": cp, "total": money_fmt.coins_for(db, b.campaign_id, cp)}


def dm_view(db: Session, cid: int, settings: dict[str, Any]) -> dict[str, Any]:
    return {
        "title": settings.get("title") or "Bastions",
        "bastions": [bastion_out(db, b, True) for b in bastions(db, cid)],
        "players": [
            {"id": p.id, "name": p.name}
            for p in db.scalars(select(Player).where(Player.campaign_id == cid).order_by(Player.name))
        ],
        "suggested_wages": [{**w, "coins": money_fmt.coins_for(db, cid, w["cost_cp"])} for w in suggested_wages()],
        "today": calendar_today(db, cid),
    }


def player_view(db: Session, cid: int, settings: dict[str, Any]) -> dict[str, Any]:
    return {
        "title": settings.get("title") or "Bastions",
        "bastions": [bastion_out(db, b, False) for b in bastions(db, cid) if b.visible_to_players],
    }
