""" "Export my data": one ZIP with everything a user can take to another install, and its import.

Layout (format "character-tablet-export/1"):

    export.json                          what's inside
    README.txt
    campaigns/<nn>-<slug>/campaign.json  each campaign the user runs as DM (the campaign import format)
    campaigns/<nn>-<slug>/maps/<nn>-<slug>/manifest.json + images   each of its maps as a map pack
    characters/<nn>-<slug>/campaign.json your characters in other people's campaigns: your own view of the
                                         character (never the DM's notes), as a one-character campaign
    homebrew/homebrew-pack.json          the creatures, spells, weapons and items you made in the Library, as a
                                         content pack (only if you made any)

Importing it creates every campaign again (you are DM of each), with its maps and pins. Everything is checked
before anything is written, and it all lands in one transaction.
"""

from __future__ import annotations

import io
import json
import zipfile
from datetime import UTC, datetime
from typing import Any

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import schemas as S
from app.models import Campaign, HomebrewEntry, Map, Membership, Player, User
from app.services import importer, mappack, money, views
from app.services.exporter import export_campaign, location_names
from app.services.importer import EXPORT_FORMAT

FORMAT = "character-tablet-export/1"
COPYRIGHT_NOTE = "Maps may contain copyrighted artwork. Keep exports for personal use."
README = f"""Dungeon Tablet export ({FORMAT}).

{COPYRIGHT_NOTE}

Import this ZIP on the Campaign Library page of any Dungeon Tablet install to restore your campaigns,
characters, notes and maps. Each folder under maps/ is a map pack (map-pack/1).
homebrew/homebrew-pack.json (if present) holds the homebrew you made in the Library as a content pack: add it in
Library › Your content packs › Add pack file.
"""


def _slug(i: int, name: str) -> str:
    return f"{i:02d}-{mappack._slug(name, 'item')}"


def _character_campaign(db: Session, p: Player, campaign: Campaign) -> dict[str, Any]:
    """A player's character as a one-character campaign file, from what the player may see of it."""
    sheet = views.own_character(db, p)
    fields = {k: sheet[k] for k in S.PlayerIn.model_fields if k in sheet and k not in ("dm_notes", "location_id")}
    coins = dict(money.balances(db, p.campaign_id, f"creature:{p.id}"))
    items: list[dict[str, Any]] = []

    def walk(tree: dict[str, Any]) -> None:
        for k, v in (tree.get("coins") or {}).items():
            coins[k] = coins.get(k, 0) + v
        for it in tree["items"]:
            items.append({k: it[k] for k in importer.ImportItem.model_fields if k in it and k not in ("owner",)})
            items[-1]["owner"] = p.name
        for kid in tree["containers"]:
            walk(kid)

    sheet_full = views.player_sheet(db, p)
    walk(sheet_full["inventory"])
    for c in sheet_full["other_containers"]:
        walk(c)
    return {
        "format": EXPORT_FORMAT,
        "campaign": {"name": f"{p.name} ({campaign.name})"[:200], "description": "", "notes": ""},
        "players": [{**fields, "coins": {k: v for k, v in coins.items() if v}}],
        "items": items,
    }


def _homebrew_pack(db: Session, user: User) -> dict[str, Any] | None:
    """The user's Library homebrew as a content pack file (it can be added back with "Add pack file")."""
    rows = list(db.scalars(select(HomebrewEntry).where(HomebrewEntry.owner_id == user.id).order_by(HomebrewEntry.id)))
    if not rows:
        return None
    pack: dict[str, Any] = {"name": f"Homebrew of {user.username or 'my account'}", "description": "User-created"}
    for kind in ("spells", "weapons", "items", "creatures"):
        pack[kind] = [r.data for r in rows if r.kind == kind]
    return pack


def build_export(db: Session, user: User) -> bytes:
    buf = io.BytesIO()
    index: dict[str, Any] = {
        "format": FORMAT,
        "exported_at": datetime.now(UTC).isoformat(),
        "note": COPYRIGHT_NOTE,
        "campaigns": [],
        "characters": [],
    }
    with zipfile.ZipFile(buf, "w") as zf:
        rows = db.execute(
            select(Membership, Campaign)
            .join(Campaign, Campaign.id == Membership.campaign_id)
            .where(Membership.user_id == user.id)
            .order_by(Campaign.id)
        ).all()
        n_c = n_p = 0
        for mem, c in rows:
            if mem.role == "dm":
                n_c += 1
                folder = f"campaigns/{_slug(n_c, c.name)}/"
                zf.writestr(folder + "campaign.json", json.dumps(export_campaign(db, c), indent=2, ensure_ascii=False))
                loc_names = location_names(db, c.id)
                maps = list(db.scalars(select(Map).where(Map.campaign_id == c.id).order_by(Map.id)))
                for i, m in enumerate(maps, 1):
                    mappack.write_files(zf, f"{folder}maps/{_slug(i, m.name)}/", mappack.pack_files(m, loc_names))
                index["campaigns"].append({"folder": folder, "name": c.name, "maps": len(maps)})
            elif mem.player_id:
                p = db.get(Player, mem.player_id)
                if p is None:
                    continue
                n_p += 1
                folder = f"characters/{_slug(n_p, p.name)}/"
                data = _character_campaign(db, p, c)
                zf.writestr(folder + "campaign.json", json.dumps(data, indent=2, ensure_ascii=False))
                index["characters"].append({"folder": folder, "name": p.name, "campaign": c.name})
        hb = _homebrew_pack(db, user)
        if hb:
            zf.writestr("homebrew/homebrew-pack.json", json.dumps(hb, indent=2, ensure_ascii=False))
            index["homebrew"] = "homebrew/homebrew-pack.json"
        zf.writestr("export.json", json.dumps(index, indent=2, ensure_ascii=False))
        zf.writestr("README.txt", README)
    db.commit()  # money.balances / views may create default rows
    return buf.getvalue()


def import_export(db: Session, data: bytes, user: User) -> list[Campaign]:
    z = mappack.SafeZip(data)
    root = z.top_folder() if "export.json" not in z.entries else ""
    if root + "export.json" not in z.entries:
        raise HTTPException(422, "Not a Dungeon Tablet export: export.json is missing")
    try:
        index = json.loads(z.read(root + "export.json", mappack.MAX_MANIFEST_BYTES))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise HTTPException(422, "export.json is not valid JSON") from None
    if not isinstance(index, dict) or index.get("format") != FORMAT:
        raise HTTPException(422, f'Not a Dungeon Tablet export: export.json "format" must be "{FORMAT}"')

    # Read and check everything first.
    rel = {n[len(root) :]: n for n in z.entries if n.startswith(root)}
    folders = sorted(
        n[: -len("campaign.json")]
        for n in rel
        if n.endswith("/campaign.json") and n.count("/") == 2 and n.startswith(("campaigns/", "characters/"))
    )
    plan: list[tuple[importer.CampaignImport, list[mappack.Pack]]] = []
    for folder in folders:
        try:
            body = importer.CampaignImport.model_validate_json(
                z.read(root + folder + "campaign.json", 20 * 1024 * 1024)
            )
        except ValidationError as e:
            first = e.errors()[0]
            where = ".".join(str(p) for p in first["loc"])
            raise HTTPException(422, f"{folder}campaign.json: {where}: {first['msg']}") from None
        packs = []
        map_dirs = sorted(
            n[: -len("manifest.json")]
            for n in rel
            if n.startswith(folder + "maps/") and n.endswith("/manifest.json") and n.count("/") == 4
        )
        for md in map_dirs:
            try:
                packs.append(mappack.read_pack(z, root + md))
            except HTTPException as e:
                raise HTTPException(e.status_code, f"{md}: {e.detail}") from None
        plan.append((body, packs))
    if not plan:
        raise HTTPException(422, "The export holds no campaigns or characters")

    written: list[str] = []
    created = []
    try:
        for body, packs in plan:
            c = importer.import_campaign(db, body, user, commit=False)
            for pack in packs:
                mappack.create_from_pack(db, c.id, pack, written)
            created.append(c)
        db.commit()
    except Exception:
        db.rollback()
        for f in written:
            p = mappack.image_path(f)
            if p:
                p.unlink(missing_ok=True)
        raise
    return created
