""" "Export my data": one ZIP with everything a user has in the app, and importing that ZIP on another install.

Layout of the ZIP (format "character-tablet-export/1"):

    export.json                      what is inside (format, user name, campaigns, characters)
    README.txt                       a personal-use note
    campaigns/01-<name>/campaign.json   a campaign the user runs as DM, in the campaign import format, plus "maps"
    campaigns/01-<name>/maps/01-<name>/ one map pack per map: manifest.json + its pictures (pins as they are now)
    characters/01-<name>.json        a character the user plays in someone else's campaign, with their own notes

Importing restores every DM campaign (as a new campaign the importing user runs) with its maps, pins, sharing
settings and links to locations. Characters in other people's campaigns are kept in the file for the user's
records; they can't be restored, because the campaign belongs to its DM.
"""

from __future__ import annotations

import io
import json
import zipfile
from datetime import UTC, datetime
from typing import IO, Any

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import schemas as S
from app.models import Campaign, Location, Map, Membership, Player, User
from app.services import exporter, importer, maps
from app.services.mappack import MapPackError, Pack, SafeZip, add_pack_to_zip, load_pack, slug

FORMAT = "character-tablet-export/1"
MAX_EXPORT_UPLOAD_BYTES = 500 * 1024 * 1024
MAX_EXPORT_ENTRIES = 5000
MAX_JSON_BYTES = 20 * 1024 * 1024
COPYRIGHT_NOTE = "Maps may contain copyrighted artwork. Keep exports for personal use."
README = (
    "Character Tablet data export (character-tablet-export/1).\n\n"
    f"{COPYRIGHT_NOTE}\n\n"
    "Import this file on any Character Tablet install (Account > Your data > Import) to restore your campaigns,\n"
    "notes and maps. Each folder under maps/ is a map pack (manifest.json + pictures).\n"
)


class ImportMapRef(BaseModel):
    model_config = ConfigDict(extra="ignore")
    pack: str | None = None  # folder of the map pack, relative to the campaign folder; None for a map with no picture
    name: str = Field(min_length=1, max_length=200)
    location: str | None = None
    visible_to_players: bool = False
    pins: dict[str, dict[str, Any]] = {}  # marker id -> {"location": name, "visible_to_players": bool}


class ExportCampaignRef(BaseModel):
    model_config = ConfigDict(extra="ignore")
    folder: str
    name: str = ""


class ExportIndex(BaseModel):
    model_config = ConfigDict(extra="ignore")
    format: str
    campaigns: list[ExportCampaignRef] = []
    characters: list[dict[str, Any]] = []


def _campaign_maps(db: Session, campaign: Campaign, zf: zipfile.ZipFile, folder: str) -> list[dict[str, Any]]:
    locations = list(db.scalars(select(Location).where(Location.campaign_id == campaign.id).order_by(Location.id)))
    loc_names = exporter._unique_names(locations)  # the same names campaign.json uses
    out = []
    for n, m in enumerate(maps.maps_of(db, campaign.id), start=1):
        ref: dict[str, Any] = {
            "pack": None,
            "name": m.name,
            "location": loc_names.get(m.location_id) if m.location_id else None,
            "visible_to_players": m.visible_to_players,
            "pins": {},
        }
        if m.images:
            manifest, files, ids = maps.to_pack(db, m)
            pack_dir = f"maps/{n:02d}-{slug(m.name)}"
            add_pack_to_zip(zf, f"{folder}/{pack_dir}", manifest, files, maps.PACK_README)
            ref["pack"] = pack_dir
            ref["pins"] = {
                ids[p.id]: {
                    "location": loc_names.get(p.location_id) if p.location_id else None,
                    "visible_to_players": p.visible_to_players,
                }
                for p in m.pins
            }
        out.append(ref)
    return out


def export_user(db: Session, user: User, out: IO[bytes]) -> None:
    """Write the user's export ZIP to `out`."""
    index: dict[str, Any] = {
        "format": FORMAT,
        "exported_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "username": user.username,
        "note": COPYRIGHT_NOTE,
        "campaigns": [],
        "characters": [],
    }
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("README.txt", README)
        rows = db.execute(
            select(Membership, Campaign)
            .join(Campaign, Campaign.id == Membership.campaign_id)
            .where(Membership.user_id == user.id)
            .order_by(Campaign.id)
        ).all()
        n_camp = n_char = 0
        for membership, campaign in rows:
            if membership.role == "dm":
                n_camp += 1
                folder = f"campaigns/{n_camp:02d}-{slug(campaign.name, 'campaign')}"
                data = exporter.export_campaign(db, campaign)
                data["maps"] = _campaign_maps(db, campaign, zf, folder)
                zf.writestr(f"{folder}/campaign.json", json.dumps(data, indent=2, ensure_ascii=False, default=str))
                index["campaigns"].append({"folder": folder, "name": campaign.name})
            elif membership.player_id:
                p = db.get(Player, membership.player_id)
                if p is None:
                    continue
                n_char += 1
                character = exporter._fields(p, S.PlayerIn)
                character.pop("dm_notes", None)  # the DM's notes on the character are the DM's, not the player's
                name = f"characters/{n_char:02d}-{slug(p.name, 'character')}.json"
                body = {"campaign": campaign.name, "character": character, "notes": p.notes or ""}
                zf.writestr(name, json.dumps(body, indent=2, ensure_ascii=False, default=str))
                index["characters"].append({"file": name, "name": p.name, "campaign": campaign.name})
        zf.writestr("export.json", json.dumps(index, indent=2, ensure_ascii=False))


def _read_json(z: SafeZip, name: str) -> Any:
    try:
        return json.loads(z.read(name, MAX_JSON_BYTES).decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise MapPackError(f"{name} isn't valid JSON") from None


def import_user(db: Session, user: User, source: bytes | IO[bytes]) -> dict[str, Any]:
    """Restore an export made by export_user. Everything is checked before anything is created, and everything is
    created in one transaction."""
    z = SafeZip(io.BytesIO(source) if isinstance(source, bytes) else source, max_entries=MAX_EXPORT_ENTRIES)
    if "export.json" not in z.entries:
        raise MapPackError("No export.json in the ZIP; is it a file made by Export my data?")
    try:
        index = ExportIndex.model_validate(_read_json(z, "export.json"))
    except ValidationError:
        raise MapPackError("export.json is damaged") from None
    if index.format != FORMAT:
        raise MapPackError(f'Unknown export format {index.format!r} (expected "{FORMAT}")')

    # 1. Read and check everything.
    plan: list[tuple[importer.CampaignImport, list[tuple[ImportMapRef, Pack | None]]]] = []
    for ref in index.campaigns:
        folder = ref.folder.strip("/")
        raw = _read_json(z, f"{folder}/campaign.json")
        try:
            data = importer.CampaignImport.model_validate(raw)
            refs = [ImportMapRef.model_validate(x) for x in (raw.get("maps") or [])]
        except ValidationError as e:
            raise MapPackError(f"{folder}/campaign.json: {e.errors()[0]['msg']}") from None
        packs = []
        for r in refs:
            try:
                packs.append((r, load_pack(z, f"{folder}/{r.pack.strip('/')}") if r.pack else None))
            except MapPackError as e:
                raise MapPackError(f"Map {r.name!r}: {e}") from None
        plan.append((data, packs))

    # 2. Create it all.
    written: list[str] = []  # picture files written so far, removed again if the import fails
    campaigns: list[Campaign] = []
    try:
        for data, packs in plan:
            c = importer.import_campaign(db, data, user, commit=False)
            campaigns.append(c)
            locs = {x.name.lower(): x.id for x in db.scalars(select(Location).where(Location.campaign_id == c.id))}

            def loc(name: str | None, what: str, locs: dict[str, int] = locs) -> int | None:
                if not name:
                    return None
                if name.lower() not in locs:
                    raise HTTPException(422, f"{what}: unknown location {name!r}")
                return locs[name.lower()]

            for r, pack in packs:
                where = loc(r.location, f"Map {r.name!r}")
                if pack is None:
                    m = Map(
                        campaign_id=c.id,
                        owner_user_id=user.id,
                        name=r.name,
                        location_id=where,
                        visible_to_players=r.visible_to_players,
                    )
                    db.add(m)
                    continue
                m = maps.create_from_pack(
                    db, c.id, user.id, pack, name=r.name, location_id=where, visible_to_players=r.visible_to_players
                )
                written += [i.filename for i in m.images]
                for p in m.pins:
                    extra = r.pins.get(p.marker_key) or {}
                    p.location_id = loc(extra.get("location"), f"Pin {p.label!r}")
                    p.visible_to_players = bool(extra.get("visible_to_players", True))
        db.commit()
    except Exception:
        db.rollback()
        for rel in written:
            maps.unlink(rel)
        raise
    return {
        "campaigns": [{"id": c.id, "name": c.name} for c in campaigns],
        "maps": sum(len(p) for _, p in plan),
        "characters_not_restored": len(index.characters),
    }
