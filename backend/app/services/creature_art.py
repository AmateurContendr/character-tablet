"""Pictures for NPCs made from Library creatures.

A content-pack creature can carry its own portrait, and a pack can also give pictures to creatures it doesn't define
(`creature_pictures` in pack.json, keyed by Library creature key, e.g. SRD stat blocks). These are the user's own
files in their private packs; nothing here is shipped with the app. An NPC gets a copy kept with the campaign, so it
keeps the picture if the pack goes away.
"""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.content import packs
from app.services import mappack, packaccess
from app.srd import catalog


def source(db: Session, cid: int, key: str, sb: dict[str, Any]) -> tuple[str, str] | None:
    """(pack key, file) of the picture an NPC made from this creature in this campaign gets, if any."""
    if sb.get("portrait_file") and sb.get("document"):
        return sb["document"], sb["portrait_file"]
    pack_keys = packaccess.with_includes(packaccess.of_campaign(db, cid))
    return catalog.packs().creature_picture(key, pack_keys, sb.get("name") or "")


def copy_for_npc(db: Session, cid: int, npc_id: int, key: str) -> str | None:
    """Store the creature's picture for an NPC of this campaign; returns the stored name (None: no picture)."""
    sb = catalog.creatures().get(key) or {}
    found = source(db, cid, key, sb)
    if found is None:
        return None
    src = catalog.packs().sources.get(found[0])
    blob = packs.read_file(src[0], found[1]) if src else None
    if blob is None:
        return None
    try:
        img = mappack.check_image(blob, "Portrait")
    except HTTPException:
        return None
    return mappack.store_upload(cid, f"npc_{npc_id}", img)
