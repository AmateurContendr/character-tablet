"""Library › My books: the text of books the user owns, to read and search in the app.

Private to one account (owner's request, 2026-12-23). A book is not a content pack: content packs are seen by
everyone in a campaign that uses them, and an adventure would give its secrets away. Nobody but the owner can list,
open or search a book: not their DM, players, friends, or a DM who is scrying. Every route goes through `_mine`.
"""

from __future__ import annotations

import re
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth.deps import current_user
from app.content import bookfile
from app.db import get_session
from app.models import Book, BookChapter, User
from app.services import books, tabletfiles

router = APIRouter(prefix="/api/books", tags=["books"], dependencies=[Depends(current_user)])

MAX_FILE_BYTES = 80 * 1024 * 1024
MAX_RESULTS = 60
NO_STORE = {"Cache-Control": "private, no-store"}


class BookIn(BaseModel):
    title: str = Field(min_length=1, max_length=200, pattern=r"\S")


class TextIn(BaseModel):
    title: str = Field(default="", max_length=200)
    body: str = Field(min_length=1, max_length=2_000_000, pattern=r"\S")


class ChapterUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200, pattern=r"\S")
    body: str | None = Field(default=None, max_length=2_000_000)
    move: int | None = Field(default=None, ge=-1, le=1)


class HtmlIn(BaseModel):
    html: str = Field(max_length=10_000_000)


def _mine(db: Session, user: User, book_id: int) -> Book:
    b = db.get(Book, book_id)
    if b is None or b.owner_id != user.id:
        raise HTTPException(404, "Unknown book")
    return b


def _chapter(db: Session, book: Book, chapter_id: int) -> BookChapter:
    ch = db.get(BookChapter, chapter_id)
    if ch is None or ch.book_id != book.id:
        raise HTTPException(404, "Unknown chapter")
    return ch


def _contents(db: Session, book: Book) -> list[dict[str, Any]]:
    rows = db.execute(
        select(BookChapter.id, BookChapter.title)
        .where(BookChapter.book_id == book.id)
        .order_by(BookChapter.position, BookChapter.id)
    )
    return [{"id": i, "title": t} for i, t in rows]


def _out(db: Session, book: Book) -> dict[str, Any]:
    return {"id": book.id, "title": book.title, "created_at": book.created_at,
            "chapters": _contents(db, book), "library": books.library(db, book)}


@router.get("")
def list_books(user: User = Depends(current_user), db: Session = Depends(get_session)):
    rows = db.execute(
        select(Book.id, Book.title, Book.created_at, func.count(BookChapter.id))
        .outerjoin(BookChapter, BookChapter.book_id == Book.id)
        .where(Book.owner_id == user.id)
        .group_by(Book.id)
    )
    out = [{"id": i, "title": t, "created_at": c, "chapter_count": n} for i, t, c, n in rows]
    return sorted(out, key=lambda b: b["title"].lower())


@router.post("", status_code=201)
def create_book(body: BookIn, user: User = Depends(current_user), db: Session = Depends(get_session)):
    b = Book(owner_id=user.id, title=body.title.strip())
    db.add(b)
    db.commit()
    return _out(db, b)


@router.post("/upload", status_code=201)
def upload(
    file: UploadFile = File(...),
    book_id: int | None = Form(None),
    replace: bool = Form(False),
    user: User = Depends(current_user),
    db: Session = Depends(get_session),
):
    """A new book from a file, or (with book_id) more chapters for one. Only the text is kept, not the file; a book
    pack (.bookpack) also brings its Library entries, and replaces the same book if `replace` is set (409 if not)."""
    book = _mine(db, user, book_id) if book_id is not None else None
    data = file.file.read(MAX_FILE_BYTES + 1)
    if len(data) > MAX_FILE_BYTES:
        raise HTTPException(413, f"Files can be at most {MAX_FILE_BYTES // (1024 * 1024)} MB.")
    if books.is_book_pack(data):
        if book is not None:
            raise HTTPException(422, "A book pack is a whole book. Upload it under Library › My books.")
        return _out(db, books.store(db, user, data, replace))
    try:
        title, chapters = bookfile.read_book(file.filename or "", data)
    except bookfile.BookError as e:
        raise HTTPException(422, str(e)) from None
    if book is None:
        book = Book(owner_id=user.id, title=title)
        db.add(book)
        db.flush()
    books.append(db, book, chapters)
    db.commit()
    return _out(db, book)


@router.post("/from-html")
def from_html(body: HtmlIn):
    """Copied rich text as Markdown, so pasted headings and tables survive. Nothing is stored."""
    return {"text": bookfile.html_to_markdown(body.html)}


@router.get("/{book_id}")
def get_book(book_id: int, user: User = Depends(current_user), db: Session = Depends(get_session)):
    return _out(db, _mine(db, user, book_id))


@router.patch("/{book_id}")
def rename_book(book_id: int, body: BookIn, user: User = Depends(current_user), db: Session = Depends(get_session)):
    b = _mine(db, user, book_id)
    b.title = body.title.strip()
    db.commit()
    return _out(db, b)


@router.delete("/{book_id}", status_code=204)
def delete_book(book_id: int, user: User = Depends(current_user), db: Session = Depends(get_session)):
    b = _mine(db, user, book_id)
    pack_key = b.pack_key
    db.delete(b)
    db.commit()
    books.drop_pack(db, user, pack_key)
    return Response(status_code=204)


@router.get("/{book_id}/download")
def download(book_id: int, user: User = Depends(current_user), db: Session = Depends(get_session)):
    """The whole book as a .bookpack: its text and Library entries, to keep or to upload again."""
    b = _mine(db, user, book_id)
    if not _contents(db, b):
        raise HTTPException(422, "This book has no chapters yet.")
    name = tabletfiles.download_name(b.title, books.BOOK_EXT)
    return Response(
        books.write(db, b),
        media_type=tabletfiles.MEDIA_TYPE,
        headers={"Content-Disposition": f'attachment; filename="{name}"', **NO_STORE},
    )


@router.get("/{book_id}/search")
def search(book_id: int, q: str, user: User = Depends(current_user), db: Session = Depends(get_session)):
    """Every place the words appear together, as {chapter_id, title, before, match, after}."""
    b = _mine(db, user, book_id)
    q = " ".join(q.split())
    if len(q) < 2:
        return {"results": [], "more": False}
    pattern = re.compile(r"\s+".join(re.escape(w) for w in q.split(" ")), re.I)
    rows = db.scalars(
        select(BookChapter).where(BookChapter.book_id == b.id).order_by(BookChapter.position, BookChapter.id)
    )
    out: list[dict[str, Any]] = []
    for ch in rows:
        text = re.sub(r"[*#>|]+|(?<!\w)_|_(?!\w)|-{3,}", "", ch.body)
        text = re.sub(r"\s+", " ", text)
        hits = list(pattern.finditer(text))
        if not hits and pattern.search(ch.title):
            out.append({"chapter_id": ch.id, "title": ch.title, "before": text[:120], "match": "", "after": ""})
        for m in hits:
            out.append({
                "chapter_id": ch.id, "title": ch.title,
                "before": text[max(0, m.start() - 60) : m.start()], "match": m[0],
                "after": text[m.end() : m.end() + 90],
            })
            if len(out) > MAX_RESULTS:
                return {"results": out[:MAX_RESULTS], "more": True}
    return {"results": out[:MAX_RESULTS], "more": len(out) > MAX_RESULTS}


@router.post("/{book_id}/chapters", status_code=201)
def add_text(book_id: int, body: TextIn, user: User = Depends(current_user), db: Session = Depends(get_session)):
    """Pasted text. With a title it is one chapter; without, its biggest headings split it."""
    b = _mine(db, user, book_id)
    if body.title.strip():
        chapters = [(body.title.strip(), body.body.strip())]
    else:
        _, chapters = bookfile.split_chapters(body.body, "Untitled")
        if not chapters:
            raise HTTPException(422, "There is a heading but no text under it.")
    books.append(db, b, chapters)
    db.commit()
    return _out(db, b)


@router.get("/{book_id}/chapters/{chapter_id}")
def get_chapter(
    book_id: int, chapter_id: int, response: Response,
    user: User = Depends(current_user), db: Session = Depends(get_session),
):
    ch = _chapter(db, _mine(db, user, book_id), chapter_id)
    response.headers.update(NO_STORE)
    return {"id": ch.id, "title": ch.title, "body": ch.body}


@router.patch("/{book_id}/chapters/{chapter_id}")
def update_chapter(
    book_id: int, chapter_id: int, body: ChapterUpdate,
    user: User = Depends(current_user), db: Session = Depends(get_session),
):
    b = _mine(db, user, book_id)
    ch = _chapter(db, b, chapter_id)
    if body.title is not None:
        ch.title = body.title.strip()
    if body.body is not None:
        ch.body = body.body.strip()
    if body.move:
        rows = list(db.scalars(
            select(BookChapter).where(BookChapter.book_id == b.id).order_by(BookChapter.position, BookChapter.id)
        ))
        i = rows.index(ch)
        j = i + body.move
        if 0 <= j < len(rows):
            rows[i], rows[j] = rows[j], rows[i]
            for n, row in enumerate(rows):
                row.position = n
    db.commit()
    return _out(db, b)


@router.delete("/{book_id}/chapters/{chapter_id}")
def delete_chapter(
    book_id: int, chapter_id: int, user: User = Depends(current_user), db: Session = Depends(get_session)
):
    b = _mine(db, user, book_id)
    db.delete(_chapter(db, b, chapter_id))
    db.commit()
    return _out(db, b)
