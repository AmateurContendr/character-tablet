"""Dungeon Tablet's own file types, and the one Import that takes any of them.

    .tablet        one campaign: a ZIP with tablet.json, campaign.json (the campaign import format) and every map
                   as a map pack under maps/<nn>-<slug>/. A bare campaign JSON file (the older "<name>.campaign.json")
                   is still accepted.
    .tabletbackup  "Export my data": every campaign you run and your characters (account_data, "character-tablet-
                   export/1"). The older "dungeon-tablet-export-<date>.zip" is the same file.
    .bookpack      a book the user owns: its text and the Library entries it introduces (services.books).
    .tabletpack    a private content pack (content.packs): pack.json plus its pictures and map packs. A bare pack JSON
                   file is still accepted.

The file name's extension is only a label for people: what a file is comes from what is inside it.
"""

from __future__ import annotations

import io
import json
import zipfile
from datetime import UTC, datetime
from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy.orm import Session

from app.content import packs
from app.models import Campaign, User
from app.services import account_data, importer, mappack, views

CAMPAIGN_EXT = ".tablet"
BACKUP_EXT = ".tabletbackup"
PACK_EXT = ".tabletpack"
CAMPAIGN_FORMAT = "dungeon-tablet-campaign-file/1"
MEDIA_TYPE = "application/octet-stream"  # a ZIP inside, but it should keep its own extension when saved


def download_name(name: str, ext: str) -> str:
    return f"{mappack._slug(name, 'file')}{ext}"


def campaign_file(db: Session, c: Campaign) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        n_maps = account_data.write_campaign_folder(zf, db, c, "")
        index = {
            "format": CAMPAIGN_FORMAT,
            "name": c.name,
            "exported_at": datetime.now(UTC).isoformat(),
            "maps": n_maps,
            "note": account_data.COPYRIGHT_NOTE,
        }
        zf.writestr("tablet.json", json.dumps(index, indent=2, ensure_ascii=False))
    return buf.getvalue()


def _json(data: bytes) -> Any:
    try:
        return json.loads(data.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise HTTPException(
            422, "This file isn't a Dungeon Tablet file (.tablet, .tabletpack or .tabletbackup)"
        ) from None


def _validation(e: ValidationError, where: str) -> HTTPException:
    first = e.errors()[0]
    loc = ".".join(str(p) for p in first["loc"])
    return HTTPException(422, f"{where}: {loc}: {first['msg']}" if loc else f"{where}: {first['msg']}")


def _campaigns(created: list[Campaign]) -> list[dict[str, Any]]:
    return [{**views.columns(c), "role": "dm", "player_id": None} for c in created]


def _is_campaign_json(d: dict[str, Any]) -> bool:
    return d.get("format") == importer.EXPORT_FORMAT or "campaign" in d


def import_campaign_bytes(db: Session, data: bytes, user: User) -> Campaign:
    """A .tablet file (or an older campaign JSON file) as a new campaign the user runs."""
    if data.startswith(b"PK"):
        z = mappack.SafeZip(data)
        root = "" if "campaign.json" in z.entries else z.top_folder()
        if root + "campaign.json" not in z.entries:
            raise HTTPException(422, "Not a campaign file (.tablet): import backups and packs in Account settings")
        return account_data.create_all(db, [account_data.read_campaign_folder(z, root, "")], user)[0]
    raw = _json(data)
    if not isinstance(raw, dict) or not _is_campaign_json(raw):
        raise HTTPException(422, "Not a campaign file")
    try:
        body = importer.CampaignImport.model_validate(raw)
    except ValidationError as e:
        raise _validation(e, "campaign file") from None
    return importer.import_campaign(db, body, user)


def import_any(db: Session, data: bytes, user: User) -> dict[str, Any]:
    """Import whichever Dungeon Tablet file this is. Returns {"kind", "campaigns", "pack"} (and "book" for a
    book pack)."""
    from app.services import books

    if not data:
        raise HTTPException(422, "The file is empty")
    if data.startswith(b"PK"):
        z = mappack.SafeZip(data)
        top = z.top_folder()
        names = set(z.entries)

        def has(name: str) -> bool:
            return name in names or top + name in names

        if has("export.json"):
            return {"kind": "backup", "campaigns": _campaigns(account_data.import_export(db, data, user)), "pack": None}
        if has("book.json"):
            b = books.store(db, user, data)
            return {"kind": "book", "campaigns": [], "pack": None, "book": {"id": b.id, "title": b.title}}
        if has("campaign.json"):
            return {"kind": "campaign", "campaigns": _campaigns([import_campaign_bytes(db, data, user)]), "pack": None}
        if has("pack.json"):
            return _store_bundle(db, user, read_pack_bundle(data))
        if has("manifest.json"):
            return _store_pack(db, user, *_wrap_map_pack(data))
        raise HTTPException(422, "This ZIP isn't a Dungeon Tablet file (.tablet, .tabletpack or .tabletbackup)")
    raw = _json(data)
    if not isinstance(raw, dict):
        raise HTTPException(422, "This file isn't a Dungeon Tablet file")
    if _is_campaign_json(raw):
        return {"kind": "campaign", "campaigns": _campaigns([import_campaign_bytes(db, data, user)]), "pack": None}
    raw.pop("format", None)
    if "name" not in raw:
        raw = _wrap_loose_json(raw)
    try:
        pack = packs.PackFile.model_validate(raw)
    except ValidationError as e:
        raise _validation(e, "content pack") from None
    return _store_pack(db, user, pack, {})


def _wrap_loose_json(raw: dict[str, Any]) -> dict[str, Any]:
    """Older add-on files become a small content pack: a factions file ({"factions": [...]}) or a commission menu."""
    if isinstance(raw.get("factions"), list):
        return {"name": "Factions", "factions": raw["factions"]}
    if isinstance(raw.get("steps"), list):
        title = str(raw.get("title") or "Commission menu")[:120]
        return {"name": f"Menu: {title}"[:80], "commission_menus": [{"name": title, "menu": raw}]}
    raise HTTPException(422, "This file isn't a Dungeon Tablet file (.tablet, .tabletpack or .tabletbackup)")


# ---- .tabletpack ---------------------------------------------------------------------------------------------

PACK_FORMAT = "dungeon-tablet-pack/1"
MAX_PACK_JSON_BYTES = 20 * 1024 * 1024
_TRACKER_FILES = (".png", ".jpg", ".jpeg", ".gif", ".webp", "manifest.json")


def _zip_of(files: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as zf:  # pictures are compressed already
        for name, data in files.items():
            zf.writestr(name, data)
    return buf.getvalue()


def read_pack_zip(data: bytes) -> tuple[packs.PackFile, dict[str, bytes]]:
    """Check a .tabletpack completely (pack.json, every picture, map pack and tracker) before anything is written.
    Returns the pack and the files to keep (relative path -> bytes; each map or tracker folder as one ZIP)."""
    from app.services import addons

    z = mappack.SafeZip(data)
    root = "" if "pack.json" in z.entries else z.top_folder()
    if root + "pack.json" not in z.entries:
        raise HTTPException(422, "Not a content pack: pack.json is missing")
    raw = _json(z.read(root + "pack.json", MAX_PACK_JSON_BYTES))
    if not isinstance(raw, dict):
        raise HTTPException(422, "pack.json must be an object")
    raw.pop("format", None)
    try:
        pack = packs.PackFile.model_validate(raw)
    except ValidationError as e:
        raise _validation(e, "pack.json") from None
    files: dict[str, bytes] = {}
    for rel in pack.files():
        files[rel] = mappack.check_image(z.read(root + rel, mappack.MAX_IMAGE_BYTES), rel).data
    for m in pack.maps:
        try:
            mp = mappack.read_pack(z, root + m.folder)
        except HTTPException as e:
            raise HTTPException(e.status_code, f"map {m.name!r} ({m.folder}): {e.detail}") from None
        inner = {"manifest.json": z.read(root + m.folder + "manifest.json", mappack.MAX_MANIFEST_BYTES)}
        for key, spec in mp.manifest.images.items():
            inner[spec.file] = mp.images[key].data
        files[packs.folder_zip(m.folder)] = _zip_of(inner)
    for t in pack.trackers:
        prefix = root + t.folder
        inner = {
            n[len(prefix) :]: z.read(n, mappack.MAX_IMAGE_BYTES)
            for n in z.entries
            if n.startswith(prefix) and n.lower().endswith(_TRACKER_FILES)
        }
        if not inner:
            raise HTTPException(422, f"tracker {t.name!r}: {t.folder} is missing or holds no pictures")
        blob = _zip_of(inner)
        try:
            addons.read_tracker_pack(blob)
        except HTTPException as e:
            raise HTTPException(e.status_code, f"tracker {t.name!r} ({t.folder}): {e.detail}") from None
        files[packs.folder_zip(t.folder)] = blob
    return pack, files


INCLUDES_DIR = "includes/"


def read_pack_bundle(data: bytes) -> list[tuple[packs.PackFile, dict[str, bytes]]]:
    """A .tabletpack and the packs it carries inside (includes/<name>.tabletpack, one level deep), every one checked
    before anything is written. The included packs come first, the pack itself last."""
    main = read_pack_zip(data)
    z = mappack.SafeZip(data)
    root = "" if "pack.json" in z.entries else z.top_folder()
    inner: list[tuple[packs.PackFile, dict[str, bytes]]] = []
    for name in sorted(z.entries):
        if name.startswith(root + INCLUDES_DIR) and name.lower().endswith(PACK_EXT):
            blob = z.read(name, mappack.MAX_ZIP_BYTES)
            try:
                inner.append(read_pack_zip(blob))
            except HTTPException as e:
                raise HTTPException(e.status_code, f"{name[len(root) :]}: {e.detail}") from None
    names = {packs.slug(p.name) for p, _ in inner}
    for p, _ in inner:
        if p.includes and not {packs.slug(n) for n in p.includes} <= names:
            raise HTTPException(422, f"{p.name!r} (inside this pack) includes other packs; carry them in this file too")
    return [*inner, main]


def _store_bundle(db: Session, user: User, bundle: list[tuple[packs.PackFile, dict[str, bytes]]]) -> dict[str, Any]:
    from app.services import packaccess

    packaccess.check_includes(db, user, [p for p, _ in bundle])
    stored, resolved = [], {}
    pending = list(bundle[:-1])
    while pending:
        ready = next(
            (
                (p, f)
                for p, f in pending
                if all(packs.slug(n) in resolved or packaccess.owned_by_name(db, user.id, n) for n in p.includes)
            ),
            None,
        )
        if ready is None:
            raise HTTPException(422, "Included content packs contain a dependency cycle")
        pending.remove(ready)
        p, f = ready
        row = packaccess.store(db, user, p, f, dependency_keys=resolved)
        resolved[packs.slug(p.name)] = row["key"]
        stored.append(row)
    p, f = bundle[-1]
    stored.append(packaccess.store(db, user, p, f, dependency_keys=resolved))
    return {"kind": "pack", "pack": stored[-1], "included": stored[:-1], "campaigns": []}


def _store_pack(db: Session, user: User, pack: packs.PackFile, files: dict[str, bytes]) -> dict[str, Any]:
    return _store_bundle(db, user, [(pack, files)])


def pack_source(key: str) -> tuple[Any, packs.PackFile]:
    """The JSON file and parsed pack of a loaded pack, or 404."""
    from app.srd import catalog

    src = catalog.packs().sources.get(key)
    if src is None:
        raise HTTPException(404, "That content pack isn't loaded")
    return src


def pack_file(key: str, nested: bool = False) -> bytes:
    """A loaded pack as a .tabletpack: pack.json, its pictures, and each map or tracker as a folder."""
    path, pack = pack_source(key)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        body = {"format": PACK_FORMAT, **pack.model_dump(exclude_defaults=True)}
        zf.writestr("pack.json", json.dumps(body, indent=2, ensure_ascii=False))
        for rel in pack.files():
            blob = packs.read_file(path, rel)
            if blob is not None:
                zf.writestr(rel, blob, zipfile.ZIP_STORED)
        for f in [*pack.maps, *pack.trackers]:
            blob = packs.read_file(path, packs.folder_zip(f.folder))
            if blob is None:
                continue
            with zipfile.ZipFile(io.BytesIO(blob)) as inner:
                for info in inner.infolist():
                    zf.writestr(f.folder + info.filename, inner.read(info), zipfile.ZIP_STORED)
        if not nested:
            # The packs this one is built on travel inside it, so one file installs everything it needs.
            from app.srd import catalog

            for index, name in enumerate(pack.includes):
                key = pack.include_keys[index] if index < len(pack.include_keys) else f"pack-{packs.slug(name)}"
                if key in catalog.packs().sources:
                    zf.writestr(f"{INCLUDES_DIR}{packs.slug(name)}{PACK_EXT}", pack_file(key, nested=True))
    return buf.getvalue()


def pack_folder_bytes(key: str, kind: str, index: int) -> tuple[str, bytes]:
    """(name, ZIP bytes) of a map or tracker in a loaded pack."""
    path, pack = pack_source(key)
    rows = pack.maps if kind == "map" else pack.trackers
    if not 0 <= index < len(rows):
        raise HTTPException(404, f"That pack has no such {kind}")
    blob = packs.read_file(path, packs.folder_zip(rows[index].folder))
    if blob is None:
        raise HTTPException(404, f"The {kind}'s files are missing from the pack folder")
    return rows[index].name, blob


def _wrap_map_pack(data: bytes) -> tuple[packs.PackFile, dict[str, bytes]]:
    """An older single map pack ZIP becomes a content pack holding that one map."""
    z = mappack.SafeZip(data)
    top = z.top_folder()
    mp = mappack.read_pack(z, top)
    inner = {"manifest.json": z.read(top + "manifest.json", mappack.MAX_MANIFEST_BYTES)}
    for key, spec in mp.manifest.images.items():
        inner[spec.file] = mp.images[key].data
    folder = f"maps/{mappack._slug(mp.manifest.name)}/"
    pack = packs.PackFile(
        name=f"Map: {mp.manifest.name}"[:80], maps=[packs.PackFolder(name=mp.manifest.name, folder=folder)]
    )
    return pack, {packs.folder_zip(folder): _zip_of(inner)}


class FromPackIn(BaseModel):
    """Add something from a loaded content pack to a campaign: the pack's key and the entry's index."""

    pack: str = Field(min_length=1, max_length=120)
    index: int = Field(default=0, ge=0, le=1000)
