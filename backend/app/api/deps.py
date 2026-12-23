from __future__ import annotations

from collections.abc import Callable, Sequence
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app import schemas as S
from app.domain import tablerolls
from app.domain.tablerolls import TableRolls
from app.models import NPC, Campaign, Container, Creature, Encounter, Item, Location, Map, Player


def get_or_404(db: Session, model, obj_id: int, campaign_id: int | None = None):
    obj = db.get(model, obj_id)
    if obj is None or (campaign_id is not None and getattr(obj, "campaign_id", campaign_id) != campaign_id):
        raise HTTPException(404, f"{model.__name__} {obj_id} not found")
    return obj


def campaign_or_404(db: Session, cid: int) -> Campaign:
    return get_or_404(db, Campaign, cid)


REF_FIELDS: dict[str, type] = {
    "location_id": Location,
    "parent_id": None,  # resolved per model
    "owner_creature_id": Creature,
    "owner_location_id": Location,
    "container_id": Container,
    "attuned_to_id": Creature,
    "loot_container_id": Container,
    "creature_id": Creature,
    "current_location_id": Location,
    "found_location_id": Location,
}


def check_refs(db: Session, cid: int, data: dict[str, Any], parent_model=None, self_id: int | None = None) -> None:
    """Reject references to objects in another campaign (or missing ones), and self-parenting."""
    for field, model in REF_FIELDS.items():
        if field not in data or data[field] is None:
            continue
        model = model or parent_model
        if model is None:
            continue
        target = db.get(model, data[field])
        if target is None or target.campaign_id != cid:
            raise HTTPException(422, f"{field}={data[field]} does not exist in this campaign")
        if field == "parent_id" and self_id is not None and data[field] == self_id:
            raise HTTPException(422, "An object can't be its own parent")
    if parent_model is not None and data.get("parent_id") and self_id is not None:
        # Walk up to make sure we don't create a cycle.
        seen, cur = {self_id}, data["parent_id"]
        while cur:
            if cur in seen:
                raise HTTPException(422, "That parent would create a loop")
            seen.add(cur)
            cur = getattr(db.get(parent_model, cur), "parent_id", None)


# Fields a PATCH may clear by sending null. Any other null in a PATCH body is ignored.
CLEARABLE = {
    "location_id",
    "found_location_id",
    "parent_id",
    "container_id",
    "owner_creature_id",
    "owner_location_id",
    "attuned_to_id",
    "concentrating_on",
    "spellcasting_ability",
    "class_key",
    "statblock_key",
    "save_proficiencies",
    "loot_container_id",
    "initiative",
}


def apply_patch(obj, data: dict[str, Any]) -> None:
    for k, v in data.items():
        if v is None and k not in CLEARABLE:
            continue
        setattr(obj, k, v)


__all__ = ["get_or_404", "campaign_or_404", "check_refs", "apply_patch", "NPC", "Player", "Encounter", "Item", "Map"]


def roll_step(given: Sequence[S.RollIn], generate: Callable[[TableRolls], Any], stop: bool = False) -> dict[str, Any]:
    """Run a generator on the DM's own rolls: the next prompt, or the result once every roll is in."""
    try:
        return tablerolls.run(TableRolls([(r.key, r.value) for r in given], stop), generate)
    except tablerolls.BadRoll as err:
        raise HTTPException(422, str(err)) from err
