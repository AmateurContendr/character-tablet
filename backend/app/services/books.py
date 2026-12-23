"""Book packs (.bookpack): a book the user owns, as its text plus the Library entries it introduces.

A ZIP (owner's spec, 2026-12-23; the format is documented in docs/book-packs.md):

    book.json      {"format": "dungeon-tablet-book/1", "title", "id", "chapters": [{"title", "file"}]}
    chapters/*.md  the text of each chapter, in Markdown
    pack.json      optional: the book's creatures, items, spells..., in the content-pack format, with any pictures and
                   maps it names next to it

The text is kept in the owner's account (models.Book) and only they can read it. The Library entries become a content
pack marked `private` (see packaccess): on the owner's account only, never handed to other accounts, never put inside a
campaign file. The app can write the same file back from what it stored, so the original needn't be kept.
"""

from __future__ import annotations

import io
import json
import zipfile
from typing import Any
from uuid import uuid4

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.content import bookfile, packs
from app.models import Book, BookChapter, PackInstall, User
from app.services import mappack, packaccess

BOOK_EXT = ".bookpack"
FORMAT = "dungeon-tablet-book/1"
MAX_CHAPTERS = 300  # a ZIP may hold 400 files (mappack.MAX_ENTRIES), pictures included
MAX_CHAPTER_CHARS = 2_000_000
# Parts of a content pack that set up campaigns, lean on other packs, or show to every DM on the server (calendars).
NOT_IN_BOOKS = ("includes", "addons", "templates", "calendars")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class ChapterRef(_Strict):
    title: str = Field(min_length=1, max_length=200)
    file: str = Field(min_length=1, max_length=200)

    @field_validator("file")
    @classmethod
    def _file(cls, v: str) -> str:
        if not v.lower().endswith((".md", ".txt")):
            raise ValueError("must be a Markdown (.md) file inside the book pack")
        return packs.check_path(v)


class BookFile(_Strict):
    title: str = Field(min_length=1, max_length=200)
    # What makes a later upload a new version of the same book. Left out: the title.
    id: str = Field(default="", max_length=80, pattern=r"^[a-z0-9-]*$")
    chapters: list[ChapterRef] = Field(min_length=1, max_length=MAX_CHAPTERS)

    def key(self) -> str:
        return self.id or packs.slug(self.title)[:80]


def is_book_pack(data: bytes) -> bool:
    if not data.startswith(b"PK"):
        return False
    z = mappack.SafeZip(data)
    return "book.json" in z.entries or z.top_folder() + "book.json" in z.entries


def _json(data: bytes, name: str) -> dict[str, Any]:
    try:
        raw = json.loads(data.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        raise HTTPException(422, f"{name} is not valid JSON: {e}") from None
    if not isinstance(raw, dict):
        raise HTTPException(422, f"{name} must be an object")
    return raw


Read = tuple[BookFile, list[bookfile.Chapter], packs.PackFile | None, dict[str, bytes]]


def read(data: bytes) -> Read:
    """Check a book pack completely before anything is written."""
    from app.services import tabletfiles

    z = mappack.SafeZip(data)
    root = "" if "book.json" in z.entries else z.top_folder()
    if root + "book.json" not in z.entries:
        raise HTTPException(422, "Not a book pack: book.json is missing")
    raw = _json(z.read(root + "book.json", 1024 * 1024), "book.json")
    if raw.pop("format", None) != FORMAT:
        raise HTTPException(422, f'book.json: "format" must be "{FORMAT}"')
    try:
        book = BookFile.model_validate(raw)
    except ValidationError as e:
        raise tabletfiles._validation(e, "book.json") from None
    chapters = []
    for ch in book.chapters:
        try:
            text = z.read(root + ch.file, 10 * 1024 * 1024).decode("utf-8-sig").replace("\r\n", "\n").strip()
        except UnicodeDecodeError:
            raise HTTPException(422, f"{ch.file}: must be UTF-8 text") from None
        if not text:
            raise HTTPException(422, f"{ch.file}: is empty")
        if len(text) > MAX_CHAPTER_CHARS:
            raise HTTPException(422, f"{ch.file}: is too long; split it into chapters")
        chapters.append((ch.title, text))
    if root + "pack.json" not in z.entries:
        return book, chapters, None, {}
    pack, files = tabletfiles.read_pack_zip(data)
    extra = [k for k in NOT_IN_BOOKS if getattr(pack, k)]
    if extra:
        raise HTTPException(422, f"pack.json: a book pack can't use {', '.join(extra)}")
    return book, chapters, pack, files


def append(db: Session, book: Book, chapters: list[bookfile.Chapter]) -> None:
    n, last = db.execute(
        select(func.count(), func.max(BookChapter.position)).where(BookChapter.book_id == book.id)
    ).one()
    if n + len(chapters) > MAX_CHAPTERS:
        raise HTTPException(422, f"A book can have at most {MAX_CHAPTERS} chapters.")
    start = 0 if last is None else last + 1
    for i, (title, body) in enumerate(chapters):
        db.add(BookChapter(book_id=book.id, position=start + i, title=title, body=body))


def store(db: Session, user: User, data: bytes, replace: bool = False) -> Book:
    """Put a book pack on the account. A book it already has (same id) is replaced, but only if asked to: that also
    drops chapters added or edited in the app."""
    parsed, chapters, pack, files = read(data)
    book = db.scalar(select(Book).where(Book.owner_id == user.id, Book.key == parsed.key()))
    if book is not None and not replace:
        raise HTTPException(409, f"You already have {book.title}. Upload it in Library › My books to replace it.")
    if book is None:
        book = Book(owner_id=user.id, key=parsed.key(), title=parsed.title)
        db.add(book)
        db.flush()
    else:
        book.title = parsed.title
        db.execute(delete(BookChapter).where(BookChapter.book_id == book.id))
    append(db, book, chapters)
    old = book.pack_key
    if pack is not None:
        # Its own identity, so it never lands on top of a content pack with the same name, and nobody can guess it.
        fresh = f"pack-book-{packs.slug(parsed.title)[:40].strip('-')}-{uuid4().hex}"
        key = old if old in packaccess.owned(db, user.id) else fresh
        pack = pack.model_copy(update={"name": parsed.title[:80], "pack_id": key, "private": True})
        # Written before the commit; if that fails, the file is a private pack nobody has, which is never shown.
        book.pack_key = packaccess.store(db, user, pack, files, commit=False, match_name=False)["key"]
    else:
        book.pack_key = None
    db.commit()
    if old and old != book.pack_key:
        drop_pack(db, user, old)
    return book


def drop_pack(db: Session, user: User, key: str | None) -> None:
    """Take a book's Library entries off the account. A campaign that runs on them keeps them working."""
    if key and key in packaccess.owned(db, user.id):
        packaccess.uninstall(db, user, key)


def library(db: Session, book: Book) -> dict[str, Any] | None:
    """What the book adds to the Library, or None if it has no entries (or its pack was removed on the Content page)."""
    from app.srd import catalog

    entry = next((p for p in catalog.packs().packs if p["key"] == book.pack_key), None) if book.pack_key else None
    if entry is None or book.pack_key not in packaccess.owned(db, book.owner_id):
        return None
    return {"key": entry["key"], "name": entry["name"], "counts": {k: n for k, n in entry["counts"].items() if n}}


def write(db: Session, book: Book) -> bytes:
    """The stored book as a .bookpack again."""
    from app.services import tabletfiles

    buf = io.BytesIO(tabletfiles.pack_file(book.pack_key) if library(db, book) else b"")
    rows = db.scalars(
        select(BookChapter).where(BookChapter.book_id == book.id).order_by(BookChapter.position, BookChapter.id)
    ).all()
    refs = [(ch, f"chapters/{i:03d}-{packs.slug(ch.title)[:60]}.md") for i, ch in enumerate(rows, 1)]
    index = {
        "format": FORMAT,
        "title": book.title,
        "id": book.key or packs.slug(book.title)[:80],
        "chapters": [{"title": ch.title, "file": f} for ch, f in refs],
    }
    with zipfile.ZipFile(buf, "a", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("book.json", json.dumps(index, indent=2, ensure_ascii=False))
        for ch, f in refs:
            zf.writestr(f, ch.body)
    return buf.getvalue()


def delete_private_packs(db: Session, keys: list[str]) -> None:
    """After an account is deleted: the files of its book packs, unless a campaign still runs on one."""
    from app.srd import catalog

    gone = [p["file"] for p in catalog.packs().packs if p["key"] in keys and p["private"]
            and not packaccess.in_use(db, p["key"])]
    for f in gone:
        packs.delete_file(f)
    if gone:
        catalog.reload_packs()


def pack_keys(db: Session, user_id: int) -> list[str]:
    return list(db.scalars(select(PackInstall.pack_key).where(PackInstall.user_id == user_id)))
