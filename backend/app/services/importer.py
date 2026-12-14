"""Import a whole campaign from one JSON file (locations, players, NPCs, items, session log).

The file is the DM's own data. Nothing in it is checked against or added to the SRD; it lands in the database like
anything typed into the app. The format is documented in docs/campaign-import.md. Everything is created in one
transaction: if any entry is invalid, nothing is imported.
"""

from __future__ import annotations

import re
from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app import schemas as S
from app.models import NPC, Campaign, Item, Location, Membership, Player, User
from app.services import money


class _Entry(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class ImportLocation(_Entry):
    name: str = Field(min_length=1, max_length=200)
    parent: str | None = None
    revealed: bool = False
    details: str = ""
    dm_notes: str = ""
    source: str = ""


class ImportNpc(S.NpcIn):
    location: str | None = None
    source: str = ""


class ImportItem(_Entry):
    name: str = Field(min_length=1, max_length=200)
    type: str = "gear"
    quantity: int = Field(default=1, ge=1)
    weight: float = Field(default=0, ge=0)
    value_cp: int = Field(default=0, ge=0)
    rarity: str = ""
    requires_attunement: bool = False
    description: str = ""
    owner: str | None = None  # a player or NPC name; otherwise read from the description, else the party fund


class StoryNote(_Entry):
    date: str = ""
    title: str = ""
    summary: str = ""


class CampaignImport(BaseModel):
    # Unknown top-level keys (such as a "_format" comment) are ignored; entries themselves are strict.
    model_config = ConfigDict(extra="ignore")
    campaign: S.CampaignIn
    locations: list[ImportLocation] = []
    players: list[S.PlayerIn] = []
    npcs: list[ImportNpc] = []
    items: list[ImportItem] = []
    story_notes: list[StoryNote] = []
    open_items: list[str] = []


_OWNER_HINT = re.compile(r"(?:\bGift to|\bOwner:)\s+([A-Z][\w'-]*)")


def _notes(data: CampaignImport) -> str:
    parts = [data.campaign.notes.strip()] if data.campaign.notes.strip() else []
    if data.story_notes:
        lines = [f"- {n.date} {n.title}: {n.summary}".replace("  ", " ").strip() for n in data.story_notes]
        parts.append("Session log\n" + "\n".join(lines))
    if data.open_items:
        parts.append("Open items\n" + "\n".join(f"- {x}" for x in data.open_items))
    return "\n\n".join(parts)


def _unique(names: list[str], what: str) -> None:
    seen: set[str] = set()
    for n in names:
        if n.lower() in seen:
            raise HTTPException(422, f"Two {what} are named {n!r}; names must be unique in an import")
        seen.add(n.lower())


def import_campaign(db: Session, data: CampaignImport, user: User) -> Campaign:
    from app.api.dm import _creature_data, _log_item_arrival, create_campaign

    _unique([x.name for x in data.locations], "locations")
    _unique([x.name for x in data.players] + [x.name for x in data.npcs], "characters")

    try:
        campaign = create_campaign(db, S.CampaignIn(**{**data.campaign.model_dump(), "notes": _notes(data)}))
        cid = campaign.id
        db.add(Membership(campaign_id=cid, user_id=user.id, role="dm"))

        # Locations: create all, then link parents by name.
        locs: dict[str, Location] = {}
        for x in data.locations:
            dm_notes = "\n\n".join(p for p in (x.dm_notes, f"Source: {x.source}" if x.source else "") if p)
            loc = Location(campaign_id=cid, name=x.name, details=x.details, dm_notes=dm_notes, revealed=x.revealed)
            db.add(loc)
            locs[x.name.lower()] = loc
        db.flush()
        for x in data.locations:
            if x.parent:
                parent = locs.get(x.parent.lower())
                if parent is None:
                    raise HTTPException(422, f"Location {x.name!r}: unknown parent {x.parent!r}")
                locs[x.name.lower()].parent_id = parent.id

        def loc_id(name: str | None, who: str) -> int | None:
            if not name:
                return None
            loc = locs.get(name.lower())
            if loc is None:
                raise HTTPException(422, f"{who}: unknown location {name!r}")
            return loc.id

        creatures: dict[str, Any] = {}
        for p in data.players:
            fields = _creature_data(db, cid, p)
            # The DM wrote the file, so a character's "notes" are the DM's notes on them and players never see them.
            # The player's own notes start empty.
            fields["dm_notes"] = "\n\n".join(x for x in (fields.get("dm_notes") or "", fields.get("notes") or "") if x)
            fields["notes"] = ""
            row = Player(campaign_id=cid, **fields)
            db.add(row)
            creatures[p.name.lower()] = row
        for n in data.npcs:
            body = S.NpcIn(**n.model_dump(exclude={"location", "source"}))
            fields = _creature_data(db, cid, body)
            fields["location_id"] = loc_id(n.location, f"NPC {n.name!r}") or fields.get("location_id")
            if n.source:
                fields["tags"] = [*fields.get("tags", []), f"source:{n.source}"]
            row = NPC(campaign_id=cid, **fields)
            db.add(row)
            creatures[n.name.lower()] = row
        db.flush()
        for row in creatures.values():
            money.inventory_container(db, row)

        fund = money.party_fund(db, cid)
        for it in data.items:
            owner_name = it.owner
            if owner_name is None:
                m = _OWNER_HINT.search(it.description)
                owner_name = m.group(1) if m and m.group(1).lower() in creatures else None
            if owner_name is not None and owner_name.lower() not in creatures:
                raise HTTPException(422, f"Item {it.name!r}: unknown owner {owner_name!r}")
            container = money.inventory_container(db, creatures[owner_name.lower()]) if owner_name else fund
            item = Item(
                campaign_id=cid,
                source="custom",
                container_id=container.id,
                **it.model_dump(exclude={"owner"}),
            )
            db.add(item)
            db.flush()
            _log_item_arrival(db, item, "Imported")
        db.commit()
    except Exception:
        db.rollback()
        raise
    return campaign
