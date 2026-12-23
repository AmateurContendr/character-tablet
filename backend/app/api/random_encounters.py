"""DM-only original random encounters from the DM's own rolls, with campaign-scoped creature access."""

from __future__ import annotations

import secrets
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import schemas as S
from app.api import dm
from app.api.deps import roll_step
from app.auth.deps import require_dm
from app.content import homebrew
from app.db import get_session
from app.domain import encounter as difficulty
from app.domain import tablerolls
from app.domain.tablerolls import TableRolls
from app.models import NPC, Location, Membership, Player
from app.services import addons, creature_art, money, npcgen, packaccess
from app.srd import catalog

router = APIRouter(prefix="/api/campaigns/{cid}/addons/random-encounters", dependencies=[Depends(require_dm)])
DB = Depends(get_session)
HABITATS = (
    "Any",
    "Forest",
    "Ocean",
    "Coast",
    "City",
    "Village",
    "Mountain",
    "Desert",
    "Swamp",
    "Plains",
    "Underground",
)
# App-made generic placement suggestions, not official creature habitats.
LAND_TYPES = {
    "Forest": {"beast", "fey", "plant", "monstrosity"},
    "City": {"humanoid", "construct", "undead", "fiend", "celestial"},
    "Village": {"humanoid", "beast", "fey", "undead"},
    "Mountain": {"dragon", "giant", "beast", "elemental"},
    "Desert": {"beast", "elemental", "monstrosity", "dragon"},
    "Swamp": {"beast", "plant", "undead", "ooze", "monstrosity"},
    "Plains": {"beast", "humanoid", "giant", "monstrosity"},
    "Underground": {"aberration", "ooze", "undead", "monstrosity", "construct"},
    "Coast": {"humanoid", "elemental", "beast"},
}


def kind(sb):
    t = sb.get("type") or {}
    return (t.get("name") if isinstance(t, dict) else str(t)).lower()


def matches(sb, habitat):
    if habitat == "Any":
        return True
    tags = sb.get("environments") or []
    if tags:
        return any(habitat.lower() in str(tag).lower() for tag in tags)
    speed = sb.get("speed") or {}
    aquatic = bool(speed.get("swim")) if isinstance(speed, dict) else "swim" in str(speed).lower()
    if habitat == "Ocean":
        return aquatic
    return (habitat == "Coast" and aquatic) or kind(sb) in LAND_TYPES.get(habitat, set())


def available(db, cid):
    used = packaccess.of_campaign(db, cid)
    docs = catalog.pack_documents()
    owners = set(db.scalars(select(Membership.user_id).where(Membership.campaign_id == cid)))
    # Only SRD, the campaign's packs and member-created homebrew.
    return {
        key: sb
        for key, sb in catalog.creatures().items()
        if sb.get("document") == "srd-2024" or docs.get(key) in used or homebrew.owner_of(key) in owners
    }


def party(db, cid):
    return list(db.scalars(select(Player).where(Player.campaign_id == cid)))


class GenerateIn(BaseModel):
    creature_type: str = Field(default="", max_length=60)
    creature_key: str = Field(default="", max_length=120)
    cr_min: float = Field(default=0, ge=0, le=30)
    cr_max: float = Field(default=30, ge=0, le=30)
    difficulty: Literal["low", "moderate", "high"] = "moderate"
    habitat: str = "Any"
    combat: bool = True
    rolls: list[S.RollIn] = Field(default_factory=list, max_length=tablerolls.MAX_ROLLS)

    @model_validator(mode="after")
    def validate_filters(self):
        if self.cr_min > self.cr_max or self.habitat not in HABITATS:
            raise ValueError("Invalid CR range or habitat")
        return self


class NamedCreature(BaseModel):
    key: str = Field(min_length=1, max_length=120)
    name: str = Field(min_length=1, max_length=200)


class SaveIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    creatures: list[NamedCreature] = Field(min_length=1, max_length=50)
    combat: bool = True
    hook: str = Field(default="", max_length=500)
    location_id: int | None = None


@router.get("")
def options(cid: int, db: Session = DB):
    addons.enabled_addon(db, cid, "random-encounters")
    pool = available(db, cid)
    return {
        "habitats": HABITATS,
        "types": sorted({kind(sb) for sb in pool.values()}),
        "creatures": sorted(
            [
                {
                    "key": k,
                    "name": sb["name"],
                    "type": kind(sb),
                    "cr": float(catalog.cr_value(sb.get("challenge_rating"))),
                }
                for k, sb in pool.items()
            ],
            key=lambda x: x["name"],
        ),
        "budgets": difficulty.party_budget(p.level or 1 for p in party(db, cid)),
        "locations": [
            {"id": loc.id, "name": loc.name} for loc in db.scalars(select(Location).where(Location.campaign_id == cid))
        ],
    }


@router.post("/generate")
def generate(cid: int, body: GenerateIn, db: Session = DB):
    """One step of rolling up an encounter: the next roll the DM should make, or the finished encounter. The dice
    choose the creature, how many and the situation; the individuals' names are picked for the DM to edit."""
    addons.enabled_addon(db, cid, "random-encounters")
    return roll_step(body.rolls, lambda rolls: _generate(db, cid, body, rolls))


def _generate(db: Session, cid: int, body: GenerateIn, rolls: TableRolls) -> dict[str, Any]:
    pool = [
        (k, sb)
        for k, sb in available(db, cid).items()
        if (not body.creature_type or kind(sb) == body.creature_type.lower())
        and (not body.creature_key or k == body.creature_key)
        and body.cr_min <= catalog.cr_value(sb.get("challenge_rating")) <= body.cr_max
        and matches(sb, body.habitat)
    ]
    pool.sort(key=lambda x: (x[1]["name"], x[0]))  # the same roll always means the same creature
    if not pool:
        raise HTTPException(422, "No creatures match these filters")
    levels = [p.level or 1 for p in party(db, cid)]
    # Select a size for a homogeneous group that actually falls within the desired XP band.
    if body.combat:
        budgets = difficulty.party_budget(levels)
        band = difficulty.DIFFICULTIES.index(body.difficulty)
        lower = budgets[difficulty.DIFFICULTIES[band - 1]] if band else -1
        upper = budgets[body.difficulty]
        fits = []
        for key, sb in pool:
            xp = catalog.creature_xp(key)
            if xp is None:
                continue
            counts = [n for n in range(1, 51) if lower < n * xp <= upper]
            if levels and counts:
                fits.append((key, sb, counts))
        if not fits:
            raise HTTPException(
                422, "No encounter at this difficulty matches your filters; choose a different CR or type"
            )
        key, sb, counts = rolls.pick("creature", "Which creature do they meet?", fits, lambda f: f[1]["name"])
        count = rolls.pick(f"count-{key}", f"How many? ({sb['name']})", counts, lambda n: f"{n} × {sb['name']}")
    else:
        key, sb = rolls.pick("creature", "Which creature do they meet?", pool, lambda f: f[1]["name"])
        count = 1
    taken = set(db.scalars(select(NPC.name).where(NPC.campaign_id == cid)))
    names = []
    for _ in range(count):
        # Original generic individual names; applicable to every creature species.
        stem = secrets.choice(
            ("Aster", "Bram", "Cinder", "Dusk", "Ember", "Flint", "Gale", "Hollow", "Iris", "Jade", "Kestrel", "Lark")
        )
        name = f"{stem} ({sb['name']})"
        n = 2
        while name in taken:
            name = f"{stem} {n} ({sb['name']})"
            n += 1
        taken.add(name)
        names.append({"key": key, "name": name, "creature": sb["name"]})
    setting = body.habitat if body.habitat != "Any" else "road"
    hook = rolls.pick(
        "hook-combat" if body.combat else "hook-social",
        "What is the situation?",
        (
            "A sudden confrontation blocks the party's route.",
            "The creatures defend a nearby shelter.",
            "The party stumbles on a tense standoff.",
        )
        if body.combat
        else (
            "A chance meeting offers the party a lead.",
            "A stranger seeks help with a local problem.",
            "An unusual sight invites the party to investigate.",
        ),
        str,
    )
    rated = difficulty.rate(levels, [catalog.creature_xp(key)] * count) if body.combat else None
    return {
        "name": f"{setting}: {sb['name']}",
        "hook": hook,
        "combat": body.combat,
        "creatures": names,
        "enemy_xp": rated.enemy_xp if rated else None,
        "difficulty": rated.rating if rated else None,
    }


@router.post("/save", status_code=201)
def save(cid: int, body: SaveIn, db: Session = DB):
    addons.enabled_addon(db, cid, "random-encounters")
    pool = available(db, cid)
    if any(c.key not in pool for c in body.creatures):
        raise HTTPException(422, "A creature is no longer available in this campaign")
    if body.location_id is not None:
        loc = db.get(Location, body.location_id)
        if loc is None or loc.campaign_id != cid:
            raise HTTPException(422, "Choose a campaign location")
    ids = []
    for c in body.creatures:
        sb = pool[c.key]
        n = NPC(
            campaign_id=cid,
            name=c.name,
            role=sb["name"],
            alignment=sb.get("alignment") or "",
            disposition="hostile" if body.combat else "neutral",
            location_id=body.location_id,
            tags=["random encounter"],
            goals=body.hook,
            **npcgen.statblock_fields(c.key),
        )
        db.add(n)
        db.flush()
        n.portrait_file = creature_art.copy_for_npc(db, cid, n.id, c.key)
        money.inventory_container(db, n)
        ids.append(n.id)
    if body.combat:
        e = dm.post_encounter(
            cid,
            S.EncounterIn(
                name=body.name,
                location_id=body.location_id,
                roster=S.EncounterRoster(
                    friendly=S.EncounterSide(creature_ids=[p.id for p in party(db, cid)]),
                    enemy=S.EncounterSide(creature_ids=ids),
                ),
            ),
            db,
        )
        return {"encounter_id": e["id"], "npc_ids": ids}
    db.commit()
    return {"encounter_id": None, "npc_ids": ids}
