"""Player-side endpoints. Everything here is scoped to one player character and built from player-safe
projections in app.services.views, so DM secrets (NPC roleplay blocks, secrets, DM notes, hidden participants,
hidden containers, unrevealed locations) can't leak through these routes."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import schemas as S
from app.api import dm
from app.api.deps import get_or_404
from app.auth.deps import require_player_view
from app.db import get_session
from app.models import NPC, Campaign, Encounter, Item, Location, Map, Participant, Player, PlayerNpcNote
from app.services import views

router = APIRouter(prefix="/api/campaigns/{cid}/as-player/{pid}", dependencies=[Depends(require_player_view)])
DB = Depends(get_session)


def me(db: Session, cid: int, pid: int) -> Player:
    p = db.get(Player, pid)
    if p is None or p.campaign_id != cid:
        raise HTTPException(404, "Player not found in this campaign")
    return p


@router.get("/sheet")
def sheet(cid: int, pid: int, db: Session = DB):
    d = views.player_sheet(db, me(db, cid, pid))
    db.commit()
    return d


@router.patch("/sheet")
def edit_sheet(cid: int, pid: int, body: dict, db: Session = DB):
    """Players may edit their own notes and backstory."""
    p = me(db, cid, pid)
    allowed = {"notes", "backstory"}
    bad = set(body) - allowed
    if bad:
        raise HTTPException(403, f"Players can't edit {sorted(bad)} here")
    for k, v in body.items():
        setattr(p, k, str(v))
    db.commit()
    return views.player_sheet(db, p)


@router.get("/party")
def party(cid: int, pid: int, db: Session = DB):
    me(db, cid, pid)
    return [
        views.party_member_public(p)
        for p in db.scalars(select(Player).where(Player.campaign_id == cid).order_by(Player.name))
    ]


@router.get("/npcs")
def npcs_met(cid: int, pid: int, db: Session = DB):
    me(db, cid, pid)
    rows = db.scalars(select(NPC).where(NPC.campaign_id == cid, NPC.revealed.is_(True)).order_by(NPC.name))
    return [views.npc_public(db, n, pid) for n in rows]


@router.put("/npcs/{nid}/note")
def put_note(cid: int, pid: int, nid: int, body: S.NoteIn, db: Session = DB):
    me(db, cid, pid)
    n = db.get(NPC, nid)
    if n is None or n.campaign_id != cid or not n.revealed:
        raise HTTPException(404, "NPC not found")
    note = db.scalar(select(PlayerNpcNote).where(PlayerNpcNote.player_id == pid, PlayerNpcNote.npc_id == nid))
    if note is None:
        note = PlayerNpcNote(player_id=pid, npc_id=nid, text="")
        db.add(note)
    note.text = body.text
    db.commit()
    return views.npc_public(db, n, pid)


@router.get("/combat")
def my_combat(cid: int, pid: int, db: Session = DB):
    p = me(db, cid, pid)
    enc = db.scalar(
        select(Encounter)
        .join(Participant)
        .where(Encounter.campaign_id == cid, Encounter.status == "active", Participant.creature_id == pid)
        .order_by(Encounter.id.desc())
    )
    return {
        "me": views.own_character(db, p),
        "encounter": views.encounter_player(db, enc, pid) if enc else None,
    }


@router.get("/maps")
def maps(cid: int, pid: int, db: Session = DB):
    me(db, cid, pid)
    out = []
    for m in db.scalars(select(Map).where(Map.campaign_id == cid)):
        if m.location_id:
            loc = db.get(Location, m.location_id)
            if loc and not loc.revealed:
                continue
        d = views.map_out(db, m, for_player=True)
        if d["image_url"]:
            d["image_url"] = f"/api/campaigns/{cid}/as-player/{pid}/maps/{m.id}/image"
        d["pins"] = [
            {k: pin[k] for k in ("id", "x", "y", "label", "location_id", "location_name")} for pin in d["pins"]
        ]
        out.append(d)
    return out


@router.get("/locations/{lid}")
def location(cid: int, pid: int, lid: int, db: Session = DB):
    me(db, cid, pid)
    loc = get_or_404(db, Location, lid, cid)
    if not loc.revealed:
        raise HTTPException(404, "Location not found")
    return {
        "id": loc.id,
        "name": loc.name,
        "details": loc.details,
        "npcs": [
            views.npc_public(db, n, pid)
            for n in db.scalars(select(NPC).where(NPC.location_id == lid, NPC.revealed.is_(True)))
        ],
    }


@router.get("/here")
def here(cid: int, pid: int, db: Session = DB):
    """Where the party is now (if the DM has revealed it), the NPCs there and the places inside it."""
    me(db, cid, pid)
    return views.current_location(db, get_or_404(db, Campaign, cid), player_id=pid)


@router.get("/shared-items")
def shared_items(cid: int, pid: int, db: Session = DB):
    """Items the party's characters hold and have marked as shared."""
    me(db, cid, pid)
    return views.shared_items(db, cid)


@router.post("/items/{iid}/share")
def share_item(cid: int, pid: int, iid: int, body: S.ShareIn, db: Session = DB):
    """Show or hide one of your own items to the rest of the party. It stays in your inventory either way."""
    me(db, cid, pid)
    item = db.get(Item, iid)
    holder = views.holder_of(db, item)[0] if item and item.campaign_id == cid else None
    if holder is None or holder.id != pid:
        raise HTTPException(404, "You don't hold that item")
    item.shared = body.shared
    db.commit()
    return views.item_public(item)


# ---- quick actions on your own character ---------------------------------------------------------------------


@router.post("/damage")
def damage(cid: int, pid: int, body: S.Amount, db: Session = DB):
    return dm.damage_creature(db, me(db, cid, pid), body.amount)


@router.post("/heal")
def heal(cid: int, pid: int, body: S.Amount, db: Session = DB):
    return dm.heal_creature(db, me(db, cid, pid), body.amount)


@router.post("/temp-hp")
def temp(cid: int, pid: int, body: S.TempHp, db: Session = DB):
    return dm.temp_hp_creature(db, me(db, cid, pid), body)


@router.post("/conditions")
def conditions(cid: int, pid: int, body: S.ConditionChange, db: Session = DB):
    return dm.conditions_creature(db, me(db, cid, pid), body)


@router.post("/concentration")
def concentration(cid: int, pid: int, body: S.Concentration, db: Session = DB):
    return dm.concentration_creature(db, me(db, cid, pid), body)


@router.post("/slots")
def slots(cid: int, pid: int, body: S.SlotChange, db: Session = DB):
    return dm.change_slot(db, me(db, cid, pid), body)


@router.post("/pact-slots")
def pact(cid: int, pid: int, body: S.PactSlotChange, db: Session = DB):
    return dm.change_pact_slot(db, me(db, cid, pid), body.delta)


@router.get("/maps/{mid}/image")
def map_image(cid: int, pid: int, mid: int, db: Session = DB):
    """A map image the player may see: a campaign map that isn't the sub-map of an unrevealed location."""
    me(db, cid, pid)
    m = db.get(Map, mid)
    if m is None or m.campaign_id != cid:
        raise HTTPException(404, "Not found")
    if m.location_id:
        loc = db.get(Location, m.location_id)
        if loc and not loc.revealed:
            raise HTTPException(404, "Not found")
    return dm.map_image(m.id, db)
