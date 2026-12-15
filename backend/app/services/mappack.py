"""Map packs ("map-pack/1"): read, validate and write them. No database or web code here.

A map pack is a ZIP with a manifest.json, one or more images named in it, and usually a README.txt (ignored).
The format is documented in docs/map-packs.md. Packs are the user's own data and are often someone else's artwork,
so the app never ships one; it only stores what a user uploads to their own account.

Everything from a ZIP is untrusted: entry names are checked for path traversal and links, sizes are capped before
and while reading, and images are recognised by their bytes, never by their names.
"""

from __future__ import annotations

import io
import json
import re
import stat
import zipfile
from dataclasses import dataclass, field
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from app.models import PIN_CONFIDENCE, PIN_TYPES

SCHEMA = "map-pack/1"

MAX_PACK_BYTES = 80 * 1024 * 1024  # the uploaded ZIP
MAX_IMAGE_BYTES = 25 * 1024 * 1024  # one image, unpacked
MAX_IMAGE_PIXELS = 100_000_000  # one image, width x height
MAX_IMAGE_SIDE = 20_000
MAX_MANIFEST_BYTES = 1024 * 1024
MAX_ENTRIES = 64
MAX_IMAGES = 8
MAX_MARKERS = 2000
# Every picture of a pack must have the base picture's shape, so one set of x/y fractions fits them all.
ASPECT_TOLERANCE = 0.02

IGNORED_NAMES = {"readme.txt", "readme.md", "readme"}


class MapPackError(ValueError):
    """The pack is not valid. The message is meant for the user."""


# ---- Images -------------------------------------------------------------------------------------------------

MEDIA_TYPES = {"png": "image/png", "jpg": "image/jpeg", "gif": "image/gif", "webp": "image/webp"}


def sniff_image(data: bytes) -> str:
    """The image's type ("png", "jpg", "gif", "webp") from its first bytes. SVG and anything else is refused."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    raise MapPackError("Map images must be PNG, JPEG, GIF or WebP")


def _jpeg_size(data: bytes) -> tuple[int, int] | None:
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
        # Start-of-frame markers carry the size; C4 (Huffman), C8 and CC (arithmetic coding) are not frames.
        if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
            return int.from_bytes(data[i + 7 : i + 9], "big"), int.from_bytes(data[i + 5 : i + 7], "big")
        i += 2 + length
    return None


def _webp_size(data: bytes) -> tuple[int, int] | None:
    chunk = data[12:16]
    if chunk == b"VP8X" and len(data) >= 30:
        return int.from_bytes(data[24:27], "little") + 1, int.from_bytes(data[27:30], "little") + 1
    if chunk == b"VP8L" and len(data) >= 25 and data[20] == 0x2F:
        b = int.from_bytes(data[21:25], "little")
        return (b & 0x3FFF) + 1, ((b >> 14) & 0x3FFF) + 1
    if chunk == b"VP8 " and len(data) >= 30 and data[23:26] == b"\x9d\x01\x2a":
        return int.from_bytes(data[26:28], "little") & 0x3FFF, int.from_bytes(data[28:30], "little") & 0x3FFF
    return None


def image_size(data: bytes, kind: str) -> tuple[int, int]:
    """Width and height in pixels, read from the image header."""
    size: tuple[int, int] | None = None
    if kind == "png" and len(data) >= 24 and data[12:16] == b"IHDR":
        size = int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
    elif kind == "gif" and len(data) >= 10:
        size = int.from_bytes(data[6:8], "little"), int.from_bytes(data[8:10], "little")
    elif kind == "jpg":
        size = _jpeg_size(data)
    elif kind == "webp":
        size = _webp_size(data)
    if not size or size[0] < 1 or size[1] < 1:
        raise MapPackError("Couldn't read the image's size; the file may be damaged")
    return size


@dataclass
class ImageFile:
    data: bytes
    kind: str
    width: int
    height: int

    @property
    def media_type(self) -> str:
        return MEDIA_TYPES[self.kind]


def check_image(data: bytes, name: str = "the image") -> ImageFile:
    if len(data) > MAX_IMAGE_BYTES:
        raise MapPackError(f"{name} is too large ({MAX_IMAGE_BYTES // (1024 * 1024)} MB max)")
    try:
        kind = sniff_image(data)
        w, h = image_size(data, kind)
    except MapPackError as e:
        raise MapPackError(f"{name}: {e}") from None
    if w > MAX_IMAGE_SIDE or h > MAX_IMAGE_SIDE or w * h > MAX_IMAGE_PIXELS:
        raise MapPackError(f"{name} is too big ({w}×{h} pixels; {MAX_IMAGE_SIDE} pixels a side max)")
    return ImageFile(data, kind, w, h)


# ---- Manifest -----------------------------------------------------------------------------------------------

_KEY = r"^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$"
_ID = r"^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$"
_FILE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9 ._()-]{0,150}(/[A-Za-z0-9_][A-Za-z0-9 ._()-]{0,150}){0,3}$")
Fraction = Annotated[float, Field(ge=0, le=1, strict=True, allow_inf_nan=False)]


class _Model(BaseModel):
    # Unknown fields (such as "coordinateSystem") are allowed and ignored, so newer packs still import.
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True, populate_by_name=True)


class PackImage(_Model):
    file: str = Field(min_length=1, max_length=300)
    width: int = Field(ge=1, le=MAX_IMAGE_SIDE, strict=True)
    height: int = Field(ge=1, le=MAX_IMAGE_SIDE, strict=True)
    role: str = Field(default="", max_length=300)

    @field_validator("file")
    @classmethod
    def _safe_file(cls, v: str) -> str:
        if not _FILE.match(v) or any(part in (".", "..") for part in v.split("/")):
            raise ValueError("must be a plain file name inside the pack (no '..', no leading '/', no '\\')")
        return v


class PackMarker(_Model):
    id: str = Field(pattern=_ID)
    label: str = Field(default="", max_length=200)
    type: Literal[PIN_TYPES] = "landmark"  # type: ignore[valid-type]
    x: Fraction
    y: Fraction
    confidence: Literal[PIN_CONFIDENCE] | None = None  # type: ignore[valid-type]


class Manifest(_Model):
    schema_: Literal["map-pack/1"] = Field(alias="schema")
    id: str = Field(pattern=_ID)
    name: str = Field(min_length=1, max_length=200)
    images: dict[str, PackImage] = Field(min_length=1, max_length=MAX_IMAGES)
    aspectRatio: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    markers: list[PackMarker] = Field(default_factory=list, max_length=MAX_MARKERS)

    @model_validator(mode="after")
    def _check(self) -> Manifest:
        for key in self.images:
            if not re.match(_KEY, key):
                raise ValueError(f"image key {key!r} must be letters, digits, '-' or '_' (40 max)")
        if "base" not in self.images:
            raise ValueError('images must include "base", the picture shown by default')
        seen: set[str] = set()
        for m in self.markers:
            if m.id in seen:
                raise ValueError(f"marker id {m.id!r} is used twice")
            seen.add(m.id)
        base = self.images["base"]
        if self.aspectRatio is not None and abs(self.aspectRatio / (base.width / base.height) - 1) > ASPECT_TOLERANCE:
            raise ValueError(
                f"aspectRatio {self.aspectRatio} doesn't match the base image ({base.width}×{base.height})"
            )
        return self


def _describe(e: ValidationError) -> str:
    lines = []
    for err in e.errors()[:5]:
        where = ".".join(str(p) for p in err["loc"]) or "manifest"
        lines.append(f"{where}: {err['msg']}")
    more = len(e.errors()) - len(lines)
    return "; ".join(lines) + (f" (and {more} more)" if more > 0 else "")


def parse_manifest(raw: bytes | str | dict[str, Any]) -> Manifest:
    if isinstance(raw, bytes):
        if len(raw) > MAX_MANIFEST_BYTES:
            raise MapPackError("manifest.json is too large")
        try:
            raw = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise MapPackError("manifest.json must be UTF-8 text") from None
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError as e:
            raise MapPackError(f"manifest.json isn't valid JSON ({e.msg}, line {e.lineno})") from None
    if not isinstance(raw, dict):
        raise MapPackError("manifest.json must hold a JSON object")
    if raw.get("schema") != SCHEMA:
        raise MapPackError(f'manifest.json: "schema" must be "{SCHEMA}" (got {raw.get("schema")!r})')
    try:
        return Manifest.model_validate(raw)
    except ValidationError as e:
        raise MapPackError(f"manifest.json: {_describe(e)}") from None


# ---- ZIP files ----------------------------------------------------------------------------------------------


def safe_entry_name(info: zipfile.ZipInfo) -> str | None:
    """The entry's path, or None for a folder. Refuses absolute paths, '..', backslashes, drive letters, links and
    encrypted entries, so nothing in an archive can point outside it."""
    name = info.filename
    if "\x00" in name or "\\" in name or name.startswith("/") or re.match(r"^[A-Za-z]:", name):
        raise MapPackError(f"The ZIP has an unsafe file name: {name!r}")
    parts = name.rstrip("/").split("/")
    if any(p in ("", ".", "..") for p in parts):
        raise MapPackError(f"The ZIP has an unsafe file name: {name!r}")
    mode = info.external_attr >> 16
    if mode and stat.S_ISLNK(mode):
        raise MapPackError(f"The ZIP contains a link ({name!r}); links aren't allowed")
    if info.flag_bits & 0x1:
        raise MapPackError("Encrypted ZIP files aren't supported")
    return None if info.is_dir() else name.rstrip("/")


class SafeZip:
    """A ZIP opened for reading with every entry name checked up front and every read size-capped."""

    def __init__(self, source: bytes | io.IOBase, max_entries: int | None = None):
        max_entries = max_entries or MAX_ENTRIES
        try:
            self.zf = zipfile.ZipFile(io.BytesIO(source) if isinstance(source, bytes) else source)
        except (zipfile.BadZipFile, OSError):
            raise MapPackError("That file isn't a ZIP archive") from None
        infos = self.zf.infolist()
        if len(infos) > max_entries:
            raise MapPackError(f"The ZIP has too many files ({len(infos)}; {max_entries} max)")
        self.entries: dict[str, zipfile.ZipInfo] = {}
        for info in infos:
            name = safe_entry_name(info)
            if name is None:
                continue
            if name in self.entries:
                raise MapPackError(f"The ZIP has two files named {name!r}")
            self.entries[name] = info

    def read(self, name: str, limit: int) -> bytes:
        info = self.entries.get(name)
        if info is None:
            raise MapPackError(f"{name!r} is missing from the ZIP")
        if info.file_size > limit:
            raise MapPackError(f"{name} is too large ({limit // (1024 * 1024) or 1} MB max)")
        try:
            with self.zf.open(info) as f:
                data = f.read(limit + 1)
        except (zipfile.BadZipFile, OSError, RuntimeError, NotImplementedError, EOFError):
            raise MapPackError(f"Couldn't unpack {name}; the ZIP may be damaged") from None
        if len(data) > limit:  # the header lied about the size
            raise MapPackError(f"{name} is too large")
        return data


@dataclass
class Pack:
    manifest: Manifest
    images: dict[str, ImageFile] = field(default_factory=dict)  # by image key


def load_pack(z: SafeZip, folder: str = "") -> Pack:
    """Read and validate the pack whose manifest.json is at `folder` (a path inside the ZIP, "" for the top)."""
    prefix = f"{folder.rstrip('/')}/" if folder else ""
    manifest = parse_manifest(z.read(prefix + "manifest.json", MAX_MANIFEST_BYTES))
    pack = Pack(manifest)
    base = manifest.images["base"]
    for key, img in manifest.images.items():
        f = check_image(z.read(prefix + img.file, MAX_IMAGE_BYTES), img.file)
        if (f.width, f.height) != (img.width, img.height):
            raise MapPackError(
                f"manifest.json says {img.file} is {img.width}×{img.height}, but it is {f.width}×{f.height}"
            )
        if abs((f.width / f.height) / (base.width / base.height) - 1) > ASPECT_TOLERANCE:
            raise MapPackError(
                f"{img.file} has a different shape from the base image; every picture in a pack must have the "
                "same proportions so the pins line up"
            )
        pack.images[key] = f
    return pack


def read_pack(source: bytes | io.IOBase) -> Pack:
    """Open an uploaded map pack ZIP. The manifest may be at the top or inside one top-level folder."""
    z = SafeZip(source)
    if "manifest.json" in z.entries:
        return load_pack(z)
    nested = [n for n in z.entries if n.count("/") == 1 and n.endswith("/manifest.json")]
    if len(nested) == 1:
        return load_pack(z, nested[0].rsplit("/", 1)[0])
    raise MapPackError("No manifest.json in the ZIP; is it a map pack?")


def is_zip(data: bytes) -> bool:
    return data[:4] in (b"PK\x03\x04", b"PK\x05\x06")


def write_pack(manifest: dict[str, Any], files: dict[str, bytes], readme: str | None = None) -> bytes:
    """A map pack ZIP from a manifest (as a dict) and its image files (name -> bytes)."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        add_pack_to_zip(zf, "", manifest, files, readme)
    return buf.getvalue()


def add_pack_to_zip(
    zf: zipfile.ZipFile, folder: str, manifest: dict[str, Any], files: dict[str, bytes], readme: str | None = None
) -> None:
    prefix = f"{folder.rstrip('/')}/" if folder else ""
    zf.writestr(prefix + "manifest.json", json.dumps(manifest, indent=2, ensure_ascii=False))
    for name, data in files.items():
        # Images are already compressed; storing them saves time.
        zf.writestr(zipfile.ZipInfo(prefix + name, date_time=(2020, 1, 1, 0, 0, 0)), data, zipfile.ZIP_STORED)
    if readme:
        zf.writestr(prefix + "README.txt", readme)


def slug(text: str, fallback: str = "map") -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:60].strip("-")
    return s or fallback
