"""Snapshot SRD 5.2.1 (the 2024 System Reference Document, CC-BY-4.0) from the Open5e v2 API.

Only the Open5e document `srd-2024` is kept, plus two named rules from SRD 5.1 (`srd-2014`, also Wizards of
the Coast, CC-BY-4.0) written to srd51_supplement.json: Open5e's srd-2024 copy has no Equipment "Coins" table
and no Rules Glossary "Concentration" entry, so the coin values and the concentration DC come from SRD 5.1
(see KNOWN_LIMITATIONS.md). Several Open5e endpoints ignore the document filter
and return other publishers' content, so every entry is checked against its own document key.
The app never calls Open5e at runtime: this script writes static JSON to app/srd/data/, which is
committed.

Creature stat blocks are NOT kept in the repository (the owner's choice, 2026-12-17): the app gets creatures from
content packs. This script only reads the SRD 5.2.1 stat blocks to work out the two challenge-rating tables the
rules code needs (proficiency bonus and XP by CR) into srd521_cr_tables.json. To make a creature pack from the same
stat blocks, run scripts/creature_pack.py.

Usage (from backend/):  uv run python scripts/snapshot_srd.py
"""

from __future__ import annotations

import json
import os
import sys
import urllib.request
from datetime import UTC, datetime
from fractions import Fraction
from pathlib import Path
from typing import Any

API = "https://api.open5e.com/v2/"
DOC_KEY = "srd-2024"
SUPPLEMENT_DOC = "srd-2014"
SUPPLEMENT_RULES = ("srd_coins_exchange-rates", "srd_spellcasting_duration")
OUT = Path(os.environ.get("SRD_SNAPSHOT_OUT") or Path(__file__).resolve().parent.parent / "app" / "srd" / "data")
ENDPOINTS = [
    "species",
    "classes",
    "backgrounds",
    "feats",
    "items",
    "magicitems",
    "weapons",
    "weaponproperties",
    "armor",
    "spells",
    "rules",
    "rulesets",
]
DROP_KEYS = {"crossreferences", "icon", "url", "illustration"}


def fetch(url: str) -> Any:
    req = urllib.request.Request(
        url, headers={"User-Agent": "campaign-manager-srd-snapshot/1.0", "Accept": "application/json"}
    )
    with urllib.request.urlopen(req, timeout=120) as r:  # noqa: S310 - fixed https host
        return json.load(r)


def doc_key_of(entry: dict[str, Any]) -> str | None:
    doc = entry.get("document")
    if isinstance(doc, dict):
        return doc.get("key")
    return doc if isinstance(doc, str) else None


def clean(value: Any) -> Any:
    """Drop link-only fields and flatten nested `document` objects to their key."""
    if isinstance(value, list):
        return [clean(v) for v in value]
    if isinstance(value, dict):
        out = {}
        for k, v in value.items():
            if k in DROP_KEYS:
                continue
            if k == "document" and isinstance(v, dict):
                out[k] = v.get("key")
                continue
            out[k] = clean(v)
        return out
    return value


def nested_doc_keys(value: Any) -> set[str]:
    found: set[str] = set()
    if isinstance(value, list):
        for v in value:
            found |= nested_doc_keys(v)
    elif isinstance(value, dict):
        for k, v in value.items():
            if k == "document":
                key = v.get("key") if isinstance(v, dict) else v
                if isinstance(key, str):
                    found.add(key)
            else:
                found |= nested_doc_keys(v)
    return found


def keep_only_srd(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    kept = [e for e in entries if doc_key_of(e) == DOC_KEY]
    for e in kept:
        others = nested_doc_keys(e) - {DOC_KEY}
        if others:
            raise SystemExit(f"{e.get('key')}: nested content from other documents {others}")
    return kept


def fetch_all(endpoint: str) -> list[dict[str, Any]]:
    url: str | None = f"{API}{endpoint}/?document__key={DOC_KEY}&limit=500&format=json"
    out: list[dict[str, Any]] = []
    while url:
        page = fetch(url)
        out.extend(page["results"])
        url = page.get("next")
    return out


def conditions() -> list[dict[str, Any]]:
    """Open5e keeps conditions as shared entries with per-document descriptions; keep only SRD 5.1 text."""
    out = []
    url: str | None = f"{API}conditions/?limit=500&format=json"
    while url:
        page = fetch(url)
        for c in page["results"]:
            for d in c.get("descriptions") or []:
                if doc_key_of(d) == DOC_KEY:
                    out.append(
                        {
                            "key": f"{DOC_KEY}_{c['key'].split('_', 1)[-1]}",
                            "name": c["name"],
                            "document": DOC_KEY,
                            "desc": d["desc"],
                        }
                    )
        url = page.get("next")
    return out


def _cr_label(cr: Any) -> str:
    f = Fraction(cr).limit_denominator(8) if not isinstance(cr, str) else Fraction(cr)
    return str(f.numerator) if f.denominator == 1 else f"{f.numerator}/{f.denominator}"


def cr_tables(creatures: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """SRD 5.2.1 › Monsters: proficiency bonus and XP by challenge rating, read back from the stat blocks (the SRD
    has no such tables in Open5e). Proficiency bonus = saving throw bonus minus ability modifier, which must agree
    for every creature of a CR. XP: each stat block's; only CR 0 disagrees (0 or 10 XP), and the smaller is kept."""
    pb: dict[Fraction, set[int]] = {}
    xp: dict[Fraction, set[int]] = {}
    for c in creatures:
        cr = Fraction(_cr_label(c["challenge_rating"]))
        saves, mods = c.get("saving_throws") or {}, c.get("modifiers") or {}
        diffs = {saves[a] - mods[a] for a in saves if a in mods} - {0}
        if diffs:
            pb.setdefault(cr, set()).update(diffs)
        if c.get("experience_points") is not None:
            xp.setdefault(cr, set()).add(int(c["experience_points"]))
    for cr, vals in pb.items():
        if len(vals) != 1:
            raise SystemExit(f"Stat blocks of CR {cr} disagree on the proficiency bonus: {vals}")
    rows = [
        {
            "challenge_rating": _cr_label(cr),
            "proficiency_bonus": next(iter(pb[cr])) if cr in pb else None,
            "experience_points": min(xp[cr]) if cr in xp else None,
        }
        for cr in sorted(set(pb) | set(xp))
    ]
    return [
        {
            "key": f"{DOC_KEY}_monsters_challenge-rating-tables",
            "document": DOC_KEY,
            "name": "Proficiency Bonus and XP by Challenge Rating (read back from the SRD 5.2.1 stat blocks)",
            "rows": rows,
        }
    ]


def fetch_creatures() -> list[dict[str, Any]]:
    """The SRD 5.2.1 stat blocks (Open5e srd-2024 creatures), cleaned like every other endpoint."""
    raw = fetch_all("creatures")
    return sorted((clean(e) for e in keep_only_srd(raw)), key=lambda e: e.get("key", ""))


def main() -> None:
    meta = fetch(f"{API}documents/{DOC_KEY}/?format=json")
    licenses = {lic.get("key") if isinstance(lic, dict) else lic for lic in meta.get("licenses", [])}
    publisher = meta.get("publisher", {})
    publisher_key = publisher.get("key") if isinstance(publisher, dict) else publisher
    if publisher_key != "wizards-of-the-coast" or "cc-by-40" not in licenses:
        raise SystemExit(f"Unexpected document metadata: {publisher_key} {licenses}")
    OUT.mkdir(parents=True, exist_ok=True)
    counts: dict[str, int] = {}
    for ep in ENDPOINTS:
        raw = fetch_all(ep)
        kept = sorted((clean(e) for e in keep_only_srd(raw)), key=lambda e: e.get("key", ""))
        dropped = len(raw) - len(kept)
        (OUT / f"{ep}.json").write_text(json.dumps(kept, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        counts[ep] = len(kept)
        print(f"{ep}: {len(kept)} kept, {dropped} dropped", file=sys.stderr)
    tables = cr_tables(fetch_creatures())
    (OUT / "srd521_cr_tables.json").write_text(json.dumps(tables, ensure_ascii=False, indent=1), encoding="utf-8")
    counts["cr_tables"] = len(tables)
    conds = sorted(conditions(), key=lambda c: c["key"])
    (OUT / "conditions.json").write_text(json.dumps(conds, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    counts["conditions"] = len(conds)
    supplement = []
    for key in SUPPLEMENT_RULES:
        entry = clean(fetch(f"{API}rules/{key}/?format=json"))
        if entry.get("document") != SUPPLEMENT_DOC:
            raise SystemExit(f"{key}: expected document {SUPPLEMENT_DOC}")
        supplement.append(entry)
    (OUT / "srd51_supplement.json").write_text(
        json.dumps(supplement, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    (OUT / "meta.json").write_text(
        json.dumps(
            {
                "source": "Open5e API v2",
                "sourceUrl": API,
                "documentKey": DOC_KEY,
                "documentName": meta.get("name"),
                "publisher": "Wizards of the Coast",
                "license": "CC-BY-4.0",
                "permalink": meta.get("permalink"),
                "fetchedAt": datetime.now(UTC).isoformat(timespec="seconds"),
                "counts": counts,
            },
            indent=2,
        ),
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
