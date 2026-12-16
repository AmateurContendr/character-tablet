"""Homebrew in the Library: make a creature, spell, weapon or item, blank or from any Library entry; edit; delete.

Homebrew belongs to the account that made it, DM or player. It shows in the Library (labelled "User-created") for
its maker, everyone who shares a campaign with them (their DM, fellow players) and their friends (owner's choice,
2026-12-16); only the maker can change or delete it.
"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import current_user
from app.content import homebrew
from app.db import get_session
from app.models import HomebrewEntry, Membership, User
from app.services import compendium
from app.srd import catalog

router = APIRouter(prefix="/api/homebrew", tags=["homebrew"], dependencies=[Depends(current_user)])

Kind = Literal["creatures", "spells", "weapons", "items"]


def visible_owners(db: Session, user: User) -> set[int]:
    """Accounts whose homebrew this user sees: their own, everyone in a campaign with them, and their friends."""
    from app.api.social import friend_ids

    mine = select(Membership.campaign_id).where(Membership.user_id == user.id)
    others = db.scalars(select(Membership.user_id).where(Membership.campaign_id.in_(mine))).all()
    return {user.id, *others, *friend_ids(db, user.id)}


def can_see(key: str, owners: set[int]) -> bool:
    owner = homebrew.owner_of(key)
    return owner is None or owner in owners


def library_entry(kind: str, key: str) -> dict[str, Any] | None:
    lookup = {
        "creatures": catalog.creatures,
        "spells": catalog.spells,
        "weapons": catalog.weapons,
        "items": catalog.items_catalog,
        "potions": compendium.potions,
    }.get(kind)
    return lookup().get(key) if lookup else None


class HomebrewIn(BaseModel):
    kind: Kind
    data: dict[str, Any]
    based_on: str | None = None


class HomebrewUpdate(BaseModel):
    data: dict[str, Any]


def _out(e: HomebrewEntry) -> dict[str, Any]:
    return {
        "id": e.id,
        "key": homebrew.key_for(e.id),
        "kind": e.kind,
        "name": e.name,
        "based_on": e.based_on,
        "data": e.data,
        "created_at": e.created_at,
        "updated_at": e.updated_at,
    }


def _clean(kind: str, data: dict[str, Any]) -> dict[str, Any]:
    try:
        return homebrew.validate(kind, data)
    except ValidationError as e:
        problems = [f"{'.'.join(str(p) for p in err['loc']) or 'entry'}: {err['msg']}" for err in e.errors()]
        raise HTTPException(422, "; ".join(problems)[:2000]) from None


def _mine(db: Session, user: User, entry_id: int) -> HomebrewEntry:
    e = db.get(HomebrewEntry, entry_id)
    if e is None or e.owner_id != user.id:
        raise HTTPException(404, "Unknown homebrew entry")
    return e


@router.get("")
def list_mine(user: User = Depends(current_user), db: Session = Depends(get_session)):
    rows = db.scalars(select(HomebrewEntry).where(HomebrewEntry.owner_id == user.id))
    return sorted((_out(e) for e in rows), key=lambda r: (r["kind"], r["name"].lower()))


@router.get("/template")
def get_template(
    kind: Kind,
    source_kind: str = "",
    key: str = "",
    user: User = Depends(current_user),
    db: Session = Depends(get_session),
):
    """The fields for a new entry: blank, or copied from the Library entry `key` (found under `source_kind`, which
    defaults to `kind`; potions and food copy as items)."""
    if not key:
        return {"kind": kind, "based_on": None, "data": homebrew.template(kind, None)}
    entry = library_entry(source_kind or kind, key)
    if entry is None or not can_see(key, visible_owners(db, user)):
        raise HTTPException(404, "That Library entry doesn't exist")
    try:
        data = homebrew.template(kind, entry)
    except ValidationError:
        raise HTTPException(422, "That entry can't be used as a template for this kind of homebrew") from None
    return {"kind": kind, "based_on": key, "based_on_name": entry.get("name", ""), "data": data}


@router.get("/{entry_id}")
def get_one(entry_id: int, user: User = Depends(current_user), db: Session = Depends(get_session)):
    return _out(_mine(db, user, entry_id))


@router.post("", status_code=201)
def create(body: HomebrewIn, user: User = Depends(current_user), db: Session = Depends(get_session)):
    data = _clean(body.kind, body.data)
    e = HomebrewEntry(owner_id=user.id, kind=body.kind, name=data["name"], data=data, based_on=body.based_on)
    db.add(e)
    db.commit()
    homebrew.refresh(db)
    return _out(e)


@router.put("/{entry_id}")
def update(entry_id: int, body: HomebrewUpdate, user: User = Depends(current_user), db: Session = Depends(get_session)):
    e = _mine(db, user, entry_id)
    data = _clean(e.kind, body.data)
    e.data, e.name = data, data["name"]
    db.commit()
    homebrew.refresh(db)
    return _out(e)


@router.delete("/{entry_id}", status_code=204)
def delete(entry_id: int, user: User = Depends(current_user), db: Session = Depends(get_session)):
    e = _mine(db, user, entry_id)
    db.delete(e)
    db.commit()
    homebrew.refresh(db)
    return Response(status_code=204)
