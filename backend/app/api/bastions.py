"""Bastion add-on endpoints. `dm_router` needs the DM of the campaign; `player_router` needs that player's membership
(or the DM previewing). Every route needs the add-on switched on (for players: and shown to them).

Player responses come from app.services.bastions.player_view (whitelisted fields: shown bastions only, no DM notes,
no hireling notes, no secret events).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import schemas as S
from app.api.deps import campaign_or_404, roll_step
from app.auth.deps import require_dm, require_player_view
from app.db import get_session
from app.models import Bastion, BastionEvent, BastionFacility, BastionHireling
from app.services import addons, tabletfiles
from app.services import bastion_rules as R
from app.services import bastions as B
from app.services import shops as money_fmt

dm_router = APIRouter(prefix="/api/campaigns/{cid}", dependencies=[Depends(require_dm)])
player_router = APIRouter(prefix="/api/campaigns/{cid}/as-player/{pid}", dependencies=[Depends(require_player_view)])
DB = Depends(get_session)
BASE = "/bastions/{bid}"


def _commit(db: Session) -> None:
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise


def _settings(db: Session, cid: int, for_player: bool = False) -> dict:
    campaign_or_404(db, cid)
    return addons.enabled_addon(db, cid, B.KEY, for_player=for_player).settings or {}


def _bastion(db: Session, cid: int, bid: int) -> Bastion:
    _settings(db, cid)
    b = db.get(Bastion, bid)
    if b is None or b.campaign_id != cid:
        raise HTTPException(404, "Bastion not found")
    return b


def _child(db: Session, model, b: Bastion, oid: int):
    o = db.get(model, oid)
    if o is None or o.bastion_id != b.id:
        raise HTTPException(404, "Not found in this bastion")
    return o


def _count(db: Session, model, b: Bastion) -> None:
    if db.scalar(select(func.count()).select_from(model).where(model.bastion_id == b.id)) >= B.MAX:
        raise HTTPException(409, f"A bastion can have up to {B.MAX} of these")


def _fail(e: B.BastionError) -> HTTPException:
    return HTTPException(422, str(e))


@dm_router.get("/addons/bastion")
def dm_view(cid: int, db: Session = DB):
    return B.dm_view(db, cid, _settings(db, cid))


@dm_router.post("/bastions", status_code=201)
def create(cid: int, body: B.BastionIn, db: Session = DB):
    _settings(db, cid)
    if len(B.bastions(db, cid)) >= B.MAX:
        raise HTTPException(409, f"A campaign can have up to {B.MAX} bastions")
    ids = body.owners()
    try:
        B.check_owners(db, cid, ids)
    except B.BastionError as e:
        raise _fail(e) from e
    b = Bastion(campaign_id=cid, **body.model_dump(exclude={"owner_ids", "owner_id"}))
    B.set_owners(b, ids)
    cfg = B._calendar_cfg(db, cid)
    if cfg:
        b.schedule_start_date = dict(cfg["date"])
    db.add(b)
    _commit(db)
    return {"id": b.id}


@dm_router.put(BASE)
def update(cid: int, bid: int, body: B.BastionIn, db: Session = DB):
    b = _bastion(db, cid, bid)
    ids = body.owners()
    try:
        B.check_owners(db, cid, ids)
    except B.BastionError as e:
        raise _fail(e) from e
    for k, v in body.model_dump(exclude={"owner_ids", "owner_id"}).items():
        setattr(b, k, v)
    B.set_owners(b, ids)
    _commit(db)
    return {"ok": True}


@dm_router.delete(BASE)
def delete(cid: int, bid: int, db: Session = DB):
    db.delete(_bastion(db, cid, bid))
    _commit(db)
    return {"ok": True}


@dm_router.get(f"{BASE}/wages")
def wages(cid: int, bid: int, days: int = Query(ge=1, le=3650), db: Session = DB):
    return B.wages_for(db, _bastion(db, cid, bid), days)


# --- Facilities -----------------------------------------------------------------------------------------------------


@dm_router.post(f"{BASE}/facilities", status_code=201)
def add_facility(cid: int, bid: int, body: B.FacilityIn, db: Session = DB):
    """A facility the DM writes (not from the rules' lists). A special one still takes a slot."""
    b = _bastion(db, cid, bid)
    _count(db, BastionFacility, b)
    if body.kind == "special":
        try:
            B.check_new_special(db, b, B.rules_of(db, cid))
        except B.BastionError as e:
            raise HTTPException(409, str(e)) from e
    f = BastionFacility(bastion_id=b.id, **body.model_dump())
    db.add(f)
    _commit(db)
    return {"id": f.id}


@dm_router.put(f"{BASE}/facilities/{{oid}}")
def edit_facility(cid: int, bid: int, oid: int, body: B.FacilityIn, db: Session = DB):
    b = _bastion(db, cid, bid)
    f = _child(db, BastionFacility, b, oid)
    if body.kind == "special" and f.kind != "special":
        try:
            B.check_new_special(db, b, B.rules_of(db, cid))
        except B.BastionError as e:
            raise HTTPException(409, str(e)) from e
    for k, v in body.model_dump().items():
        setattr(f, k, v)
    _commit(db)
    return {"ok": True}


@dm_router.delete(f"{BASE}/facilities/{{oid}}")
def delete_facility(cid: int, bid: int, oid: int, db: Session = DB):
    b = _bastion(db, cid, bid)
    f = _child(db, BastionFacility, b, oid)
    for h in db.scalars(select(BastionHireling).where(BastionHireling.facility_id == f.id)):
        h.facility_id = None
    db.delete(f)
    _commit(db)
    return {"ok": True}


@dm_router.post(f"{BASE}/specials", status_code=201)
def add_special(cid: int, bid: int, body: B.SpecialIn, db: Session = DB):
    """A special facility from the rules' list: checks the owners' slots and level, and adds its staff."""
    b = _bastion(db, cid, bid)
    _count(db, BastionFacility, b)
    try:
        f = B.add_special(db, b, B.rules_of(db, cid), body)
    except B.BastionError as e:
        db.rollback()
        raise HTTPException(409, str(e)) from e
    _commit(db)
    return {"id": f.id}


@dm_router.post(f"{BASE}/buy", status_code=201)
def buy(cid: int, bid: int, body: B.BuyIn, db: Session = DB):
    """A basic facility from the purchase menu, paid by a character or the party fund (or free at the start)."""
    b = _bastion(db, cid, bid)
    _count(db, BastionFacility, b)
    try:
        f = B.buy_basic(db, b, B.rules_of(db, cid), body)
    except B.BastionError as e:
        db.rollback()
        raise _fail(e) from e
    _commit(db)
    return {"id": f.id, "state": f.state, "build_days_left": f.build_days_left}


@dm_router.post(f"{BASE}/facilities/{{oid}}/enlarge")
def enlarge(cid: int, bid: int, oid: int, body: B.EnlargeIn, db: Session = DB):
    b = _bastion(db, cid, bid)
    f = _child(db, BastionFacility, b, oid)
    try:
        B.enlarge(db, b, B.rules_of(db, cid), f, body)
    except B.BastionError as e:
        db.rollback()
        raise _fail(e) from e
    _commit(db)
    return {"ok": True, "state": f.state}


@dm_router.put(f"{BASE}/facilities/{{oid}}/order")
def set_order(cid: int, bid: int, oid: int, body: B.OrderIn, db: Session = DB):
    b = _bastion(db, cid, bid)
    f = _child(db, BastionFacility, b, oid)
    try:
        B.set_order(db, b, B.rules_of(db, cid), f, body)
    except B.BastionError as e:
        raise _fail(e) from e
    _commit(db)
    return {"ok": True, "days": f.order_days_left}


class EventRollIn(BaseModel):
    rolls: list[S.RollIn] = Field(default_factory=list, max_length=1)


@dm_router.post(f"{BASE}/turn/event")
def event_roll(cid: int, bid: int, body: EventRollIn, db: Session = DB):
    """The prompt for the DM's event roll, then the event it means. Nothing changes until the turn is taken."""
    _bastion(db, cid, bid)
    rules = B.rules_of(db, cid)
    if not rules["events"]["rows"]:
        raise HTTPException(422, "These bastion rules have no events table")
    return roll_step(body.rolls, lambda rolls: R.roll_event(rules, rolls))


@dm_router.post(f"{BASE}/turn")
def take_turn(cid: int, bid: int, body: B.TurnIn, db: Session = DB):
    b = _bastion(db, cid, bid)
    try:
        out = B.take_turn(db, b, B.rules_of(db, cid), body)
    except B.BastionError as e:
        db.rollback()
        raise _fail(e) from e
    _commit(db)
    return out


# --- Rules ----------------------------------------------------------------------------------------------------------


@dm_router.put("/addons/bastion/rules/from-pack")
def rules_from_pack(cid: int, body: tabletfiles.FromPackIn, db: Session = DB):
    """Use bastion rules from a loaded content pack."""
    a = addons.enabled_addon(db, cid, B.KEY)
    _, pack = tabletfiles.pack_source(body.pack)
    if not 0 <= body.index < len(pack.bastion_rules):
        raise HTTPException(404, "That pack has no such bastion rules")
    entry = pack.bastion_rules[body.index]
    _use_rules(db, cid, a, R.check(entry.rules), f"{entry.name} (from {pack.name})")
    return {"name": entry.name}


def _use_rules(db: Session, cid: int, a, rules: dict, source: str) -> None:
    if rules["currency"] not in money_fmt.values(db, cid):
        raise HTTPException(422, f"These rules price things in {rules['currency']!r}, which this campaign doesn't have")
    addons.set_settings(a, rules=rules, rules_source=source)
    _commit(db)


@dm_router.patch("/addons/bastion/rules")
def edit_limits(cid: int, body: B.LimitsIn, db: Session = DB):
    """The DM sets their own limits (turn length, sizes, prices, build days, starting facilities, slots by level)."""
    a = addons.enabled_addon(db, cid, B.KEY)
    try:
        rules, source = B.edit_limits(db, cid, a.settings or {}, body)
    except R.RulesError as e:
        raise HTTPException(422, str(e)) from e
    _use_rules(db, cid, a, rules, source)
    return {"ok": True}


@dm_router.delete("/addons/bastion/rules")
def builtin_rules(cid: int, db: Session = DB):
    """Drop the DM's own rules: back to a content pack's defaults if the campaign uses one, else the App-made rules.
    Bastions and facilities are kept."""
    a = addons.enabled_addon(db, cid, B.KEY)
    addons.set_settings(a, rules=None, rules_source=None)
    _commit(db)
    return {"ok": True}


@dm_router.get("/addons/bastion/rules/download")
def download_rules(cid: int, db: Session = DB):
    import json

    rules = B.effective(db, cid, _settings(db, cid))[0]
    return Response(
        json.dumps(rules, indent=2, ensure_ascii=False),
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="bastion-rules.json"'},
    )


# --- Hirelings ------------------------------------------------------------------------------------------------------


def _hireling_fields(db: Session, cid: int, b: Bastion, body: B.HirelingIn) -> dict:
    try:
        B.check_facility(db, b, body.facility_id)
    except B.BastionError as e:
        raise _fail(e) from e
    return {
        "name": body.name.strip(),
        "specialty": body.specialty.strip(),
        "wage_cp": money_fmt.to_cp(db, cid, body.wage.amount, body.wage.currency),
        "facility_id": body.facility_id,
        "notes": body.notes,
    }


@dm_router.post(f"{BASE}/hirelings", status_code=201)
def add_hireling(cid: int, bid: int, body: B.HirelingIn, db: Session = DB):
    b = _bastion(db, cid, bid)
    _count(db, BastionHireling, b)
    h = BastionHireling(bastion_id=b.id, **_hireling_fields(db, cid, b, body))
    db.add(h)
    _commit(db)
    return {"id": h.id}


@dm_router.put(f"{BASE}/hirelings/{{oid}}")
def edit_hireling(cid: int, bid: int, oid: int, body: B.HirelingIn, db: Session = DB):
    b = _bastion(db, cid, bid)
    h = _child(db, BastionHireling, b, oid)
    for k, v in _hireling_fields(db, cid, b, body).items():
        setattr(h, k, v)
    _commit(db)
    return {"ok": True}


@dm_router.delete(f"{BASE}/hirelings/{{oid}}")
def delete_hireling(cid: int, bid: int, oid: int, db: Session = DB):
    db.delete(_child(db, BastionHireling, _bastion(db, cid, bid), oid))
    _commit(db)
    return {"ok": True}


# --- Events ---------------------------------------------------------------------------------------------------------


@dm_router.post(f"{BASE}/events", status_code=201)
def add_event(cid: int, bid: int, body: B.EventIn, db: Session = DB):
    b = _bastion(db, cid, bid)
    _count(db, BastionEvent, b)
    when = body.when.strip() or B.calendar_today(db, cid)
    e = BastionEvent(bastion_id=b.id, title=body.title.strip(), text=body.text, when=when, secret=body.secret)
    db.add(e)
    _commit(db)
    return {"id": e.id, "when": when}


@dm_router.put(f"{BASE}/events/{{oid}}")
def edit_event(cid: int, bid: int, oid: int, body: B.EventIn, db: Session = DB):
    e = _child(db, BastionEvent, _bastion(db, cid, bid), oid)
    e.title, e.text, e.when, e.secret = body.title.strip(), body.text, body.when.strip(), body.secret
    _commit(db)
    return {"ok": True}


@dm_router.delete(f"{BASE}/events/{{oid}}")
def delete_event(cid: int, bid: int, oid: int, db: Session = DB):
    db.delete(_child(db, BastionEvent, _bastion(db, cid, bid), oid))
    _commit(db)
    return {"ok": True}


@player_router.get("/addons/bastion")
def player_view(cid: int, pid: int, db: Session = DB):
    return B.player_view(db, cid, _settings(db, cid, for_player=True), pid)


@player_router.put("/bastions/{bid}/facilities/{oid}/order")
def player_order(cid: int, pid: int, bid: int, oid: int, body: B.OrderIn, db: Session = DB):
    """An owner gives one of their (shown) bastion's special facilities an order."""
    _settings(db, cid, for_player=True)
    b = db.get(Bastion, bid)
    if b is None or b.campaign_id != cid or not b.visible_to_players:
        raise HTTPException(404, "Bastion not found")
    if pid not in B.owner_ids(b):
        raise HTTPException(403, "Only an owner of this bastion can give it orders")
    f = _child(db, BastionFacility, b, oid)
    try:
        B.set_order(db, b, B.rules_of(db, cid), f, body)
    except B.BastionError as e:
        raise _fail(e) from e
    _commit(db)
    return {"ok": True, "days": f.order_days_left}
