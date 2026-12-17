"""Make a creature content pack (.tabletpack) from the SRD 5.2.1 stat blocks.

The repository holds no creature stat blocks (the owner's choice, 2026-12-17): creatures reach the app through a
content pack, which stays the user's private file (CLAUDE.md legal rule 10: never commit it). This script fetches
the SRD 5.2.1 creatures from the Open5e API v2 (document srd-2024 only, filtered entry by entry exactly like
scripts/snapshot_srd.py), or reads a saved copy, and writes a pack whose `statblocks` keep their Open5e keys
("srd-2024_goblin-warrior"), so campaigns made when the app still had them built in work again once it is installed.

Install it on a new server by uploading it on Home › Upload content pack (or Account settings › Import & export), or
by unzipping its pack.json into backend/var/packs/ as <name>.json (packs copied in by hand are installed for every
account and every campaign at startup).

Usage (from backend/):
  uv run python scripts/creature_pack.py OUT.tabletpack [--name NAME] [--description TEXT] [--from-json FILE]
"""

from __future__ import annotations

import argparse
import io
import json
import sys
import zipfile
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import snapshot_srd  # noqa: E402

from app.config import ATTRIBUTION  # noqa: E402
from app.content import packs  # noqa: E402

DEFAULT_NAME = "SRD 5.2.1 creatures"


def build(creatures: list[dict[str, Any]], name: str, description: str) -> bytes:
    kept = snapshot_srd.keep_only_srd(creatures)
    if len(kept) != len(creatures):
        raise SystemExit(f"{len(creatures) - len(kept)} entries are not from {snapshot_srd.DOC_KEY}; refusing")
    statblocks = sorted((snapshot_srd.clean(c) for c in kept), key=lambda c: c["key"])
    pack = packs.PackFile.model_validate(
        {"name": name, "description": f"{description}\n\n{ATTRIBUTION}".strip(), "statblocks": statblocks}
    )
    data = json.dumps(pack.model_dump(exclude_defaults=True), ensure_ascii=False, separators=(",", ":"))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("pack.json", data)
    return buf.getvalue()


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("out", type=Path)
    ap.add_argument("--name", default=DEFAULT_NAME)
    ap.add_argument("--description", default="Creature stat blocks from the SRD 5.2.1.")
    ap.add_argument("--from-json", type=Path, help="a saved list of Open5e srd-2024 creatures instead of fetching")
    a = ap.parse_args()
    if a.from_json:
        creatures = json.loads(a.from_json.read_text(encoding="utf-8"))
    else:
        creatures = snapshot_srd.fetch_all("creatures")
        creatures = [c for c in creatures if snapshot_srd.doc_key_of(c) == snapshot_srd.DOC_KEY]
    a.out.write_bytes(build(creatures, a.name, a.description))
    print(f"{a.out}: {len(creatures)} stat blocks in pack {a.name!r}", file=sys.stderr)


if __name__ == "__main__":
    main()
