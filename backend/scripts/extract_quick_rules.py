"""Run with uv run --with pypdf scripts/extract_quick_rules.py SRD_CC_v5.2.1.pdf."""

import hashlib
import json
import re
import sys
from pathlib import Path

from extract_srd521_pdf import PDF_SHA256
from pypdf import PdfReader

OUT = Path(__file__).resolve().parents[1] / "app/srd/data/quick_rules.json"


def extract(pdf: Path):
    if hashlib.sha256(pdf.read_bytes()).hexdigest() != PDF_SHA256:
        raise ValueError("Expected the approved SRD 5.2.1 PDF")
    reader = PdfReader(pdf)
    # SRD 5.2.1 Playing the Game (p. 10) and Rules Glossary (pp. 180, 182-183, 188).
    for name, pages, start, end in [
        ("Bonus Actions", [10], "Bonus Actions", "Reactions"),
        ("Reactions", [10], "Reactions", "Social Interaction"),
        ("Dash", [180], "Dash [Action]", "Dead"),
        ("Help", [182, 183], "Help [Action]", "Heroic Inspiration"),
        ("Heroic Inspiration", [183], "Heroic Inspiration", "Hide [Action]"),
        ("Speed", [188], "Speed", "Spell"),
    ]:
        text = "\n".join(reader.pages[p - 1].extract_text().split("\n", 2)[2] for p in pages)
        text = ("\n" + text).split("\n" + start + "\n", 1)[1]
        text = text[: text.index("\n" + end + "\n")]
        text = re.sub(r" *-\n", "", text)
        body = "\n\n".join(" ".join(p.split()) for p in text.split("\n "))
        yield {"document": "srd-2024", "name": name, "pages": pages, "desc": body}


if __name__ == "__main__":
    OUT.write_text(json.dumps(list(extract(Path(sys.argv[1]))), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
