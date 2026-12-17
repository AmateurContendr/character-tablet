"""Extract the SRD 5.2.1 rules that Open5e's srd-2024 API does not serve, from the official SRD 5.2.1 PDF.

Open5e's API has no "Gameplay Toolbox" entries or magic item values, so the encounter-building table
(SRD 5.2.1 › Gameplay Toolbox › Combat Encounters › Combat Encounter Difficulty › "XP Budget per Character",
page 201) and the magic item values (SRD 5.2.1 › Magic Items › Magic Item Rarity › "Magic Item Rarities and
Values", page 205) and the food prices (SRD 5.2.1 › Equipment › Lifestyle Expenses › "Food, Drink, and
Lodging", pages 101-102) and the main actions (SRD 5.2.1 › Playing the Game › Actions, "Actions" table,
pages 9-10, and the Rules Glossary's "Unarmed Strike", page 190, and
Magic Items › Potions › "Using a Potion", page 204, and the hiring rules, SRD 5.2.1 › Equipment › Hirelings,
"Hirelings" table, page 102, and the scroll rules, SRD 5.2.1 › Equipment › Scribing Spell Scrolls, "Spell
Scroll Costs" table, page 103, and Magic Items A-Z › Spell Scroll, with its rarity/save DC/attack bonus table,
page 244) are read here from the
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


FOOD_GROUPS = ("Inn Stay per Day", "Meal", "Wine (bottle)")
FOOD_ROWS = (
    "Ale (mug)", "Bread (loaf)", "Cheese (wedge)",
    *(f"Inn Stay per Day: {x}" for x in ("Squalid", "Poor", "Modest", "Comfortable", "Wealthy", "Aristocratic")),
    *(f"Meal: {x}" for x in ("Squalid", "Poor", "Modest", "Comfortable", "Wealthy", "Aristocratic")),
    "Wine (bottle): Common", "Wine (bottle): Fine",
)  # fmt: skip
_FOOD_CELL = re.compile(r"^\s*([A-Z][A-Za-z ()]*?[A-Za-z)])(?:\s{2,}(\d+ (?:CP|SP|GP)))?\s*$")


def _food_cells(page_text: str) -> list[tuple[str, str | None]]:
    """Cells of one page's part of the Food, Drink, and Lodging table, read column by column. The table has two
    "Item | Cost" column pairs side by side; a cell with no cost is a group heading (Inn Stay per Day, Meal, ...)."""
    lines = page_text.splitlines()
    found = [(n, h) for n, line in enumerate(lines) if len(h := list(re.finditer(r"Item\s+Cost", line))) == 2]
    if not found:
        raise ValueError("Could not find the Food, Drink, and Lodging table header")
    i, (a, b) = found[0]
    spans = ((a.start() - 1, b.start() - 1), (b.start() - 1, b.end() + 4))
    cols: list[list[tuple[str, str | None]]] = [[], []]
    for line in lines[i + 1 : i + 14]:
        for c, (s, e) in enumerate(spans):
            m = _FOOD_CELL.match(line[max(0, s) : e])
            if m and (m[2] or m[1].strip() in FOOD_GROUPS):
                cols[c].append((m[1].strip(), m[2]))
    return cols[0] + cols[1]


def food_table(pdf: Path) -> list[tuple[str, str]]:
    """Rows (item, cost) of the Food, Drink, and Lodging table (SRD 5.2.1 › Equipment › Lifestyle Expenses, printed
    pages 101-102 = PDF pages 101-102), with grouped rows named "Group: Row" (e.g. "Meal: Modest")."""
    rows: list[tuple[str, str]] = []
    group = ""
    for page in (101, 102):
        text = subprocess.run(
            ["pdftotext", "-layout", "-f", str(page), "-l", str(page), str(pdf), "-"],
            check=True,
            capture_output=True,
            text=True,
        ).stdout
        for name, cost in _food_cells(text):
            if cost is None:
                group = name
            else:
                rows.append((f"{group}: {name}" if group else name, cost))
    if tuple(r for r, _ in rows) != FOOD_ROWS:
        raise ValueError(f"Could not read the Food, Drink, and Lodging table: {rows}")
    return rows


HIRELING_ROWS = ("Skilled hireling", "Untrained hireling", "Messenger")


def hirelings(pdf: Path) -> tuple[str, list[tuple[str, str]]]:
    """The Hirelings text and table (SRD 5.2.1 › Equipment › Hirelings, page 102), from the left-hand column."""
    lines = [line[:60].rstrip() for line in _page_text(pdf, 102).splitlines()]
    heads = [i for i, line in enumerate(lines) if line.strip() == "Hirelings"]
    if len(heads) < 2:
        raise ValueError("Could not find the Hirelings section")
    para = " ".join(line.strip() for line in lines[heads[0] + 1 : heads[1]] if line.strip())
    para = re.sub(r"(\w)- (\w)", r"\1\2", para)
    rows = []
    for line in lines[heads[1] + 1 : heads[1] + 8]:
        m = re.match(r"^\s*([A-Z][a-z ]+?)\s{2,}(\d+ (?:CP|SP|GP) per (?:day|mile))$", line)
        if m:
            rows.append((m[1], m[2]))
    if tuple(r for r, _ in rows) != HIRELING_ROWS or not para.startswith("Skilled hirelings"):
        raise ValueError(f"Could not read the Hirelings table: {rows}")
    return para, rows


def _page_text(pdf: Path, page: int) -> str:
    return subprocess.run(
        ["pdftotext", "-layout", "-f", str(page), "-l", str(page), str(pdf), "-"],
        check=True,
        capture_output=True,
        text=True,
    ).stdout


def _actions_column(text: str, stop: str) -> list[str]:
    """One page's part of the Actions table: the text column under its "Action  Summary" header, cut at the next
    column (if any) and ended at the first line starting with `stop` (or the page's end)."""
    lines = text.splitlines()
    i, m = next((n, m) for n, line in enumerate(lines) if (m := re.search(r"Action\s+Summary", line)))
    rest = re.search(r"\S", lines[i][m.end() :])
    end = m.end() + rest.start() - 1 if rest else None
    out = []
    for line in lines[i + 1 :]:
        cell = line[m.start() : end].rstrip()
        if cell.strip().startswith(stop) or "System Reference Document" in line:
            break
        out.append(cell)
    return out


def actions_table(pdf: Path) -> list[tuple[str, str]]:
    """Rows (action, summary) of the Actions table (SRD 5.2.1 › Playing the Game › Actions, printed pages 9-10 =
    PDF pages 9-10). It starts in the right-hand column of page 9 and ends in the left-hand column of page 10."""
    cells = _actions_column(_page_text(pdf, 9), "\x00") + _actions_column(_page_text(pdf, 10), "Player characters")
    rows: list[list[str]] = []
    for cell in cells:
        m = re.match(r"([A-Z][a-z]+)\s{2,}(\S.*)$", cell)
        if m:
            rows.append([m[1], m[2].strip()])
        elif cell.strip() and rows:
            prev = rows[-1][1]
            # Words broken across lines ("Oppor-" / "tunity") are joined back together.
            joined = (
                prev[:-1] + cell.strip()
                if prev.endswith("-") and cell.strip()[:1].islower()
                else prev + " " + cell.strip()
            )
            rows[-1][1] = joined
    if len(rows) != 12 or not all(s.endswith(".") for _, s in rows):
        raise ValueError(f"Could not read the Actions table: {rows}")
    return [(a, s) for a, s in rows]


def unarmed_strike(pdf: Path) -> str:
    """The Unarmed Strike entry (SRD 5.2.1 › Rules Glossary › Unarmed Strike, printed page 190 = PDF page 190):
    the right-hand column from its heading to the page's end, with line breaks and broken words joined."""
    lines = _page_text(pdf, 190).splitlines()
    i, col = next(
        (n, line.index("Unarmed Strike")) for n, line in enumerate(lines) if line.strip().endswith("Unarmed Strike")
    )
    text = ""
    for line in lines[i + 1 :]:
        if "System Reference Document" in line:
            break
        cell = line[col - 2 :].strip()
        if not cell:
            continue
        # Words broken across lines ("grap-" / "ple") are joined back together.
        text = text[:-1] + cell if text.endswith("-") and cell[:1].islower() else f"{text} {cell}".strip()
    # Paragraphs: the entry's introduction, "Whenever you use ...", and its three options.
    desc = re.sub(r" (?=Whenever you use|Damage\. |Grapple\. |Shove\. )", "\n\n", text)
    for needed in ("Damage. ", "Grapple. ", "Shove. ", "8 plus your Strength modifier and Proficiency Bonus"):
        if needed not in desc:
            raise ValueError(f"Could not read the Unarmed Strike entry: {desc!r}")
    return desc


def using_a_potion(pdf: Path) -> str:
    """The "Using a Potion" paragraph (SRD 5.2.1 › Magic Items › Magic Item Categories › Potions, printed page 204 =
    PDF page 204), from the left-hand column up to "Mixing Potions"."""
    lines = _page_text(pdf, 204).splitlines()
    # The right-hand column starts where its "Rods" heading starts.
    split = next(m.start() for line in lines if (m := re.search(r"\s{3}Rods$", line))) + 3
    text = ""
    on = False
    for line in lines:
        cell = line[:split].strip()
        if "Using a Potion." in cell:
            on = True
        elif "Mixing Potions." in cell:
            break
        if on and cell:
            text = text[:-1] + cell if text.endswith("-") and cell[:1].islower() else f"{text} {cell}".strip()
    if not text.startswith("Using a Potion.") or "requires a Bonus Action" not in text:
        raise ValueError(f"Could not read Using a Potion: {text!r}")
    return text


SCROLL_LEVELS = ("Cantrip", "1", "2", "3", "4", "5", "6", "7", "8", "9")


def _right_column(lines: list[str], heading: str) -> int:
    """Where the right-hand text column starts on a page: the column of `heading`, a line of that column."""
    return next(line.index(heading) for line in lines if line.rstrip().endswith(heading))


def scribing_spell_scrolls(pdf: Path) -> tuple[str, list[tuple[str, str, str]]]:
    """The "Scribing Spell Scrolls" rules and "Spell Scroll Costs" table (SRD 5.2.1 › Equipment › Crafting
    Nonmagical Items › Scribing Spell Scrolls, printed page 103 = PDF page 103), from the right-hand column."""
    lines = _page_text(pdf, 103).splitlines()
    col = _right_column(lines, "Scribing Spell Scrolls")
    cells = [line[col:].strip() for line in lines]
    start = cells.index("Scribing Spell Scrolls")
    stop = cells.index("Spell Scroll Costs")
    text = ""
    for cell in cells[start + 1 : stop]:
        if not cell:
            continue
        if cell in ("Time and Cost", "Prerequisites for the Scribe", "Cantrips"):
            text += f"\n\n**{cell}.** "
        elif text.endswith("-") and cell[:1].islower():
            text = text[:-1] + cell
        else:
            text = f"{text} {cell}" if text and not text.endswith(" ") else text + cell
    rows: dict[str, tuple[str, str, str]] = {}
    for line in lines:
        m = re.search(r"(Cantrip|\b[1-9])\s{3,}(\d+ days?)\s{3,}([\d,]+ GP)\s*$", line)
        if m and m[1] not in rows:
            rows[m[1]] = (m[1], m[2], m[3])
    if sorted(rows) != sorted(SCROLL_LEVELS) or "spell save DC" not in text:
        raise ValueError(f"Could not read the Spell Scroll Costs table: {sorted(rows)}")
    return text.strip(), [rows[lv] for lv in SCROLL_LEVELS]


def spell_scroll(pdf: Path) -> tuple[str, list[tuple[str, str, str, str]]]:
    """The Spell Scroll entry (SRD 5.2.1 › Magic Items › Magic Items A-Z › Spell Scroll, printed page 244 = PDF page
    244): its text and its rows (spell level, rarity, save DC, attack bonus). The entry starts low in the left-hand
    column, whose foot holds the table's first rows; the table and "Copying a Scroll into a Spellbook" continue at
    the top of the right-hand column, up to "Sphere of Annihilation"."""
    lines = _page_text(pdf, 244).splitlines()
    col = _right_column(lines, "Sphere of Annihilation")

    def join(cells: list[str]) -> str:
        text = ""
        for cell in cells:
            if text.endswith("-") and cell[:1].islower():
                text = text[:-1] + cell
            elif cell.startswith("If the spell is on your spell list but") or cell.startswith("The level of the spell"):
                text += "\n\n" + cell
            else:
                text = f"{text} {cell}".strip()
        return text

    left = [line[:col].strip() for line in lines]
    right = [line[col:].strip() for line in lines]
    a = left.index("Spell Scroll")
    b = next(i for i, c in enumerate(left) if c.startswith("Spell Level Rarity"))
    body = [c for c in left[a + 2 : b] if c]  # after the heading and "Scroll, Rarity Varies"
    c0 = next(i for i, c in enumerate(right) if c.startswith("Copying a Scroll into a Spellbook."))
    c1 = right.index("Sphere of Annihilation")
    copying = [c for c in right[c0:c1] if c]
    rows: dict[str, tuple[str, str, str, str]] = {}
    for line in lines:
        m = re.search(r"(Cantrip|\b[1-9])\s+(Common|Uncommon|Very Rare|Rare|Legendary)\s+(\d{2})\s+(\+\d{1,2})", line)
        if m and m[1] not in rows:
            rows[m[1]] = (m[1], m[2], m[3], m[4])
    text = join(body) + "\n\n" + join(copying)
    if sorted(rows) != sorted(SCROLL_LEVELS) or "crumbles to dust" not in text or "is destroyed." not in text:
        raise ValueError(f"Could not read the Spell Scroll entry: {sorted(rows)} {text!r}")
    return text, [rows[lv] for lv in SCROLL_LEVELS]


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
    food = food_table(pdf)
    actions = actions_table(pdf)
    unarmed = unarmed_strike(pdf)
    potion = using_a_potion(pdf)
    hire_text, hire_rows = hirelings(pdf)
    scribe_text, scribe_rows = scribing_spell_scrolls(pdf)
    scroll_text, scroll_rows = spell_scroll(pdf)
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
        {
            "key": "srd-2024_equipment_food-drink-and-lodging",
            "name": "Food, Drink, and Lodging",
            "document": "srd-2024",
            "ruleset": "Equipment › Lifestyle Expenses",
            "page": 101,
            "source_pdf": PDF_SOURCE,
            "source_pdf_sha256": PDF_SHA256,
            "desc": "Table: Food, Drink, and Lodging\n\n"
            + "\n".join(["| Item | Cost |", "|---|---|"] + [f"| {n} | {c} |" for n, c in food]),
        },
        {
            "key": "srd-2024_playing-the-game_actions",
            "name": "Actions",
            "document": "srd-2024",
            "ruleset": "Playing the Game › Actions",
            "page": 9,
            "source_pdf": PDF_SOURCE,
            "source_pdf_sha256": PDF_SHA256,
            "desc": "Table: Actions\n\n"
            + "\n".join(["| Action | Summary |", "|---|---|"] + [f"| {a} | {t} |" for a, t in actions]),
        },
        {
            "key": "srd-2024_rules-glossary_unarmed-strike",
            "name": "Unarmed Strike",
            "document": "srd-2024",
            "ruleset": "Rules Glossary",
            "page": 190,
            "source_pdf": PDF_SOURCE,
            "source_pdf_sha256": PDF_SHA256,
            "desc": unarmed,
        },
        {
            "key": "srd-2024_magic-items_potions",
            "name": "Potions",
            "document": "srd-2024",
            "ruleset": "Magic Items › Magic Item Categories",
            "page": 204,
            "source_pdf": PDF_SOURCE,
            "source_pdf_sha256": PDF_SHA256,
            "desc": potion,
        },
        {
            "key": "srd-2024_equipment_hirelings",
            "name": "Hirelings",
            "document": "srd-2024",
            "ruleset": "Equipment › Services",
            "page": 102,
            "source_pdf": PDF_SOURCE,
            "source_pdf_sha256": PDF_SHA256,
            "desc": hire_text
            + "\n\nTable: Hirelings\n\n"
            + "\n".join(["| Service | Cost |", "|---|---|"] + [f"| {n} | {c} |" for n, c in hire_rows]),
        },
        {
            "key": "srd-2024_equipment_scribing-spell-scrolls",
            "name": "Scribing Spell Scrolls",
            "document": "srd-2024",
            "ruleset": "Equipment › Crafting Nonmagical Items",
            "page": 103,
            "source_pdf": PDF_SOURCE,
            "source_pdf_sha256": PDF_SHA256,
            "desc": scribe_text
            + "\n\nTable: Spell Scroll Costs\n\n"
            + "\n".join(
                ["| Spell Level | Time | Cost |", "|---|---|---|"] + [f"| {a} | {b} | {c} |" for a, b, c in scribe_rows]
            ),
        },
        {
            "key": "srd-2024_magic-items_spell-scroll",
            "name": "Spell Scroll",
            "document": "srd-2024",
            "ruleset": "Magic Items › Magic Items A-Z",
            "page": 244,
            "source_pdf": PDF_SOURCE,
            "source_pdf_sha256": PDF_SHA256,
            "desc": scroll_text
            + "\n\nTable: Spell Scroll\n\n"
            + "\n".join(
                ["| Spell Level | Rarity | Save DC | Attack Bonus |", "|---|---|---|---|"]
                + [f"| {a} | {b} | {c} | {d} |" for a, b, c, d in scroll_rows]
            ),
        },
    ]
    OUT.write_text(json.dumps(entries, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {OUT}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
