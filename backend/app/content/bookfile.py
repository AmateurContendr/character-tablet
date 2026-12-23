"""Turn a book the user owns into chapters of plain Markdown for Library › My books.

Reads Markdown, text, saved web pages (HTML) and PDFs with selectable text. Everything here works on the file the
user hands over; nothing is ever fetched from the web. Pictures, links and page menus are left out: only headings,
paragraphs, lists, tables and boxed text are kept, in the subset the app's Markdown renderer shows.
"""

from __future__ import annotations

import io
import re
from html.parser import HTMLParser
from pathlib import PurePath

MAX_PAGES = 1500
MAX_TEXT = 20_000_000  # characters of text in one file
PAGES_PER_CHAPTER = 10  # for a PDF without bookmarks

EXTENSIONS = {".md", ".markdown", ".txt", ".html", ".htm", ".pdf"}

Chapter = tuple[str, str]  # title, Markdown


class BookError(ValueError):
    """The file can't be read as a book; the message is shown to the user."""


# --- HTML -----------------------------------------------------------------------------------------------------------

_SKIP = {"script", "style", "noscript", "template", "svg", "nav", "button", "select", "textarea", "iframe", "head"}
_PAGE_FURNITURE = {"header", "footer"}  # only outside the main text
_VOID = {"br", "img", "hr", "input", "meta", "link", "source", "wbr", "col", "area", "base", "embed", "track"}
_BLOCKS = {"p", "div", "section", "article", "main", "figure", "figcaption", "dl", "dt", "dd", "body", "caption", "pre"}
_QUOTES = {"blockquote", "aside"}


class _Html(HTMLParser):
    def __init__(self, root: str | None):
        super().__init__(convert_charrefs=True)
        self.root = root  # keep only what is inside this element (main or article)
        self.inside = 0
        self.skip: list[str] = []
        self.blocks: list[str] = []
        self.buf: list[str] = []
        self.prefix = ""
        self.lists: list[list] = []  # [kind, count]
        self.quote = 0
        self.table: list[list[str]] | None = None
        self.table_depth = 0
        self.cell: list[str] | None = None

    def _on(self) -> bool:
        return not self.skip and (self.root is None or self.inside > 0)

    def _flush(self) -> None:
        text = re.sub(r"\s+", " ", "".join(self.buf)).strip()
        # Emphasis with nothing in it, or with spaces inside the marks, would show as stray asterisks.
        text = re.sub(r"\*\*\s*\*\*", "", text).strip()
        self.buf = []
        prefix, self.prefix = self.prefix, ""
        if text:
            self.blocks.append(("> " if self.quote and not prefix else "") + prefix + text)

    def handle_starttag(self, tag, attrs):
        if tag == self.root:
            self.inside += 1
        if tag in _VOID:
            if tag == "br" and self._on():
                if self.cell is not None:
                    self.cell.append(" ")
                else:
                    self._flush()
            return
        if self.skip:
            if tag == self.skip[0]:
                self.skip.append(tag)
            return
        if tag in _SKIP or (tag in _PAGE_FURNITURE and not self.inside):
            if self.cell is None:
                self._flush()
            self.skip.append(tag)
            return
        if not self._on():
            return
        if tag == "table":
            self.table_depth += 1
            if self.table_depth == 1:
                self._flush()
                self.table = []
        elif self.table is not None:
            if self.table_depth == 1 and tag == "tr":
                self.table.append([])
            elif self.table_depth == 1 and tag in ("td", "th"):
                if not self.table:
                    self.table.append([])
                self.cell = []
            elif self.cell is not None and tag in ("p", "div", "li"):
                self.cell.append(" ")
        elif re.fullmatch(r"h[1-6]", tag):
            self._flush()
            self.prefix = "#" * int(tag[1]) + " "
        elif tag in ("ul", "ol"):
            self._flush()
            self.lists.append([tag, 0])
        elif tag == "li":
            self._flush()
            if self.lists:
                self.lists[-1][1] += 1
            self.prefix = f"{self.lists[-1][1]}. " if self.lists and self.lists[-1][0] == "ol" else "- "
        elif tag in _QUOTES:
            self._flush()
            self.quote += 1
        elif tag in _BLOCKS:
            if not (self.prefix and not "".join(self.buf).strip()):  # a <p> right inside a <li> stays on its line
                self._flush()
        elif tag in ("strong", "b") and not self.prefix.startswith("#"):
            self.buf.append("**")
        elif tag in ("em", "i") and not self.prefix.startswith("#"):
            self.buf.append("*")

    def handle_endtag(self, tag):
        if self.skip:
            if tag == self.skip[-1]:
                self.skip.pop()
            return
        if tag == self.root and self.inside:
            self._flush()
            self.inside -= 1
            return
        if not self._on():
            return
        if tag == "table" and self.table_depth:
            self.table_depth -= 1
            if self.table_depth == 0:
                self._end_table()
        elif self.table is not None:
            if self.table_depth == 1 and tag in ("td", "th") and self.cell is not None:
                text = re.sub(r"\s+", " ", "".join(self.cell)).strip().replace("|", "/")
                self.table[-1].append(text)
                self.cell = None
        elif tag in ("ul", "ol"):
            self._flush()
            if self.lists:
                self.lists.pop()
        elif tag in _QUOTES:
            self._flush()
            self.quote = max(0, self.quote - 1)
        elif re.fullmatch(r"h[1-6]", tag) or tag == "li" or tag in _BLOCKS:
            self._flush()
        elif tag in ("strong", "b") and not self.prefix.startswith("#"):
            self.buf.append("**")
        elif tag in ("em", "i") and not self.prefix.startswith("#"):
            self.buf.append("*")

    def handle_data(self, data):
        if not self._on():
            return
        if self.table is not None:
            if self.cell is not None:
                self.cell.append(data)
        else:
            self.buf.append(data)

    def _end_table(self) -> None:
        rows = [r for r in self.table or [] if any(r)]
        self.table = None
        self.cell = None
        if not rows:
            return
        width = max(len(r) for r in rows)
        if width == 1:  # a one-column table is used for boxed text
            self.blocks.extend(f"> {r[0]}" for r in rows)
            return
        rows = [r + [""] * (width - len(r)) for r in rows]
        lines = [f"| {' | '.join(r)} |" for r in rows]
        lines.insert(1, "|" + " --- |" * width)
        self.blocks.append("\n".join(lines))


def _tidy(blocks: list[str]) -> str:
    """Blocks separated by blank lines, but list items and quoted lines kept together."""
    out = ""
    last = ""
    for b in blocks:
        kind = ">" if b.startswith(">") else "-" if re.match(r"(-|\d+\.) ", b) else ""
        out += ("" if not out else "\n" if kind and kind == last else "\n\n") + b
        last = kind
    return out


def html_to_markdown(html: str) -> str:
    """The readable text of a web page (its <main> or <article> if it has one), or of copied rich text."""
    low = html.lower()
    root = next((t for t in ("article", "main") if low.count(f"<{t}") == 1 and f"</{t}" in low), None)
    for r in dict.fromkeys((root, None)):
        p = _Html(r)
        p.feed(html)
        p.close()
        p._flush()
        if p.blocks:
            return _tidy(p.blocks)
    return ""


def _html_title(html: str) -> str:
    m = re.search(r"<title[^>]*>(.*?)</title>", html, re.I | re.S)
    if not m:
        return ""
    from html import unescape

    return re.sub(r"\s+", " ", unescape(m[1])).strip()


# --- Markdown -------------------------------------------------------------------------------------------------------


def split_chapters(text: str, fallback: str) -> tuple[str, list[Chapter]]:
    """Split Markdown at its biggest headings. A single top heading is the title of the whole text, and the next
    level down makes the chapters. Returns (that title or "", chapters)."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    title = ""
    for level in (1, 2):
        marks = list(re.finditer(rf"^{'#' * level}[ \t]+(.+?)[ \t#]*$", text, re.M))
        if len(marks) == 1 and level == 1 and not text[: marks[0].start()].strip():
            title = _plain(marks[0][1])
            text = text[marks[0].end() :].strip()
        elif len(marks) >= 2:
            out = []
            before = text[: marks[0].start()].strip()
            if before:
                out.append((title or "Introduction", before))
            for m, nxt in zip(marks, [*marks[1:], None], strict=True):
                body = text[m.end() : nxt.start() if nxt else len(text)].strip()
                out.append((_plain(m[1]), body))
            return title, out
    return title, [(title or fallback, text)] if text else []


def _plain(s: str) -> str:
    return re.sub(r"[*_`]+", "", s).strip()[:200] or "Untitled"


# --- PDF ------------------------------------------------------------------------------------------------------------


def _pdf_text(raw: str) -> str:
    """Join the lines of a PDF page back into paragraphs, and words cut by a hyphen at a line's end."""
    raw = raw.replace("\u00ad", "")
    raw = re.sub(r"(?<=[a-z])-\n(?=[a-z])", "", raw)
    out: list[str] = []
    for line in (re.sub(r"\s+", " ", x).strip() for x in raw.split("\n")):
        if not line:
            out.append("")
        elif out and out[-1] and not (re.search(r"[.!?:)”\"]$", out[-1]) and len(out[-1]) < 60) and (
            not re.match(r"[•●▪]", line)
        ):
            # Same paragraph, unless the line before was short and finished its sentence.
            out[-1] += " " + line
        else:
            out.append(line)
    return re.sub(r"\n{3,}", "\n\n", "\n\n".join(re.sub(r"^[•●▪]\s*", "- ", x) for x in out)).strip()


def _read_pdf(data: bytes) -> tuple[str, list[Chapter]]:
    from pypdf import PdfReader
    from pypdf.errors import PyPdfError

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted and not reader.decrypt(""):
            raise BookError("This PDF needs a password to open, so it can't be read.")
        if len(reader.pages) > MAX_PAGES:
            raise BookError(f"This PDF has more than {MAX_PAGES} pages. Split it and upload the parts.")
        pages: list[str] = []
        total = 0
        for page in reader.pages:
            pages.append(_pdf_text(page.extract_text() or ""))
            total += len(pages[-1])
            if total > MAX_TEXT:
                raise BookError("This PDF holds too much text for one book. Split it and upload the parts.")
        if not any(pages):
            raise BookError("This PDF is made of pictures of pages, with no text to read.")
        marks: list[tuple[str, int]] = []
        for entry in reader.outline:
            if not isinstance(entry, list):
                n = reader.get_destination_page_number(entry)
                if n is not None and n >= 0 and entry.title:
                    marks.append((_plain(str(entry.title)), n))
        meta = _plain(str(reader.metadata.title)) if reader.metadata and reader.metadata.title else ""
    except BookError:
        raise
    except (PyPdfError, ValueError, KeyError, TypeError, AttributeError, IndexError, RecursionError, OSError) as e:
        raise BookError("This PDF is damaged or uses something the app can't read.") from e

    # Bookmarks sharing a page, or out of order, can't cut the text cleanly: keep the first per page.
    cuts: list[tuple[str, int]] = []
    for t, n in marks:
        if not cuts or n > cuts[-1][1]:
            cuts.append((t, n))
    if len(cuts) < 2:
        step = PAGES_PER_CHAPTER
        last = len(pages)
        cuts = [(f"Pages {i + 1} to {min(i + step, last)}", i) for i in range(0, last, step)]
        if last <= step:
            cuts = [(meta or "Text", 0)]
    elif cuts[0][1] > 0:
        cuts.insert(0, ("Front pages", 0))
    out = []
    for i, (t, start) in enumerate(cuts):
        end = cuts[i + 1][1] if i + 1 < len(cuts) else len(pages)
        body = "\n\n".join(p for p in pages[start:end] if p)
        if body:
            out.append((t, body))
    return meta, out


# --- Any file -------------------------------------------------------------------------------------------------------


def _decode(data: bytes) -> str:
    for enc in ("utf-8-sig", "utf-16") if data[:2] in (b"\xff\xfe", b"\xfe\xff") else ("utf-8-sig", "cp1252"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    raise BookError("The text in this file can't be read. Save it as UTF-8 and try again.")


def read_book(filename: str, data: bytes) -> tuple[str, list[Chapter]]:
    """(title, chapters) of an uploaded file. Raises BookError with a message for the user."""
    path = PurePath(filename.replace("\\", "/"))
    ext = path.suffix.lower()
    stem = re.sub(r"[_\s]+", " ", path.stem).strip()[:200] or "My book"
    if data[:5] == b"%PDF-":
        meta, chapters = _read_pdf(data)
        title = meta or stem
    elif ext == ".pdf" or ext not in EXTENSIONS or b"\0" in data[:4096] and data[:2] not in (b"\xff\xfe", b"\xfe\xff"):
        raise BookError("Upload a PDF, a saved web page (.html), Markdown (.md) or a text file (.txt).")
    else:
        text = _decode(data)
        page_title = ""
        if ext in (".html", ".htm"):
            page_title = _html_title(text)[:200]
            text = html_to_markdown(text)
        if len(text) > MAX_TEXT:
            raise BookError("This file holds too much text for one book. Split it and upload the parts.")
        heading, chapters = split_chapters(text, page_title or stem)
        title = heading or page_title or stem
    if not chapters:
        raise BookError("There is no readable text in this file.")
    return title, chapters
