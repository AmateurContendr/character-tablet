"""Compendium browser (SRD 5.2.1 plus personal content packs) and content-pack status."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import current_user
from app.content import packs
from app.db import get_session
from app.models import CompendiumBookmark, Membership, User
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


@router.get("/items")
def list_items(
    q: str = "", kind: str = "", category: str = "", rarity: str = "", source: str = "", food: bool = False
):
    """Every item: mundane equipment, wondrous items and other magic items (filter with kind; food=true for Food)."""
    return compendium.search_items(q, kind, category, rarity, source, food)


@router.get("/items/{key}")
def get_item(key: str):
    i = catalog.items_catalog().get(key)
    if not i:
        raise HTTPException(404, "Unknown item")
    return compendium.item_detail(i)


@router.get("/conditions")
def list_conditions(q: str = ""):
    return compendium.search_conditions(q)


@router.get("/conditions/{key}")
def get_condition(key: str):
    c = catalog.conditions().get(key)
    if not c:
        raise HTTPException(404, "Unknown condition")
    return {"key": c["key"], "name": c["name"], "description": c.get("desc") or "", "source": compendium.SRD_SOURCE}


# --- Bookmarks: any compendium entry, per account; listed in the Bookmarks tab of Notes. ---

Kind = Literal["spells", "weapons", "creatures", "items", "potions", "conditions"]


def _entry_name(kind: str, key: str) -> str | None:
    found = {
        "spells": lambda: catalog.spells().get(key),
        "weapons": lambda: catalog.weapons().get(key),
        "creatures": lambda: catalog.creatures().get(key),
        "items": lambda: catalog.items_catalog().get(key),
        "potions": lambda: compendium.potions().get(key),
        "conditions": lambda: catalog.conditions().get(key),
    }[kind]()
    return found.get("name") if found else None


class BookmarkIn(BaseModel):
    kind: Kind
    key: str


def _bookmark_out(b: CompendiumBookmark) -> dict:
    return {"kind": b.kind, "key": b.key, "name": b.name, "created_at": b.created_at}


@router.get("/bookmarks")
def list_bookmarks(user: User = Depends(current_user), db: Session = Depends(get_session)):
    rows = db.scalars(select(CompendiumBookmark).where(CompendiumBookmark.user_id == user.id))
    return sorted((_bookmark_out(b) for b in rows), key=lambda b: (b["kind"], b["name"].lower()))


@router.post("/bookmarks", status_code=201)
def add_bookmark(body: BookmarkIn, user: User = Depends(current_user), db: Session = Depends(get_session)):
    name = _entry_name(body.kind, body.key)
    if not name:
        raise HTTPException(404, "That compendium entry doesn't exist")
    b = db.scalar(
        select(CompendiumBookmark).where(
            CompendiumBookmark.user_id == user.id,
            CompendiumBookmark.kind == body.kind,
            CompendiumBookmark.key == body.key,
        )
    )
    if not b:
        b = CompendiumBookmark(user_id=user.id, kind=body.kind, key=body.key, name=name)
        db.add(b)
        db.commit()
    return _bookmark_out(b)


@router.delete("/bookmarks/{kind}/{key}", status_code=204)
def remove_bookmark(kind: Kind, key: str, user: User = Depends(current_user), db: Session = Depends(get_session)):
    b = db.scalar(
        select(CompendiumBookmark).where(
            CompendiumBookmark.user_id == user.id, CompendiumBookmark.kind == kind, CompendiumBookmark.key == key
        )
    )
    if b:
        db.delete(b)
        db.commit()
    return Response(status_code=204)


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
