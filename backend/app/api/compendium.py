"""Compendium browser (SRD 5.2.1 plus personal content packs) and content-pack status."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import current_user
from app.content import packs
from app.db import get_session
from app.models import Membership, User
from app.services import compendium
from app.srd import catalog

router = APIRouter(prefix="/api/compendium", tags=["compendium"], dependencies=[Depends(current_user)])


@router.get("/filters")
def get_filters():
    return compendium.filters()


@router.get("/spells")
def list_spells(
    q: str = "",
    level: int | None = None,
    school: str = "",
    cls: str = "",
    concentration: bool | None = None,
    ritual: bool | None = None,
    source: str = "",
):
    return compendium.search_spells(q, level, school, cls, concentration, ritual, source)


@router.get("/spells/{key}")
def get_spell(key: str):
    s = catalog.spells().get(key)
    if not s:
        raise HTTPException(404, "Unknown spell")
    return compendium.spell_detail(s)


@router.get("/weapons")
def list_weapons(q: str = "", category: str = "", prop: str = "", mastery: str = "", source: str = ""):
    return compendium.search_weapons(q, category, prop, mastery, source)


@router.get("/weapons/{key}")
def get_weapon(key: str):
    w = catalog.weapons().get(key)
    if not w:
        raise HTTPException(404, "Unknown weapon")
    return compendium.weapon_detail(w)


@router.get("/creatures")
def list_creatures(q: str = "", cr_min: str = "", cr_max: str = "", type: str = "", size: str = "", source: str = ""):
    try:
        return compendium.search_creatures(q, cr_min, cr_max, type, size, source)
    except (ValueError, ZeroDivisionError):
        raise HTTPException(422, "Challenge rating must be a number such as 2 or 1/4") from None


@router.get("/creatures/{key}")
def get_creature(key: str):
    c = catalog.creatures().get(key)
    if not c:
        raise HTTPException(404, "Unknown creature")
    return compendium.creature_detail(c)


@router.get("/potions")
def list_potions(q: str = "", rarity: str = "", source: str = ""):
    return compendium.search_potions(q, rarity, source)


@router.get("/potions/{key}")
def get_potion(key: str):
    i = compendium.potions().get(key)
    if not i:
        raise HTTPException(404, "Unknown potion")
    return compendium.potion_detail(i)


@router.get("/conditions")
def list_conditions(q: str = ""):
    return compendium.search_conditions(q)


@router.get("/packs")
def get_packs():
    p = catalog.packs()
    return {"packs": p.packs, "errors": p.errors}


def _require_any_dm(user: User, db: Session, action: str) -> None:
    # Packs are shared by the whole server, so any DM may manage them.
    if db.scalar(select(Membership.id).where(Membership.user_id == user.id, Membership.role == "dm")) is None:
        raise HTTPException(403, f"Only a DM can {action} content packs")


def _status():
    p = catalog.packs()
    return {"packs": p.packs, "errors": p.errors}


@router.post("/packs/reload")
def reload_packs(user: User = Depends(current_user), db: Session = Depends(get_session)):
    """Re-read the pack files after editing them."""
    _require_any_dm(user, db, "reload")
    catalog.reload_packs()
    return _status()


@router.post("/packs", status_code=201)
def add_pack(body: packs.PackFile, user: User = Depends(current_user), db: Session = Depends(get_session)):
    """Save an uploaded pack into the packs folder. A pack with the same name is replaced."""
    _require_any_dm(user, db, "add")
    path = packs.save(body)
    catalog.reload_packs()
    return {**_status(), "file": path.name}


@router.delete("/packs/{key}", status_code=204)
def delete_pack(key: str, user: User = Depends(current_user), db: Session = Depends(get_session)):
    _require_any_dm(user, db, "remove")
    entry = next((p for p in catalog.packs().packs if p["key"] == key), None)
    if entry is None:
        raise HTTPException(404, "Unknown pack")
    packs.delete_file(entry["file"])
    catalog.reload_packs()
