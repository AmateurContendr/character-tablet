"""Campaign maps: store their pictures, build them from map packs, and turn them back into map packs.

Pictures live in the uploads folder (CAMPAIGN_DATA_DIR/uploads, outside the source tree and gitignored), one
folder per user, campaign and map: maps/u<user>/c<campaign>/m<map>/. Nothing here is ever bundled with the app.
"""

from __future__ import annotations

import shutil
import uuid
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import UPLOAD_DIR
from app.models import PIN_CONFIDENCE, PIN_TYPES, Location, Map, MapImage, Pin
from app.services.mappack import SCHEMA, ImageFile, MapPackError, Pack, slug

PACK_README = (
    "Map pack (map-pack/1) exported from Character Tablet.\n"
    "Maps may contain copyrighted artwork. Keep exports for personal use.\n"
)


def map_folder(m: Map) -> Path:
    return Path("maps") / f"u{m.owner_user_id or 0}" / f"c{m.campaign_id}" / f"m{m.id}"


def image_path(img: MapImage) -> Path:
    """Absolute path of a stored picture. Stored names are made by the app, but check anyway."""
    p = (UPLOAD_DIR / img.filename).resolve()
    if UPLOAD_DIR.resolve() not in p.parents:
        raise MapPackError("Bad stored image path")
    return p


def store_image(db: Session, m: Map, key: str, f: ImageFile, role: str = "") -> MapImage:
    """Save a picture under `key`, replacing one with the same key."""
    if m.id is None:
        db.flush()
    folder = map_folder(m)
    (UPLOAD_DIR / folder).mkdir(parents=True, exist_ok=True)
    name = folder / f"{slug(key, 'image')}-{uuid.uuid4().hex[:8]}.{f.kind}"
    (UPLOAD_DIR / name).write_bytes(f.data)
    old = next((i for i in m.images if i.key == key), None)
    if old is not None:
        unlink(old.filename)
        old.filename, old.width, old.height, old.role = name.as_posix(), f.width, f.height, role
        return old
    img = MapImage(key=key, filename=name.as_posix(), width=f.width, height=f.height, role=role, sort=len(m.images))
    m.images.append(img)
    return img


def unlink(rel: str) -> None:
    p = (UPLOAD_DIR / rel).resolve()
    if UPLOAD_DIR.resolve() in p.parents:
        p.unlink(missing_ok=True)


def delete_files(m: Map) -> None:
    for img in m.images:
        unlink(img.filename)
    if m.image_filename:
        unlink(m.image_filename)
    # The folder belongs to this map alone.
    shutil.rmtree(UPLOAD_DIR / map_folder(m), ignore_errors=True)


def delete_campaign_files(campaign_id: int) -> None:
    root = UPLOAD_DIR / "maps"
    if root.is_dir():
        for user_dir in root.iterdir():
            shutil.rmtree(user_dir / f"c{campaign_id}", ignore_errors=True)


def base_image(m: Map) -> MapImage | None:
    return next((i for i in m.images if i.key == "base"), m.images[0] if m.images else None)


def create_from_pack(
    db: Session,
    campaign_id: int,
    owner_user_id: int | None,
    pack: Pack,
    *,
    name: str | None = None,
    location_id: int | None = None,
    visible_to_players: bool = False,
) -> Map:
    """A new map with every picture and marker of the pack. New maps start hidden from players."""
    mf = pack.manifest
    m = Map(
        campaign_id=campaign_id,
        owner_user_id=owner_user_id,
        name=(name or mf.name).strip()[:200] or mf.name,
        pack_id=mf.id,
        location_id=location_id,
        visible_to_players=visible_to_players,
    )
    db.add(m)
    db.flush()
    # "base" first, then the others in manifest order.
    for key in sorted(pack.images, key=lambda k: k != "base"):
        store_image(db, m, key, pack.images[key], mf.images[key].role)
    for mk in mf.markers:
        m.pins.append(
            Pin(
                x=mk.x,
                y=mk.y,
                label=mk.label,
                type=mk.type,
                confidence=mk.confidence or "",
                marker_key=mk.id,
                visible_to_players=True,
            )
        )
    db.flush()
    return m


def create_from_image(
    db: Session, campaign_id: int, owner_user_id: int | None, f: ImageFile, name: str, location_id: int | None = None
) -> Map:
    m = Map(
        campaign_id=campaign_id,
        owner_user_id=owner_user_id,
        name=name,
        location_id=location_id,
        visible_to_players=False,
    )
    db.add(m)
    db.flush()
    store_image(db, m, "base", f)
    db.flush()
    return m


def marker_ids(m: Map) -> dict[int, str]:
    """A unique marker id for every pin: its pack id if it has one, else one made from its label."""
    out: dict[int, str] = {}
    used: set[str] = set()
    for p in sorted(m.pins, key=lambda p: (not p.marker_key, p.id)):
        base = p.marker_key or f"pin-{slug(p.label, 'pin')}"[:90]
        mid, n = base, 2
        while mid in used:
            mid, n = f"{base}-{n}", n + 1
        used.add(mid)
        out[p.id] = mid
    return out


def to_pack(db: Session, m: Map) -> tuple[dict[str, Any], dict[str, bytes], dict[int, str]]:
    """The map as a map pack: (manifest, files by name, marker id of each pin id). Includes every pin as it is now,
    whether it came from a pack or was added or moved in the app."""
    images: dict[str, Any] = {}
    files: dict[str, bytes] = {}
    for img in m.images:
        ext = img.filename.rsplit(".", 1)[-1]
        fname = f"{slug(img.key, 'image')}.{ext}"
        files[fname] = image_path(img).read_bytes()
        images[img.key] = {"file": fname, "width": img.width, "height": img.height, "role": img.role}
    base = base_image(m)
    if base is None:
        raise MapPackError(f"Map {m.name!r} has no picture, so it can't be exported as a map pack")
    if "base" not in images:  # older maps: the first picture is the base
        images = {"base": images.pop(base.key), **images}
    ids = marker_ids(m)
    manifest = {
        "schema": SCHEMA,
        "id": m.pack_id or slug(m.name),
        "name": m.name,
        "images": images,
        "aspectRatio": round(base.width / base.height, 4),
        "coordinateSystem": "x and y are fractions (0-1) of image width and height, origin top-left; "
        "valid for every image in this pack",
        "markers": [
            {
                "id": ids[p.id],
                "label": p.label or (db.get(Location, p.location_id).name if p.location_id else ""),
                "type": p.type if p.type in PIN_TYPES else "landmark",
                "x": p.x,
                "y": p.y,
                **({"confidence": p.confidence} if p.confidence in PIN_CONFIDENCE else {}),
            }
            for p in sorted(m.pins, key=lambda p: p.id)
        ],
    }
    return manifest, files, ids


def maps_of(db: Session, campaign_id: int) -> list[Map]:
    return list(db.scalars(select(Map).where(Map.campaign_id == campaign_id).order_by(Map.id)))
