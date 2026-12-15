"""Export a campaign as one JSON file in the import format (docs/campaign-import.md), so it can be backed up,
moved to another server, or imported again as a new campaign.

It carries the campaign's content: notes, locations, characters (with wallets), NPCs, items, custom currencies and
the party fund. It doesn't carry history or people: no ledger, loot log, encounters, maps, accounts or per-player
NPC notes.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import schemas as S
from app.models import NPC, Campaign, Container, Creature, Currency, Item, Location, LoreDocument, Player
from app.services import money
from app.services.importer import EXPORT_FORMAT, ImportItem


def _fields(row: Any, model: type) -> dict[str, Any]:
    return {k: getattr(row, k) for k in model.model_fields if hasattr(row, k)}


def _unique_names(rows: list[Any]) -> dict[int, str]:
    """Import links things by name, so repeated names get " (2)", " (3)"... in the file."""
    out, seen = {}, {}
    for r in rows:
        base = r.name
        n = seen.get(base.lower(), 0) + 1
        seen[base.lower()] = n
        out[r.id] = base if n == 1 else f"{base} ({n})"
    return out


def _top_container(db: Session, container_id: int | None) -> Container | None:
    c = db.get(Container, container_id) if container_id else None
    while c is not None and c.parent_id:
        c = db.get(Container, c.parent_id)
    return c


def location_names(db: Session, cid: int) -> dict[int, str]:
    """Location id -> the (unique) name the export file uses for it."""
    return _unique_names(list(db.scalars(select(Location).where(Location.campaign_id == cid).order_by(Location.id))))


def export_campaign(db: Session, campaign: Campaign) -> dict[str, Any]:
    cid = campaign.id
    locations = list(db.scalars(select(Location).where(Location.campaign_id == cid).order_by(Location.id)))
    loc_names = _unique_names(locations)
    players = list(db.scalars(select(Player).where(Player.campaign_id == cid).order_by(Player.id)))
    npcs = list(db.scalars(select(NPC).where(NPC.campaign_id == cid).order_by(NPC.id)))
    names = _unique_names([*players, *npcs])

    def creature(row: Creature, model: type) -> dict[str, Any]:
        d = _fields(row, model)
        d["name"] = names[row.id]
        d.pop("location_id", None)
        d["location"] = loc_names.get(row.location_id) if row.location_id else None
        d["coins"] = money.balances(db, cid, f"creature:{row.id}")
        return d

    fund = money.party_fund(db, cid)
    items = []
    for it in db.scalars(select(Item).where(Item.campaign_id == cid).order_by(Item.id)):
        top = _top_container(db, it.container_id)
        if top is not None and top.type == "shop":
            continue  # shop stock belongs to the Shop add-on, which isn't exported
        d = _fields(it, ImportItem)
        if top is not None and top.owner_creature_id in names:
            d["owner"] = names[top.owner_creature_id]
        elif top is not None and top.owner_location_id in loc_names:
            d["location"] = loc_names[top.owner_location_id]
        elif top is None and it.location_id in loc_names:
            d["location"] = loc_names[it.location_id]
        items.append(d)  # anything else (party fund, unowned chests) goes to the party fund on import

    return {
        "format": EXPORT_FORMAT,
        "campaign": _fields(campaign, S.CampaignIn),
        "current_location": loc_names.get(campaign.current_location_id) if campaign.current_location_id else None,
        "currencies": [
            _fields(c, S.CurrencyIn)
            for c in db.scalars(select(Currency).where(Currency.campaign_id == cid, Currency.standard.is_(False)))
        ],
        "party_fund_coins": money.balances(db, cid, f"container:{fund.id}"),
        "locations": [
            {
                "name": loc_names[x.id],
                "parent": loc_names.get(x.parent_id) if x.parent_id else None,
                "revealed": x.revealed,
                "details": x.details,
                "dm_notes": x.dm_notes,
                "nicknames": x.nicknames or [],
                "population": x.population or "",
                "population_stats": x.population_stats or "",
            }
            for x in locations
        ],
        "players": [creature(p, S.PlayerIn) for p in players],
        "npcs": [creature(n, S.NpcIn) for n in npcs],
        "items": items,
        "lore": [
            _fields(d, S.LoreIn)
            for d in db.scalars(select(LoreDocument).where(LoreDocument.campaign_id == cid).order_by(LoreDocument.id))
        ],
    }
