"""Bastion add-on endpoints. `dm_router` needs the DM of the campaign; `player_router` needs that player's membership
(or the DM previewing). Every route needs the add-on switched on (for players: and shown to them).

Player responses come from app.services.bastions.player_view (whitelisted fields: shown bastions only, no DM notes,
no hireling notes, no secret events).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import campaign_or_404
from app.auth.deps import require_dm, require_player_view
from app.db import get_session
from app.models import Bastion, BastionEvent, BastionFacility, BastionHireling
from app.services import addons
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
    try:
        B.check_owner(db, cid, body.owner_id)
    except B.BastionError as e:
        raise _fail(e) from e
    b = Bastion(campaign_id=cid, **body.model_dump())
    db.add(b)
    _commit(db)
    return {"id": b.id}


@dm_router.put(BASE)
def update(cid: int, bid: int, body: B.BastionIn, db: Session = DB):
    b = _bastion(db, cid, bid)
    try:
        B.check_owner(db, cid, body.owner_id)
    except B.BastionError as e:
        raise _fail(e) from e
    for k, v in body.model_dump().items():
        setattr(b, k, v)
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
    b = _bastion(db, cid, bid)
    _count(db, BastionFacility, b)
    f = BastionFacility(bastion_id=b.id, **body.model_dump())
    db.add(f)
    _commit(db)
    return {"id": f.id}


@dm_router.put(f"{BASE}/facilities/{{oid}}")
def edit_facility(cid: int, bid: int, oid: int, body: B.FacilityIn, db: Session = DB):
    f = _child(db, BastionFacility, _bastion(db, cid, bid), oid)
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
    return B.player_view(db, cid, _settings(db, cid, for_player=True))
