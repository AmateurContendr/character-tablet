"""Map packs ("map-pack/1"): a ZIP with manifest.json and the images it names, plus pins as markers.

A map pack is the user's own data, like an uploaded image: nothing here ships with the app. The ZIP comes from the
user, so it is read defensively: entry names are checked for path traversal, sizes are capped before and while
reading (zip bombs), only the files the manifest names are read, and every image is sniffed and measured.

Images are stored under UPLOAD_DIR/campaign_<id>/ (outside the source tree) and served through the map routes.
"""

from __future__ import annotations

import io
import ipaddress
import json
import re
import socket
import ssl
import uuid
import zipfile
from dataclasses import dataclass
from http.client import HTTPConnection, HTTPSConnection
from http.client import HTTPException as HTTPProtocolError
from pathlib import Path, PurePosixPath
from typing import Any, Literal
from urllib.parse import urljoin, urlsplit

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session, object_session

from app.db import UPLOAD_DIR
from app.models import Location, Map, Pin
from app.schemas import PinType
from app.storage import delete_after_commit, write_atomic

SCHEMA = "map-pack/1"
MAX_ZIP_BYTES = 80 * 1024 * 1024  # the uploaded file
MAX_IMAGE_BYTES = 25 * 1024 * 1024  # one image
MAX_TOTAL_BYTES = 120 * 1024 * 1024  # everything read out of one ZIP
MAX_MANIFEST_BYTES = 1024 * 1024
MAX_ENTRIES = 400  # entries in one ZIP (an account export holds many packs)
MAX_RATIO = 200  # uncompressed / compressed, for entries over 1 MB
MAX_IMAGES = 8
MAX_MARKERS = 2000
MAX_SIDE = 20000  # pixels

IMAGE_MEDIA = {"png": "image/png", "jpg": "image/jpeg", "gif": "image/gif", "webp": "image/webp"}
_KEY = re.compile(r"^[A-Za-z0-9_-]{1,40}$")


def bad(msg: str, status: int = 422) -> HTTPException:
    return HTTPException(status, msg)


# ---- Images ----------------------------------------------------------------------------------------------------


def sniff_image(data: bytes) -> str:
    """The image type from its first bytes (never from a file name or a client's content type)."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    raise bad("Map images must be PNG, JPEG, GIF or WebP", 415)


def image_size(data: bytes, kind: str) -> tuple[int, int] | None:
    """Width and height read from the image header, or None if it can't be read."""
    try:
        if kind == "png" and data[12:16] == b"IHDR":
            return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
        if kind == "gif":
            return int.from_bytes(data[6:8], "little"), int.from_bytes(data[8:10], "little")
        if kind == "webp":
            chunk = data[12:16]
            if chunk == b"VP8X":
                return 1 + int.from_bytes(data[24:27], "little"), 1 + int.from_bytes(data[27:30], "little")
            if chunk == b"VP8L":
                b = int.from_bytes(data[21:25], "little")
                return 1 + (b & 0x3FFF), 1 + ((b >> 14) & 0x3FFF)
            if chunk == b"VP8 ":
                return int.from_bytes(data[26:28], "little") & 0x3FFF, int.from_bytes(data[28:30], "little") & 0x3FFF
        if kind == "jpg":
            i = 2
            while i + 9 < len(data):
                if data[i] != 0xFF:
                    i += 1
                    continue
                marker = data[i + 1]
                if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7 or marker == 0xFF:
                    i += 1 if marker == 0xFF else 2
                    continue
                length = int.from_bytes(data[i + 2 : i + 4], "big")
                if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                    return int.from_bytes(data[i + 7 : i + 9], "big"), int.from_bytes(data[i + 5 : i + 7], "big")
                i += 2 + length
    except IndexError:
        return None
    return None


@dataclass
class Image:
    data: bytes
    kind: str
    width: int
    height: int
    role: str = ""


def check_image(data: bytes, what: str = "Image") -> Image:
    if len(data) > MAX_IMAGE_BYTES:
        raise bad(f"{what} is too large ({MAX_IMAGE_BYTES // (1024 * 1024)} MB max)", 413)
    kind = sniff_image(data)
    size = image_size(data, kind)
    if not size or min(size) < 1:
        raise bad(f"{what}: couldn't read the image size")
    if max(size) > MAX_SIDE:
        raise bad(f"{what} is too big ({MAX_SIDE} pixels max per side)")
    return Image(data, kind, size[0], size[1])


def image_path(stored: str) -> Path | None:
    """The file of a stored image name, only if it is inside UPLOAD_DIR."""
    root = UPLOAD_DIR.resolve()
    p = (UPLOAD_DIR / stored).resolve()
    return p if root in p.parents and p.is_file() else None


def store_upload(cid: int, stem: str, img: Image) -> str:
    """Save an uploaded image (not a map image, e.g. a portrait) in the campaign's folder; returns its stored name."""
    folder = f"campaign_{cid}"
    (UPLOAD_DIR / folder).mkdir(parents=True, exist_ok=True)
    name = f"{folder}/{stem}_{uuid.uuid4().hex[:8]}.{img.kind}"
    write_atomic(UPLOAD_DIR / name, img.data)
    return name


def store_user_upload(uid: int, stem: str, img: Image) -> str:
    """Save an image that belongs to an account (its profile picture), not to a campaign."""
    (UPLOAD_DIR / "users").mkdir(parents=True, exist_ok=True)
    name = f"users/{stem}_{uid}_{uuid.uuid4().hex[:8]}.{img.kind}"
    write_atomic(UPLOAD_DIR / name, img.data)
    return name


def _store(cid: int, map_id: int, key: str, img: Image) -> str:
    folder = f"campaign_{cid}"
    (UPLOAD_DIR / folder).mkdir(parents=True, exist_ok=True)
    name = f"{folder}/map_{map_id}_{key}_{uuid.uuid4().hex[:8]}.{img.kind}"
    write_atomic(UPLOAD_DIR / name, img.data)
    return name


def map_images(m: Map) -> dict[str, dict[str, Any]]:
    """Every image of a map by key; maps from before map packs have only image_filename as "base"."""
    if m.images:
        return m.images
    if m.image_filename:
        return {"base": {"file": m.image_filename, "width": m.image_width, "height": m.image_height, "role": ""}}
    return {}


def delete_files(m: Map) -> None:
    files = {v["file"] for v in map_images(m).values()} | ({m.image_filename} if m.image_filename else set())
    delete_after_commit(object_session(m), [image_path(f) for f in files])


def set_image(m: Map, key: str, img: Image, role: str = "") -> None:
    """Store an image under a key (replacing the old file for that key). "base" is the default image."""
    images = dict(map_images(m))
    old = images.get(key)
    images[key] = {"file": _store(m.campaign_id, m.id, key, img), "width": img.width, "height": img.height}
    images[key]["role"] = role or (old or {}).get("role", "")
    if old and not any(v["file"] == old["file"] for k, v in images.items() if k != key):
        delete_after_commit(object_session(m), [image_path(old["file"])])
    m.images = images
    base = images.get("base")
    m.image_filename = base["file"] if base else None
    m.image_width = base["width"] if base else None
    m.image_height = base["height"] if base else None


def remove_image(m: Map, key: str) -> None:
    images = dict(map_images(m))
    if key == "base" and len(images) > 1:
        raise bad("Remove the other images first, or replace the base image")
    old = images.pop(key, None)
    if old is None:
        raise bad("No such image", 404)
    delete_after_commit(object_session(m), [image_path(old["file"])])
    m.images = images
    if key == "base":
        m.image_filename, m.image_width, m.image_height = None, None, None


# ---- Manifest --------------------------------------------------------------------------------------------------


class _M(BaseModel):
    # Unknown fields are ignored (packs may carry notes like "coordinateSystem"); floats must be finite.
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True, allow_inf_nan=False, populate_by_name=True)


class PackImage(_M):
    file: str = Field(min_length=1, max_length=200)
    width: int = Field(gt=0, le=MAX_SIDE)
    height: int = Field(gt=0, le=MAX_SIDE)
    role: str = Field(default="", max_length=100)

    @field_validator("file")
    @classmethod
    def plain_name(cls, v: str) -> str:
        # An image is named by a plain file name next to manifest.json: no folders, no "..".
        if "/" in v or "\\" in v or v in (".", "..") or ":" in v or any(ord(ch) < 32 for ch in v):
            raise ValueError("must be a plain file name next to manifest.json")
        return v


class PackMarker(_M):
    id: str = Field(min_length=1, max_length=100)
    label: str = Field(default="", max_length=200)
    type: PinType = "landmark"
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    confidence: Literal["high", "medium", "low"] | None = None
    # Dungeon Tablet extensions, written by its own export: visibility to players and the linked location.
    revealed: bool | None = None
    location: str | None = Field(default=None, max_length=200)


class Manifest(_M):
    schema_: Literal["map-pack/1"] = Field(alias="schema")
    id: str = Field(min_length=1, max_length=100, pattern=r"^[A-Za-z0-9_.-]+$")
    name: str = Field(min_length=1, max_length=200)
    images: dict[str, PackImage] = {}
    aspectRatio: float | None = Field(default=None, gt=0, le=100)  # noqa: N815 (the pack format's name)
    markers: list[PackMarker] = Field(default=[], max_length=MAX_MARKERS)
    # Dungeon Tablet extensions.
    revealed: bool | None = None
    isDefault: bool | None = None  # noqa: N815
    location: str | None = Field(default=None, max_length=200)

    @model_validator(mode="after")
    def keys(self) -> Manifest:
        if len(self.images) > MAX_IMAGES:
            raise ValueError(f"at most {MAX_IMAGES} images")
        for k in self.images:
            if not _KEY.match(k):
                raise ValueError(f"image key {k!r}: use letters, digits, - and _")
        if self.images and "base" not in self.images:
            raise ValueError('images must include "base", the default image')
        ids = [m.id for m in self.markers]
        if len(ids) != len(set(ids)):
            raise ValueError("marker ids must be unique")
        return self


def parse_manifest(raw: bytes) -> Manifest:
    if len(raw) > MAX_MANIFEST_BYTES:
        raise bad("manifest.json is too large")
    try:
        data = json.loads(raw.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        raise bad(f"manifest.json is not valid JSON: {e}") from None
    if not isinstance(data, dict):
        raise bad("manifest.json must be a JSON object")
    if data.get("schema") != SCHEMA:
        raise bad(f'Not a map pack: manifest.json "schema" must be "{SCHEMA}"')
    try:
        return Manifest.model_validate(data)
    except ValidationError as e:
        first = e.errors()[0]
        where = ".".join(str(p) for p in first["loc"])
        raise bad(f"manifest.json: {where}: {first['msg']}") from None


# ---- ZIP reading -----------------------------------------------------------------------------------------------


class SafeZip:
    """A user's ZIP with every entry name and size checked up front, and reads capped as they happen."""

    def __init__(self, data: bytes):
        if len(data) > MAX_ZIP_BYTES:
            raise bad(f"The file is too large ({MAX_ZIP_BYTES // (1024 * 1024)} MB max)", 413)
        try:
            self.zf = zipfile.ZipFile(io.BytesIO(data))
            infos = self.zf.infolist()
        except (zipfile.BadZipFile, ValueError, OSError):
            raise bad("Not a ZIP file") from None
        if len(infos) > MAX_ENTRIES:
            raise bad(f"The ZIP has too many files ({MAX_ENTRIES} max)")
        self.entries: dict[str, zipfile.ZipInfo] = {}
        for info in infos:
            # Windows normalizes backslashes in filename before validation.
            name = safe_entry_name(info.orig_filename)
            if info.is_dir():
                continue
            if info.flag_bits & 0x1:
                raise bad("Encrypted ZIP entries aren't supported")
            if info.file_size > 1024 * 1024 and info.file_size > MAX_RATIO * max(info.compress_size, 1):
                raise bad(f"{name}: suspicious compression ratio")
            if name in self.entries:
                raise bad(f"{name}: duplicate entry")
            self.entries[name] = info
        self.read_total = 0

    def read(self, name: str, limit: int) -> bytes:
        info = self.entries.get(name)
        if info is None:
            raise bad(f"{name} is missing from the ZIP")
        if info.file_size > limit:
            raise bad(f"{name} is too large ({limit // (1024 * 1024) or 1} MB max)", 413)
        try:
            with self.zf.open(info) as f:
                data = f.read(limit + 1)  # the header's size can lie: cap the real read too
        except (zipfile.BadZipFile, RuntimeError, OSError, EOFError, zipfile.LargeZipFile):
            raise bad(f"{name}: couldn't be read from the ZIP") from None
        if len(data) > limit:
            raise bad(f"{name} is too large", 413)
        self.read_total += len(data)
        if self.read_total > MAX_TOTAL_BYTES:
            raise bad("The ZIP holds too much data", 413)
        return data

    def top_folder(self) -> str:
        """ "" or "folder/" when every entry sits inside one top-level folder (a zipped folder)."""
        tops = {n.split("/", 1)[0] for n in self.entries}
        if len(tops) == 1 and all("/" in n for n in self.entries):
            return tops.pop() + "/"
        return ""


def safe_entry_name(raw: str) -> str:
    """Reject absolute paths, drive letters, backslashes, "..", empty and control characters in a ZIP entry."""
    if not raw or "\\" in raw or raw.startswith("/") or ":" in raw or any(ord(ch) < 32 for ch in raw):
        raise bad(f"Unsafe file name in ZIP: {raw[:100]!r}")
    parts = PurePosixPath(raw.rstrip("/")).parts
    if not parts or any(p in ("..", ".", "") for p in parts) or len(parts) > 8:
        raise bad(f"Unsafe file name in ZIP: {raw[:100]!r}")
    return "/".join(parts)


@dataclass
class Pack:
    manifest: Manifest
    images: dict[str, Image]


def read_pack(z: SafeZip, prefix: str = "") -> Pack:
    """The pack whose manifest.json is at prefix (ZIP root by default). Unlisted files (README.txt) are ignored."""
    if prefix + "manifest.json" not in z.entries:
        raise bad("Not a map pack: manifest.json is missing")
    manifest = parse_manifest(z.read(prefix + "manifest.json", MAX_MANIFEST_BYTES))
    images = {}
    for key, spec in manifest.images.items():
        img = check_image(z.read(prefix + spec.file, MAX_IMAGE_BYTES), spec.file)
        img.role = spec.role
        images[key] = img
    return Pack(manifest, images)


def read_pack_bytes(data: bytes) -> Pack:
    z = SafeZip(data)
    return read_pack(z, z.top_folder())


# ---- Create maps -----------------------------------------------------------------------------------------------


def _locations(db: Session, cid: int) -> dict[str, int]:
    return {loc.name.lower(): loc.id for loc in db.scalars(select(Location).where(Location.campaign_id == cid))}


def create_from_pack(db: Session, cid: int, pack: Pack, written: list[str] | None = None) -> Map:
    """A new map (hidden from players unless the pack says otherwise) with the pack's images and markers as pins.
    Location names in Dungeon Tablet's own exports are linked to the campaign's locations of that name."""
    man = pack.manifest
    locs = _locations(db, cid)
    m = Map(
        campaign_id=cid,
        name=man.name,
        pack_id=man.id,
        revealed=bool(man.revealed),
        is_default=bool(man.isDefault) or None,
        location_id=locs.get((man.location or "").lower()),
    )
    db.add(m)
    db.flush()
    for key, img in pack.images.items():
        set_image(m, key, img, img.role)
    if written is not None:
        written.extend(v["file"] for v in map_images(m).values())
    for mk in man.markers:
        db.add(
            Pin(
                map_id=m.id,
                x=mk.x,
                y=mk.y,
                label=mk.label,
                type=mk.type,
                confidence=mk.confidence,
                marker_id=mk.id,
                revealed=True if mk.revealed is None else mk.revealed,
                location_id=locs.get((mk.location or "").lower()),
            )
        )
    if m.is_default:
        clear_other_defaults(db, m)
    db.flush()
    return m


def create_from_image(db: Session, cid: int, img: Image, name: str) -> Map:
    m = Map(campaign_id=cid, name=name, revealed=False)
    db.add(m)
    db.flush()
    set_image(m, "base", img)
    return m


def clear_other_defaults(db: Session, m: Map) -> None:
    for other in db.scalars(select(Map).where(Map.campaign_id == m.campaign_id, Map.id != m.id, Map.is_default)):
        other.is_default = None


# ---- Export ----------------------------------------------------------------------------------------------------


def _slug(text: str, fallback: str = "map") -> str:
    s = "".join(ch if ch.isalnum() else "-" for ch in text.lower())
    s = re.sub("-+", "-", s).strip("-")[:60]
    return s or fallback


def pack_files(m: Map, loc_names: dict[int, str]) -> dict[str, bytes]:
    """The map as map-pack files (manifest.json + images), with every pin as a marker. Missing image files are left
    out of the pack (and its manifest)."""
    images, files = {}, {}
    for key, spec in map_images(m).items():
        p = image_path(spec["file"])
        if p is None:
            continue
        data = p.read_bytes()
        kind = sniff_image(data)
        size = image_size(data, kind) or (spec.get("width") or 1, spec.get("height") or 1)
        fname = f"{key}.{kind}"
        files[fname] = data
        images[key] = {"file": fname, "width": size[0], "height": size[1], "role": spec.get("role") or ""}
    if images and "base" not in images:  # the base file was lost: promote another image
        first = next(iter(images))
        images["base"] = images.pop(first)
    manifest: dict[str, Any] = {
        "schema": SCHEMA,
        "id": re.sub(r"[^A-Za-z0-9_.-]", "-", m.pack_id or f"map-{m.id}")[:100] or f"map-{m.id}",
        "name": m.name,
        "images": images,
    }
    if "base" in images:
        manifest["aspectRatio"] = round(images["base"]["width"] / images["base"]["height"], 4)
    manifest["markers"] = [
        {
            "id": p.marker_id or f"pin-{p.id}",
            "label": p.label,
            "type": p.type or "landmark",
            "x": p.x,
            "y": p.y,
            "confidence": p.confidence or "high",
            "revealed": p.revealed is not False,
            **({"location": loc_names[p.location_id]} if p.location_id in loc_names else {}),
        }
        for p in sorted(m.pins, key=lambda p: p.id)
    ]
    manifest["revealed"] = m.revealed is not False
    if m.is_default:
        manifest["isDefault"] = True
    if m.location_id in loc_names:
        manifest["location"] = loc_names[m.location_id]
    files["manifest.json"] = json.dumps(manifest, indent=2, ensure_ascii=False).encode()
    return files


def write_files(zf: zipfile.ZipFile, prefix: str, files: dict[str, bytes]) -> None:
    for name, data in files.items():
        # Images are already compressed; store them as they are.
        kind = zipfile.ZIP_DEFLATED if name.endswith((".json", ".txt")) else zipfile.ZIP_STORED
        zf.writestr(prefix + name, data, compress_type=kind)


PACK_README = (
    "Map pack (map-pack/1) exported from Dungeon Tablet.\n"
    "Maps may contain copyrighted artwork. Keep exports for personal use.\n"
)


def pack_zip(m: Map, loc_names: dict[int, str]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        write_files(zf, "", {**pack_files(m, loc_names), "README.txt": PACK_README.encode()})
    return buf.getvalue()


def pack_filename(m: Map) -> str:
    return f"{_slug(m.name)}.mappack.zip"


# ---- Fetching an image from a URL ------------------------------------------------------------------------------

FETCH_TIMEOUT = 15


def _public_ip(host: str, port: int) -> str:
    """Resolve the host and refuse anything that isn't a public address (no loopback, private, link-local...)."""
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError):
        raise bad("Couldn't find that web address") from None
    addrs = {i[4][0] for i in infos}
    for a in addrs:
        ip = ipaddress.ip_address(a.split("%", 1)[0])
        if not ip.is_global or ip.is_multicast:
            raise bad("That address isn't on the public internet")
    return sorted(addrs)[0]


class _PinnedHTTPS(HTTPSConnection):
    """HTTPS to an address resolved (and checked) up front, still verifying the certificate for the host name."""

    def __init__(self, host: str, ip: str, port: int, timeout: float):
        super().__init__(host, port, timeout=timeout, context=ssl.create_default_context())
        self._ip = ip

    def connect(self) -> None:
        sock = socket.create_connection((self._ip, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)  # type: ignore[attr-defined]


class _PinnedHTTP(HTTPConnection):
    def __init__(self, host: str, ip: str, port: int, timeout: float):
        super().__init__(host, port, timeout=timeout)
        self._ip = ip

    def connect(self) -> None:
        self.sock = socket.create_connection((self._ip, self.port), self.timeout)


def fetch_image(url: str) -> Image:
    """Download one image the user pointed at (server side, so it is stored and works offline).

    http(s) only, public addresses only (checked on every redirect, and the connection goes to the checked
    address), at most 3 redirects, a size cap and a timeout. The response must sniff as an image."""
    for _ in range(4):
        parts = urlsplit(url)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            raise bad("Use an http:// or https:// image address")
        if parts.username or parts.password:
            raise bad("Addresses with a user name or password aren't supported")
        port = parts.port or (443 if parts.scheme == "https" else 80)
        ip = _public_ip(parts.hostname, port)
        cls = _PinnedHTTPS if parts.scheme == "https" else _PinnedHTTP
        conn = cls(parts.hostname, ip, port, FETCH_TIMEOUT)
        path = (parts.path or "/") + (f"?{parts.query}" if parts.query else "")
        try:
            conn.request("GET", path, headers={"User-Agent": "DungeonTablet-map-import", "Accept": "image/*"})
            resp = conn.getresponse()
            if resp.status in (301, 302, 303, 307, 308) and resp.getheader("Location"):
                url = urljoin(url, resp.getheader("Location"))
                continue
            if resp.status != 200:
                raise bad(f"The address answered {resp.status}")
            data = resp.read(MAX_IMAGE_BYTES + 1)
        except (OSError, ssl.SSLError, HTTPProtocolError) as e:
            raise bad(f"Couldn't download the image: {e.__class__.__name__}") from None
        finally:
            conn.close()
        return check_image(data, "The image")
    raise bad("Too many redirects")
