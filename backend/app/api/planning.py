"""Journal quests and optional session, downtime and DM world dice tools."""

from __future__ import annotations

import secrets
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.api.deps import campaign_or_404
from app.auth.deps import require_dm, require_player_view
from app.db import get_session
from app.domain import downtime as D
from app.models import DowntimePeriod, DowntimePlan, GameSession, Player, Quest
from app.services import addons, bastions
from app.services import timekeeping as tk

dm_router = APIRouter(prefix="/api/campaigns/{cid}", dependencies=[Depends(require_dm)])
player_router = APIRouter(prefix="/api/campaigns/{cid}/as-player/{pid}", dependencies=[Depends(require_player_view)])
DB = Depends(get_session)


class Objective(BaseModel):
    text: str = Field(min_length=1, max_length=300)
    done: bool = False


class QuestIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=10000)
    status: Literal["active", "completed", "failed"] = "active"
    objectives: list[Objective] = Field(default_factory=list, max_length=100)
    hidden: bool = False


def _row(db, model, cid, rid):
    obj = db.get(model, rid)
    if obj is None or obj.campaign_id != cid:
        raise HTTPException(404, "Not found in this campaign")
    return obj


def _save(db, model, cid, body, rid=None):
    obj = model(campaign_id=cid) if rid is None else _row(db, model, cid, rid)
    for k, v in body.model_dump().items():
        setattr(obj, k, v)
    db.add(obj)
    db.commit()
    return {"id": obj.id}


def _delete(db, model, cid, rid):
    db.delete(_row(db, model, cid, rid))
    db.commit()
    return {"ok": True}


def quests(db, cid, player=False):
    rows = db.scalars(select(Quest).where(Quest.campaign_id == cid).order_by(Quest.id.desc()))
    return [
        {
            "id": q.id,
            "title": q.title,
            "description": q.description,
            "status": q.status,
            "objectives": q.objectives,
            **({} if player else {"hidden": q.hidden}),
        }
        for q in rows
        if not player or not q.hidden
    ]


@dm_router.get("/quests")
def dm_quests(cid: int, db: Session = DB):
    return quests(db, cid)


@player_router.get("/quests")
def player_quests(cid: int, pid: int, db: Session = DB):
    return quests(db, cid, True)


@dm_router.post("/quests", status_code=201)
def create_quest(cid: int, body: QuestIn, db: Session = DB):
    campaign_or_404(db, cid)
    return _save(db, Quest, cid, body)


@dm_router.put("/quests/{rid}")
def edit_quest(cid: int, rid: int, body: QuestIn, db: Session = DB):
    return _save(db, Quest, cid, body, rid)


@dm_router.delete("/quests/{rid}")
def delete_quest(cid: int, rid: int, db: Session = DB):
    return _delete(db, Quest, cid, rid)


class SessionIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    scheduled: str = Field(default="", max_length=80)
    status: Literal["planned", "completed", "cancelled"] = "planned"
    preparation: str = Field(default="", max_length=10000)
    summary: str = Field(default="", max_length=10000)
    attendance: dict[str, Literal["unknown", "present", "absent"]] = Field(default_factory=dict, max_length=200)

    @field_validator("scheduled")
    @classmethod
    def valid_date(cls, v):
        if v:
            datetime.fromisoformat(v)
        return v


def roster(db, cid):
    return list(db.scalars(select(Player).where(Player.campaign_id == cid).order_by(Player.name)))


SESSIONS = "/addons/sessions"


def session_view(db, cid, pid=None):
    addons.enabled_addon(db, cid, "sessions", for_player=pid is not None)
    players = roster(db, cid)
    rows = db.scalars(select(GameSession).where(GameSession.campaign_id == cid).order_by(GameSession.scheduled.desc()))
    return {
        "players": [{"id": p.id, "name": p.name} for p in players] if pid is None else [],
        "sessions": [
            {
                "id": s.id,
                "title": s.title,
                "scheduled": s.scheduled,
                "status": s.status,
                "summary": s.summary,
                **(
                    {"preparation": s.preparation, "attendance": s.attendance}
                    if pid is None
                    else {"attendance": {str(pid): (s.attendance or {}).get(str(pid), "unknown")}}
                ),
            }
            for s in rows
        ],
    }


@dm_router.get(SESSIONS)
def dm_sessions(cid: int, db: Session = DB):
    return session_view(db, cid)


@player_router.get(SESSIONS)
def player_sessions(cid: int, pid: int, db: Session = DB):
    return session_view(db, cid, pid)


def _save_session(db, cid, body, rid=None):
    addons.enabled_addon(db, cid, "sessions")
    ids = {str(p.id) for p in roster(db, cid)}
    if not set(body.attendance) <= ids:
        raise HTTPException(422, "Attendance must refer to this campaign's characters")
    return _save(db, GameSession, cid, body, rid)


@dm_router.post(SESSIONS, status_code=201)
def create_session(cid: int, body: SessionIn, db: Session = DB):
    return _save_session(db, cid, body)


@dm_router.put(SESSIONS + "/{rid}")
def edit_session(cid: int, rid: int, body: SessionIn, db: Session = DB):
    return _save_session(db, cid, body, rid)


@dm_router.delete(SESSIONS + "/{rid}")
def delete_session(cid: int, rid: int, db: Session = DB):
    addons.enabled_addon(db, cid, "sessions")
    return _delete(db, GameSession, cid, rid)


@dm_router.post(SESSIONS + "/{rid}/timeline")
def publish_recap(cid: int, rid: int, db: Session = DB):
    """Publish a session recap on the current in-game date; repeated publishing updates that recap."""
    addons.enabled_addon(db, cid, "sessions")
    session = _row(db, GameSession, cid, rid)
    calendar = addons.enabled_addon(db, cid, tk.CALENDAR)
    cfg = (calendar.settings or {}).get("calendar")
    if not cfg:
        raise HTTPException(409, "Choose a calendar first")
    if not session.summary.strip():
        raise HTTPException(422, "Write a shared summary first")
    from app.domain.calendar import CalendarError

    old = next((e for e in cfg.get("events") or [] if e.get("session_id") == rid), None)
    if old:
        cfg = {
            **cfg,
            "events": [
                {**e, "title": session.title, "note": session.summary[:2000]} if e.get("id") == old["id"] else e
                for e in cfg["events"]
            ],
        }
    else:
        try:
            cfg = tk.add_event(cfg, tk.EventIn(**cfg["date"], title=session.title, note=session.summary[:2000]))
        except CalendarError as e:
            raise HTTPException(422, str(e)) from e
        cfg["events"][-1]["session_id"] = rid
    addons.set_settings(calendar, calendar=cfg)
    db.commit()
    return {"ok": True}


DOWNTIME = "/addons/downtime"


class PeriodIn(BaseModel):
    days: int = Field(ge=1, le=365)


class PlanIn(BaseModel):
    day: int = Field(ge=1, le=365)
    period_id: int
    action: str
    bonus: str = ""
    overtime: str = ""
    note: str = Field(default="", max_length=2000)

    @field_validator("action")
    @classmethod
    def work(cls, v):
        if v not in D.WORK:
            raise ValueError("Choose a daily action")
        return v

    @field_validator("bonus")
    @classmethod
    def leisure(cls, v):
        if v and v not in D.BONUS:
            raise ValueError("Choose a bonus daily action")
        return v

    @field_validator("overtime")
    @classmethod
    def extra(cls, v):
        if v and (v not in D.WORK or v == "Relax"):
            raise ValueError("Choose an additional work action (not Relax)")
        return v


class DayIn(BaseModel):
    period_id: int
    day: int = Field(ge=1, le=365)


def _active(db, cid):
    return db.scalar(select(DowntimePeriod).where(DowntimePeriod.campaign_id == cid, DowntimePeriod.ended.is_(False)))


def _period(db, cid):
    return db.scalar(
        select(DowntimePeriod).where(DowntimePeriod.campaign_id == cid).order_by(DowntimePeriod.id.desc()).limit(1)
    )


def _plans(db, period, pid=None):
    query = select(DowntimePlan).where(DowntimePlan.period_id == period.id).order_by(DowntimePlan.day)
    if pid is not None:
        query = query.where(DowntimePlan.player_id == pid)
    return list(db.scalars(query))


def downtime_view(db, cid, pid=None):
    addons.enabled_addon(db, cid, "downtime", for_player=pid is not None)
    period = _period(db, cid)
    players = roster(db, cid) if pid is None else [_row(db, Player, cid, pid)]
    cal = addons.get_addon(db, cid, "calendar")
    today = (
        tk.calendar_view(cal.settings or {}, None, for_player=pid is not None)["today"]
        if (cal and cal.enabled and (pid is None or cal.visible_to_players))
        else None
    )
    return {
        "period": {"id": period.id, "days": period.days, "completed": period.completed, "ended": period.ended}
        if period
        else None,
        "today": today,
        "work": D.WORK,
        "bonus": D.BONUS,
        "overtime": [a for a in D.WORK if a != "Relax"],
        "players": [
            {
                "id": p.id,
                "name": p.name,
                "exhaustion": p.downtime_exhaustion or 0,
                "disadvantage": D.disadvantage(p.downtime_exhaustion or 0),
            }
            for p in players
        ],
        "plans": [
            {
                "player_id": p.player_id,
                "day": p.day,
                "action": p.action,
                "bonus": p.bonus,
                "overtime": p.overtime,
                "note": p.note,
                "exhaustion_after": p.exhaustion_after,
            }
            for p in _plans(db, period, pid)
        ]
        if period
        else [],
    }


@dm_router.get(DOWNTIME)
def dm_downtime(cid: int, db: Session = DB):
    return downtime_view(db, cid)


@player_router.get(DOWNTIME)
def player_downtime(cid: int, pid: int, db: Session = DB):
    return downtime_view(db, cid, pid)


@dm_router.post(DOWNTIME + "/start")
def start_downtime(cid: int, body: PeriodIn, db: Session = DB):
    addons.enabled_addon(db, cid, "downtime")
    if _active(db, cid):
        raise HTTPException(409, "Finish the active downtime first")
    db.add(DowntimePeriod(campaign_id=cid, days=body.days))
    db.commit()
    return downtime_view(db, cid)


def _current(db, cid, body):
    period = _active(db, cid)
    if not period or period.id != body.period_id or body.day != period.completed + 1:
        raise HTTPException(409, "This downtime day is no longer current")
    return period


def _plan(db, cid, pid, body, player):
    addons.enabled_addon(db, cid, "downtime", for_player=player)
    _row(db, Player, cid, pid)
    period = _current(db, cid, body)
    plan = db.scalar(
        select(DowntimePlan).where(
            DowntimePlan.period_id == period.id, DowntimePlan.player_id == pid, DowntimePlan.day == body.day
        )
    )
    if plan is None:
        plan = DowntimePlan(period_id=period.id, player_id=pid, day=body.day)
    for field in ("action", "bonus", "overtime", "note"):
        setattr(plan, field, getattr(body, field))
    db.add(plan)
    db.commit()
    return {"ok": True}


@dm_router.put(DOWNTIME + "/plans/{pid}")
def dm_plan(cid: int, pid: int, body: PlanIn, db: Session = DB):
    return _plan(db, cid, pid, body, False)


@player_router.put(DOWNTIME + "/plan")
def player_plan(cid: int, pid: int, body: PlanIn, db: Session = DB):
    return _plan(db, cid, pid, body, True)


@dm_router.post(DOWNTIME + "/advance")
def advance_downtime(cid: int, body: DayIn, db: Session = DB):
    addons.enabled_addon(db, cid, "downtime")
    period = _current(db, cid, body)
    # Claim this day exactly once, even if two DM clients submit concurrently.
    claimed = db.execute(
        update(DowntimePeriod)
        .where(
            DowntimePeriod.id == period.id, DowntimePeriod.completed == body.day - 1, DowntimePeriod.ended.is_(False)
        )
        .values(completed=body.day, ended=body.day == period.days)
    )
    if claimed.rowcount != 1:
        raise HTTPException(409, "This day was already completed")
    plans = {p.player_id: p for p in _plans(db, period) if p.day == body.day}
    players = roster(db, cid)
    if any(p.id not in plans for p in players):
        raise HTTPException(409, "Every character needs a daily action before completing the day")
    for p in players:
        plan = plans[p.id]
        p.downtime_exhaustion = D.exhaustion_after_day(p.downtime_exhaustion or 0, plan.action, plan.overtime)
        plan.exhaustion_after = p.downtime_exhaustion
        # Same spell-slot restoration as the existing long-rest action. HP/Hit Dice remain manual.
        p.spell_slots_used = [0] * 9
        p.pact_slots_used = 0
    calendar = addons.get_addon(db, cid, "calendar")
    if calendar and calendar.enabled and (calendar.settings or {}).get("calendar"):
        cfg = calendar.settings["calendar"]
        bastions.anchor_schedule(db, cid, cfg)
        addons.set_settings(calendar, calendar=tk.advance(cfg, 1))
    db.commit()
    return downtime_view(db, cid)


@dm_router.post(DOWNTIME + "/end")
def end_downtime(cid: int, body: DayIn, db: Session = DB):
    addons.enabled_addon(db, cid, "downtime")
    period = _current(db, cid, body)
    period.ended = True
    db.commit()
    return downtime_view(db, cid)


class DiceIn(BaseModel):
    count: int = Field(default=1, ge=1, le=100)
    sides: int = Field(ge=2, le=1000)
    modifier: int = Field(default=0, ge=-10000, le=10000)


@dm_router.get("/addons/dice-roller")
def dice_roller(cid: int, db: Session = DB):
    addons.enabled_addon(db, cid, "dice-roller")
    return {"enabled": True}


@dm_router.post("/addons/dice-roller/roll")
def roll(cid: int, body: DiceIn, db: Session = DB):
    addons.enabled_addon(db, cid, "dice-roller")
    rolls = [secrets.randbelow(body.sides) + 1 for _ in range(body.count)]
    return {"rolls": rolls, "modifier": body.modifier, "total": sum(rolls) + body.modifier}
