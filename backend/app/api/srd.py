"""Read-only SRD 5.2.1 reference endpoints (served from the bundled snapshot; nothing is fetched at runtime)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from app.api.compendium import Viewer
from app.auth.deps import current_user
from app.config import ATTRIBUTION, ATTRIBUTION_SRD51, DISCLAIMER
from app.services import packaccess
from app.services.npcgen import alignments
from app.srd import catalog

router = APIRouter(prefix="/api/srd", dependencies=[Depends(current_user)])
public = APIRouter(prefix="/api/srd")


@public.get("/meta")
def meta():
    return {
        "attribution": ATTRIBUTION,
        "attribution_srd51": ATTRIBUTION_SRD51,
        "disclaimer": DISCLAIMER,
        "snapshot": catalog.meta(),
    }


@router.get("/conditions")
def conditions():
    return [{"name": c["name"], "desc": c["desc"]} for c in catalog.raw("conditions")]


@router.get("/classes")
def classes():
    return [
        {
            "key": c.key,
            "name": c.name,
            "hit_die": c.hit_die,
            "saving_throws": c.saving_throws,
            "spellcasting_ability": c.spellcasting_ability,
            "subclasses": [{"key": k, "name": n} for k, n in c.subclasses],
        }
        for c in catalog.classes().values()
    ]


@router.get("/skills")
def skills():
    return [s.__dict__ for s in catalog.rules().skills]


@router.get("/alignments")
def get_alignments():
    return alignments()


@router.get("/races")
def races():
    return [
        {"key": k, "name": s["name"], "subrace_of": (s.get("subspecies_of") or {}).get("key")}
        for k, s in catalog.species().items()
    ]


@router.get("/statblocks")
def statblocks(q: str = "", humanoid_only: bool = False, limit: int = 50, v: Viewer = Depends()):
    """Creatures to make an NPC or an enemy from: the ones the asking account sees in the Library."""
    out = []
    for c in catalog.creatures().values():
        if humanoid_only and c["type"]["name"] != "Humanoid":
            continue
        if q and q.lower() not in c["name"].lower():
            continue
        if not v.sees(c["key"]):
            continue
        out.append(
            {
                "key": c["key"],
                "name": c["name"],
                "cr": float(catalog.cr_value(c["challenge_rating"])),
                "type": c["type"]["name"],
                "user_created": catalog.is_user_created(c),
            }
        )
    return sorted(out, key=lambda x: x["name"])[:limit]


@router.get("/statblocks/{key}")
def statblock(key: str, v: Viewer = Depends()):
    c = catalog.creatures().get(key)
    # An NPC keeps its stat block after its pack is switched off, but a book pack's never shows to other accounts.
    if not c or (c.get("document") in packaccess.private_keys() - v.packs - packaccess.owned(v.db, v.user.id)):
        raise HTTPException(404, "Unknown stat block")
    return c


@router.get("/items")
def items(q: str = "", limit: int = 30, v: Viewer = Depends()):
    out = [
        {
            "key": k,
            "name": i["name"],
            "magic": "rarity" in i,
            "rarity": (i.get("rarity") or {}).get("name") if isinstance(i.get("rarity"), dict) else None,
        }
        for k, i in catalog.items_catalog().items()
        if (not q or q.lower() in i["name"].lower()) and v.sees(k)
    ]
    return sorted(out, key=lambda x: x["name"])[:limit]


@router.get("/spells")
def spells(q: str = "", limit: int = 30, v: Viewer = Depends()):
    out = [
        {"key": k, "name": s["name"], "level": s["level"], "concentration": s["concentration"]}
        for k, s in catalog.spells().items()
        if (not q or q.lower() in s["name"].lower()) and v.sees(k)
    ]
    return sorted(out, key=lambda x: (x["level"], x["name"]))[:limit]
