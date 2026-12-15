"""Extract the SRD 5.2.1 rules that Open5e's srd-2024 API does not serve, from the official SRD 5.2.1 PDF.

Open5e's API has no "Gameplay Toolbox" entries or magic item values, so the encounter-building table
(SRD 5.2.1 › Gameplay Toolbox › Combat Encounters › Combat Encounter Difficulty › "XP Budget per Character",
page 201) and the magic item values (SRD 5.2.1 › Magic Items › Magic Item Rarity › "Magic Item Rarities and
Values", page 205) are read here from the
official PDF ("SRD_CC_v5.2.1.pdf", Wizards of the Coast, CC-BY-4.0). Open5e keeps a copy of that exact PDF as the
reference for its srd-2024 data: github.com/open5e/open5e-api, data/raw_sources/srd_5_2/SRD_CC_v5.2.1.pdf.
The script refuses any other file (SHA-256 check) and writes srd521_toolbox.json, one entry per rule, in the same
shape as the Open5e rules snapshot. The app never reads the PDF at runtime.

Usage (from backend/, needs poppler's `pdftotext`):
    uv run python scripts/extract_srd521_pdf.py /path/to/SRD_CC_v5.2.1.pdf
"""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

PDF_SHA256 = "8974902d109d6e63672d7c490bde9ccf052410503d9cfa768237154fbc5e3d87"
PDF_SOURCE = "github.com/open5e/open5e-api › data/raw_sources/srd_5_2/SRD_CC_v5.2.1.pdf"
OUT = Path(__file__).resolve().parent.parent / "app" / "srd" / "data" / "srd521_toolbox.json"


def budget_table(text: str) -> list[tuple[int, str, str, str]]:
    """Rows (level, low, moderate, high) of the XP Budget per Character table, as printed."""
    start = text.index("XP Budget per Character")
    rows: dict[int, tuple[int, str, str, str]] = {}
    # In the two-column layout each table row is the right-hand end of a line: level, then three XP numbers.
    for line in text[start:].splitlines()[:60]:
        m = re.search(r"\s(\d{1,2})\s+([\d,]+)\s+([\d,]+)\s+([\d,]+)\s*$", line)
        if m and 1 <= int(m[1]) <= 20 and int(m[1]) not in rows:
            rows[int(m[1])] = (int(m[1]), m[2], m[3], m[4])
    if sorted(rows) != list(range(1, 21)):
        raise ValueError(f"Could not read all 20 rows of the XP Budget per Character table: {sorted(rows)}")
    return [rows[lv] for lv in range(1, 21)]


RARITIES = ("Common", "Uncommon", "Rare", "Very Rare", "Legendary", "Artifact")


def rarity_values(text: str) -> tuple[list[tuple[str, str]], list[str]]:
    """Rows (rarity, value) of the Magic Item Rarities and Values table (SRD 5.2.1 › Magic Items › Magic Item
    Rarity, page 205), as printed, plus the footnote lines under it."""
    start = text.index("Magic Item Rarities and Values")
    lines = text[start:].splitlines()[:12]
    found: dict[str, str] = {}
    for line in lines:
        # Two pairs per printed line: "Common   100 GP   Very Rare   40,000 GP", then the right-hand text column.
        for m in re.finditer(r"(Very Rare|Common|Uncommon|Rare|Legendary|Artifact)\s+([\d,]+ GP|Priceless)", line):
            found.setdefault(m[1], m[2])
    if sorted(found) != sorted(RARITIES):
        raise ValueError(f"Could not read the Magic Item Rarities and Values table: {found}")
    notes = []
    for line in lines:
        m = re.match(r"\s*(\*Halve the value[^.]*\.|The value of a Spell Scroll is double what it costs)", line)
        if m:
            # The right-hand text column runs on after the second note, so only its first clause is kept.
            notes.append(m[1] if m[1].endswith(".") else m[1] + " to scribe the scroll.")
    return [(r, found[r]) for r in RARITIES], notes


def main(pdf: Path) -> None:
    digest = hashlib.sha256(pdf.read_bytes()).hexdigest()
    if digest != PDF_SHA256:
        sys.exit(f"{pdf} is not the expected SRD_CC_v5.2.1.pdf (sha256 {digest})")
    text = subprocess.run(["pdftotext", "-layout", str(pdf), "-"], check=True, capture_output=True, text=True).stdout
    rows = budget_table(text)
    values, value_notes = rarity_values(text)
    table = "\n".join(
        ["| Party's Level | Low | Moderate | High |", "|---|---|---|---|"]
        + [f"| {lv} | {lo} | {mo} | {hi} |" for lv, lo, mo, hi in rows]
    )
    entries = [
        {
            "key": "srd-2024_gameplay-toolbox_combat-encounter-difficulty",
            "name": "Combat Encounter Difficulty",
            "document": "srd-2024",
            "ruleset": "Gameplay Toolbox › Combat Encounters",
            "page": 201,
            "source_pdf": PDF_SOURCE,
            "source_pdf_sha256": PDF_SHA256,
            "desc": "Table: XP Budget per Character (Encounter Difficulty)\n\n" + table,
        },
        {
            "key": "srd-2024_magic-items_magic-item-rarity",
            "name": "Magic Item Rarity",
            "document": "srd-2024",
            "ruleset": "Magic Items › Magic Item Rarity",
            "page": 205,
            "source_pdf": PDF_SOURCE,
            "source_pdf_sha256": PDF_SHA256,
            "desc": "Table: Magic Item Rarities and Values\n\n"
            + "\n".join(["| Rarity | Value* |", "|---|---|"] + [f"| {r} | {v} |" for r, v in values])
            + "\n\n"
            + "\n".join(value_notes),
        },
    ]
    OUT.write_text(json.dumps(entries, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {OUT}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
