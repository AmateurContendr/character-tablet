"""Make a creature content pack (.tabletpack) from a JSON list of full stat blocks.

The SRD 5.2.1 creatures are built into the app. A creature pack is for creatures beyond them: the user's own, kept
private (AGENTS.md legal rule 10: never commit a pack). Each stat block is in the shape the app uses for creatures
(the Open5e v2 creature shape: key, name, challenge_rating, type, size, hit_points, armor_class, ability_scores,
actions, traits, ...). A stat block with the key of a built-in SRD creature is left out, since the app already has it.

Install the pack by uploading it on Home › Content Packs (or Account settings › Import & export), or by unzipping its
pack.json into backend/var/packs/ as <name>.json (packs copied in by hand are installed for every account and every
campaign at startup).

Usage (from backend/):
  uv run python scripts/creature_pack.py STATBLOCKS.json OUT.tabletpack --name NAME [--description TEXT]
"""

from __future__ import annotations

import argparse
import io
import json
import sys
import zipfile
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.content import packs  # noqa: E402
from app.srd import catalog  # noqa: E402


def build(statblocks: list[dict[str, Any]], name: str, description: str = "") -> tuple[bytes, list[str]]:
    """The .tabletpack bytes, and the keys left out because the app has them built in."""
    built_in = {c["key"] for c in catalog.raw("creatures")}
    kept = sorted((s for s in statblocks if s.get("key") not in built_in), key=lambda s: s["key"])
    skipped = sorted(s["key"] for s in statblocks if s.get("key") in built_in)
    pack = packs.PackFile.model_validate({"name": name, "description": description, "statblocks": kept})
    data = json.dumps(pack.model_dump(exclude_defaults=True), ensure_ascii=False, separators=(",", ":"))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("pack.json", data)
    return buf.getvalue(), skipped


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("statblocks", type=Path, help="a JSON list of stat blocks")
    ap.add_argument("out", type=Path)
    ap.add_argument("--name", required=True)
    ap.add_argument("--description", default="")
    a = ap.parse_args()
    data, skipped = build(json.loads(a.statblocks.read_text(encoding="utf-8")), a.name, a.description)
    a.out.write_bytes(data)
    if skipped:
        print(f"Left out {len(skipped)} built-in SRD creatures: {', '.join(skipped)}", file=sys.stderr)
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        n = len(json.loads(zf.read("pack.json")).get("statblocks", []))
    print(f"{a.out}: {n} stat blocks in pack {a.name!r}", file=sys.stderr)


if __name__ == "__main__":
    main()
