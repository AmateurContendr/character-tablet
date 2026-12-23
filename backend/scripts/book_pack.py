"""Make a book pack (.bookpack) from a folder and check it the way the app does on upload.

    uv run python scripts/book_pack.py FOLDER OUT.bookpack

FOLDER holds book.json, chapters/ and, if the book has Library entries, pack.json with its pictures (the format is in
docs/book-packs.md). Nothing is written if the check finds a problem. The folder and the result hold the text of a book
someone owns: keep both out of this repository.
"""

from __future__ import annotations

import io
import subprocess
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi import HTTPException  # noqa: E402

from app.services import books  # noqa: E402

REPO = Path(__file__).resolve().parents[2]


def build(folder: Path) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for p in sorted(folder.rglob("*")):
            rel = p.relative_to(folder)
            if p.is_file() and not any(part.startswith(".") for part in rel.parts) and p.suffix != books.BOOK_EXT:
                zf.write(p, rel.as_posix())
    return buf.getvalue()


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__)
        return 2
    folder, out = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    if out.suffix != books.BOOK_EXT:
        print(f"The file name must end in {books.BOOK_EXT}")
        return 2
    if REPO in out.parents and subprocess.run(["git", "-C", str(REPO), "check-ignore", "-q", str(out)]).returncode:
        print("Write the book pack outside this repository: it is public.")
        return 2
    data = build(folder)
    try:
        book, chapters, pack, _ = books.read(data)
    except HTTPException as e:
        print(f"Problem: {e.detail}")
        return 1
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    print(f"{book.title} (id {book.key()}): {len(chapters)} chapters, {sum(len(t) for _, t in chapters):,} characters")
    if pack is not None:
        for kind in ("creatures", "statblocks", "items", "weapons", "spells", "maps", "locations", "factions"):
            rows = getattr(pack, kind)
            if rows:
                print(f"  {len(rows)} {kind}")
    print(f"Wrote {out} ({len(data) / 1024:,.0f} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
