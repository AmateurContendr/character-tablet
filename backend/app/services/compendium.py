"""Spell and weapon browser: one shape for SRD 5.2.1 entries and content-pack entries, with search and filters.

Everything shown comes from the SRD snapshot or the user's own packs (app/content/packs.py); nothing is written
here. `source` says which: "SRD 5.2.1" or the pack's name (the UI labels pack entries "User-created").
"""

from __future__ import annotations

from typing import Any

from app.srd import catalog

SRD_SOURCE = "SRD 5.2.1"


def _source(entry: dict[str, Any]) -> str:
    return SRD_SOURCE if catalog.is_srd(entry) else entry.get("pack") or "User-created"


def _name(v: Any) -> str:
    return (v.get("name") or "") if isinstance(v, dict) else (v or "")


def _components(s: dict[str, Any]) -> str:
    parts = [p for p, on in (("V", s.get("verbal")), ("S", s.get("somatic")), ("M", s.get("material"))) if on]
    text = ", ".join(parts)
    if s.get("material") and s.get("material_specified"):
        text += f" ({s['material_specified']})"
    return text


def spell_summary(s: dict[str, Any]) -> dict[str, Any]:
    return {
        "key": s["key"],
        "name": s["name"],
        "level": s["level"],
        "school": _name(s.get("school")),
        "classes": sorted(_name(c) for c in s.get("classes") or []),
        "casting_time": s.get("casting_time") or "",
        "range": s.get("range_text") or "",
        "duration": s.get("duration") or "",
        "concentration": bool(s.get("concentration")),
        "ritual": bool(s.get("ritual")),
        "source": _source(s),
        "user_created": not catalog.is_srd(s),
    }


def spell_detail(s: dict[str, Any]) -> dict[str, Any]:
    return {
        **spell_summary(s),
        "components": _components(s),
        "description": s.get("desc") or "",
        "higher_levels": s.get("higher_level") or "",
        "damage": s.get("damage_roll") or "",
        "damage_types": [str(d).capitalize() for d in s.get("damage_types") or []],
        "saving_throw": (s.get("saving_throw_ability") or "").capitalize(),
        "attack_roll": bool(s.get("attack_roll")),
    }


def search_spells(
    q: str = "",
    level: int | None = None,
    school: str = "",
    cls: str = "",
    concentration: bool | None = None,
    ritual: bool | None = None,
    source: str = "",
) -> list[dict[str, Any]]:
    out = []
    ql = q.strip().lower()
    for s in catalog.spells().values():
        row = spell_summary(s)
        if ql and ql not in row["name"].lower():
            continue
        if level is not None and row["level"] != level:
            continue
        if school and row["school"].lower() != school.lower():
            continue
        if cls and cls.lower() not in (c.lower() for c in row["classes"]):
            continue
        if concentration is not None and row["concentration"] != concentration:
            continue
        if ritual is not None and row["ritual"] != ritual:
            continue
        if source and row["source"] != source:
            continue
        out.append(row)
    return sorted(out, key=lambda r: (r["level"], r["name"]))


def _properties(w: dict[str, Any]) -> list[dict[str, Any]]:
    defs = catalog.weapon_properties()
    out = []
    for p in w.get("properties") or []:
        prop = p.get("property") or {}
        name = prop.get("name") or ""
        desc = prop.get("desc") or (defs.get(name) or {}).get("desc") or ""
        out.append(
            {"name": name, "detail": p.get("detail") or "", "mastery": prop.get("type") == "Mastery", "desc": desc}
        )
    return out


def weapon_summary(w: dict[str, Any]) -> dict[str, Any]:
    props = _properties(w)
    cost = w.get("cost")
    return {
        "key": w["key"],
        "name": w["name"],
        "category": "Simple" if w.get("is_simple") else "Martial",
        "damage": w.get("damage_dice") or "",
        "damage_type": _name(w.get("damage_type")),
        "properties": [p["name"] + (f" ({p['detail']})" if p["detail"] else "") for p in props if not p["mastery"]],
        "mastery": next((p["name"] for p in props if p["mastery"]), ""),
        "range": f"{w['range']}/{w['long_range']}" if w.get("range") else "",
        "cost_gp": float(cost) if cost not in (None, "") else None,
        "weight": float(w["weight"]) if w.get("weight") not in (None, "") else None,
        "source": _source(w),
        "user_created": not catalog.is_srd(w),
    }


def weapon_detail(w: dict[str, Any]) -> dict[str, Any]:
    return {**weapon_summary(w), "property_details": _properties(w), "description": w.get("desc") or ""}


def search_weapons(
    q: str = "", category: str = "", prop: str = "", mastery: str = "", source: str = ""
) -> list[dict[str, Any]]:
    out = []
    ql = q.strip().lower()
    for w in catalog.weapons().values():
        row = weapon_summary(w)
        names = [p["name"].lower() for p in _properties(w) if not p["mastery"]]
        if ql and ql not in row["name"].lower():
            continue
        if category and row["category"].lower() != category.lower():
            continue
        if prop and prop.lower() not in names:
            continue
        if mastery and row["mastery"].lower() != mastery.lower():
            continue
        if source and row["source"] != source:
            continue
        out.append(row)
    return sorted(out, key=lambda r: (r["category"] != "Simple", r["name"]))


def filters() -> dict[str, Any]:
    spells = [spell_summary(s) for s in catalog.spells().values()]
    weapons = list(catalog.weapons().values())
    props = sorted({p["name"] for w in weapons for p in _properties(w) if not p["mastery"] and p["name"]})
    masteries = sorted({p["name"] for w in weapons for p in _properties(w) if p["mastery"] and p["name"]})
    sources = [SRD_SOURCE] + [p["name"] for p in catalog.packs().packs]
    return {
        "spell_levels": sorted({s["level"] for s in spells}),
        "schools": sorted({s["school"] for s in spells if s["school"]}),
        "classes": sorted({c for s in spells for c in s["classes"]}),
        "weapon_properties": props,
        "masteries": masteries,
        "sources": sources,
    }
