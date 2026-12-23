"""Scroll scribe add-on endpoints (DM only): price a Spell Scroll for a Library spell, and make it as an item in a
player's inventory, the party inventory, a location (lying there or in one of its containers) or the Vault.
Every route needs the add-on switched on. See app.services.scrolls for where the numbers come from."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.compendium import Viewer
from app.api.deps import campaign_or_404
from app.auth.deps import require_dm
from app.db import get_session
from app.models import NPC, Container, Location, Player
from app.services import addons, money, views
from app.services import scrolls as S

dm_router = APIRouter(prefix="/api/campaigns/{cid}/addons/scroll-scribe", dependencies=[Depends(require_dm)])
DB = Depends(get_session)


def _on(db: Session, cid: int) -> None:
    campaign_or_404(db, cid)
    addons.enabled_addon(db, cid, S.KEY)


def _spell(key: str, v: Viewer) -> dict:
    return v.one(key, S.spell_or_404(key), "spell")


class QuoteIn(BaseModel):
    spell_key: str = Field(min_length=1, max_length=200)
    include_materials: bool = True
    materials_gp: float | None = Field(default=None, ge=0, le=10_000_000)
    scribe_id: int | None = None


class ScribeIn(QuoteIn):
    name: str = Field(default="", max_length=200)
    quantity: int = Field(default=1, ge=1, le=99)
    to: Literal["player", "party", "location", "vault"]
    player_id: int | None = None
    location_id: int | None = None
    container_id: int | None = None


@dm_router.get("")
def scribe_page(cid: int, db: Session = DB):
    """What the page needs besides the spell list: the SRD rules text, scribes and destinations."""
    _on(db, cid)
    players = list(db.scalars(select(Player).where(Player.campaign_id == cid).order_by(Player.name)))
    npcs = list(db.scalars(select(NPC).where(NPC.campaign_id == cid).order_by(NPC.name)))
    scribes = [
        {"id": c.id, "name": c.name, "kind": "player" if isinstance(c, Player) else "npc"}
        for c in (*players, *npcs)
        if views.derived_for(c).spell_save_dc is not None
    ]
    locations = []
    for loc in db.scalars(select(Location).where(Location.campaign_id == cid).order_by(Location.name)):
        boxes = db.scalars(
            select(Container).where(
                Container.owner_location_id == loc.id,
                Container.parent_id.is_(None),
                Container.type != "location_coins",
            )
        )
        locations.append({"id": loc.id, "name": loc.name, "containers": [{"id": b.id, "name": b.name} for b in boxes]})
    return {
        "rules": S.rules_text(),
        "scribes": scribes,
        "players": [{"id": p.id, "name": p.name} for p in players],
        "locations": locations,
    }


@dm_router.post("/quote")
def scroll_quote(cid: int, body: QuoteIn, db: Session = DB, v: Viewer = Depends()):
    _on(db, cid)
    spell = _spell(body.spell_key, v)
    return S.quote(spell, body.include_materials, body.materials_gp, S.scribe_numbers(db, cid, body.scribe_id))


@dm_router.post("", status_code=201)
def scribe_scroll(cid: int, body: ScribeIn, db: Session = DB, v: Viewer = Depends()):
    _on(db, cid)
    spell = _spell(body.spell_key, v)
    q = S.quote(spell, body.include_materials, body.materials_gp, S.scribe_numbers(db, cid, body.scribe_id))
    container_id, location_id, label = S.destination(
        db, cid, body.to, body.player_id, body.location_id, body.container_id
    )
    item = S.make_item(db, cid, spell, q, body.name, body.quantity)
    db.add(item)
    db.flush()
    try:
        money.move_item(db, cid, item, container_id, to_location_id=location_id, reason="Scribed spell scroll")
    except money.MoneyError as e:
        db.rollback()
        raise HTTPException(422, str(e)) from None
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    return {"item": views.columns(item), "placed": label, "quote": q}
