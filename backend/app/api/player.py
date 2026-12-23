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
from app.domain import rules
from app.models import (
    NPC,
    Campaign,
    Encounter,
    Item,
    Location,
    LoreDocument,
    Map,
    Membership,
    Participant,
    Player,
    PlayerNpcNote,
)
from app.services import character_edits, economy, encounter_log, loot, money, moves, notify, player_notes, views
from app.srd import catalog

router = APIRouter(prefix="/api/campaigns/{cid}/as-player/{pid}", dependencies=[Depends(require_player_view)])
DB = Depends(get_session)


def me(db: Session, cid: int, pid: int) -> Player:
    p = db.get(Player, pid)
    if p is None or p.campaign_id != cid:
        raise HTTPException(404, "Player not found in this campaign")
    return p


@router.get("/party/{character_id}/portrait")
def party_portrait(cid: int, pid: int, character_id: int, db: Session = DB):
    me(db, cid, pid)
    response = dm.portrait_response(me(db, cid, character_id).portrait_file)
    response.headers["Cache-Control"] = "private, no-store"
    return response


@router.get("/summary")
def campaign_summary(cid: int, pid: int, db: Session = DB):
    me(db, cid, pid)
    return views.campaign_summary(db, get_or_404(db, Campaign, cid), dm=False)


@router.get("/sheet")
def sheet(cid: int, pid: int, db: Session = DB):
    d = views.player_sheet(db, me(db, cid, pid))
    db.commit()
    return d


@router.patch("/sheet")
def edit_sheet(cid: int, pid: int, body: dict, db: Session = DB):
    """Players may edit their own notes; backstory changes go through character edit approval."""
    p = me(db, cid, pid)
    allowed = {"notes"}
    bad = set(body) - allowed
    if bad:
        raise HTTPException(403, f"Players can't edit {sorted(bad)} here")
    for k, v in body.items():
        if str(v) != (p.notes or ""):
            player_notes.add(db, p, "player_note", str(v) or "Notes cleared.")
        setattr(p, k, str(v))
    db.commit()
    return views.player_sheet(db, p)


@router.get("/note-entries")
def my_note_entries(cid: int, pid: int, db: Session = DB):
    return player_notes.list_entries(db, me(db, cid, pid))


@router.post("/note-entries", status_code=201)
def add_my_note(cid: int, pid: int, body: S.PlayerNoteIn, db: Session = DB):
    p = me(db, cid, pid)
    text = body.body.strip()
    if not text or body.kind == "dm_note":
        raise HTTPException(422, "Choose a player note or message and enter its text")
    player_notes.add(db, p, body.kind, text)
    if body.kind == "player_note":
        p.notes = "\n\n".join(filter(None, [p.notes, text]))
    else:
        users = db.scalars(select(Membership.user_id).where(Membership.campaign_id == cid, Membership.role == "dm"))
        notify.to_users(db, users, cid, "shared", f"{p.name} sent a message.", f"/c/{cid}/dm/notes/players")
    db.commit()
    return player_notes.list_entries(db, p)


@router.get("/character-edits")
def character_edit_state(cid: int, pid: int, db: Session = DB):
    p = me(db, cid, pid)
    return {"draft": character_edits.draft(p), "requests": character_edits.list_requests(db, cid, pid)}


@router.post("/character-edits", status_code=201)
def submit_character_edit(cid: int, pid: int, body: S.CharacterEditIn, db: Session = DB):
    return character_edits.submit(db, me(db, cid, pid), body)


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


@router.get("/npcs/{nid}/portrait")
def npc_portrait(cid: int, pid: int, nid: int, db: Session = DB):
    """The picture of an NPC the party has met."""
    from app.api.dm import portrait_response

    me(db, cid, pid)
    n = db.get(NPC, nid)
    if n is None or n.campaign_id != cid or not n.revealed:
        raise HTTPException(404, "NPC not found")
    return portrait_response(n.portrait_file)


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
    history = db.scalars(
        select(Encounter)
        .join(Participant)
        .where(Encounter.campaign_id == cid, Encounter.status == "ended", Participant.creature_id == pid)
        .order_by(Encounter.ended_at.desc(), Encounter.id.desc())
    )
    mine = next((x for x in enc.participants if x.creature_id == pid), None) if enc else None
    return {
        "me": views.own_character(db, p),
        "encounter": views.encounter_player(db, enc, pid) if enc else None,
        "card": moves.card(db, enc, mine) if enc and mine else None,
        "history": [views.encounter_history_player(e) for e in history],
    }


@router.get("/encounters/{eid}/events")
def encounter_events(cid: int, pid: int, eid: int, db: Session = DB):
    """The log of an encounter you took part in (filtered: see views.encounter_events_player)."""
    me(db, cid, pid)
    e = db.get(Encounter, eid)
    if e is None or e.campaign_id != cid or e.status == "planned":
        raise HTTPException(404, "Not found")
    if not any(p.creature_id == pid for p in e.participants) and not any(
        x["creature_id"] == pid for x in (e.summary or [])
    ):
        raise HTTPException(404, "Not found")
    return views.encounter_events_player(db, e, pid)


def _player_can_see_map(db: Session, m: Map) -> bool:
    """A map the DM has shown to players, and not the sub-map of a location they don't know about."""
    if m.revealed is False:
        return False
    if m.location_id:
        loc = db.get(Location, m.location_id)
        if loc and not loc.revealed:
            return False
    return True


@router.get("/maps")
def maps(cid: int, pid: int, db: Session = DB):
    me(db, cid, pid)
    out = []
    rows = db.scalars(select(Map).where(Map.campaign_id == cid).order_by(Map.is_default.desc(), Map.id))
    for m in rows:
        if not _player_can_see_map(db, m):
            continue
        d = views.map_out(db, m, for_player=True, base_url=f"/api/campaigns/{cid}/as-player/{pid}/maps/{m.id}/image")
        # Whitelisted fields only (no pack ids, file names or hidden pins).
        out.append(
            {
                "id": m.id,
                "name": m.name,
                "location_id": m.location_id,
                "is_default": d["is_default"],
                "image_url": d["image_url"],
                "image_width": m.image_width,
                "image_height": m.image_height,
                "images": d["images"],
                "pins": [
                    {k: pin[k] for k in ("id", "x", "y", "label", "type", "location_id", "location_name")}
                    for pin in d["pins"]
                ],
            }
        )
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
    if body.shared and not item.shared:
        others = db.scalars(select(Player.id).where(Player.campaign_id == cid, Player.id != pid))
        notify.to_players(
            db, cid, others, "shared", f"{holder.name} shared an item with the party: {item.name}.", "inventory/shared"
        )
    item.shared = body.shared
    db.commit()
    return views.item_public(item)


@router.post("/loot/{iid}/claim")
def claim_loot(cid: int, pid: int, iid: int, body: S.ClaimIn, db: Session = DB):
    """Take loot lying at the party's current location into your own inventory."""
    p = me(db, cid, pid)
    try:
        item = loot.claim(db, p, iid, body.quantity)
    except money.MoneyError as err:
        db.rollback()
        raise HTTPException(409, str(err)) from err
    db.commit()
    return views.item_public(item)


@router.post("/loot-coins/claim")
def claim_loot_coins(cid: int, pid: int, body: S.ClaimCoinsIn, db: Session = DB):
    """Take coins lying at the party's current location into your wallet."""
    p = me(db, cid, pid)
    try:
        coins = loot.claim_coins(db, p, body.amounts)
    except money.MoneyError as err:
        db.rollback()
        raise HTTPException(409, str(err)) from err
    db.commit()
    return {"coins": coins}


# ---- quick actions on your own character ---------------------------------------------------------------------


@router.post("/damage")
def damage(cid: int, pid: int, body: S.Amount, db: Session = DB):
    p = me(db, cid, pid)
    dm.damage_creature(db, p, body.amount)
    return views.own_character(db, p)


@router.post("/heal")
def heal(cid: int, pid: int, body: S.Amount, db: Session = DB):
    p = me(db, cid, pid)
    dm.heal_creature(db, p, body.amount)
    return views.own_character(db, p)


@router.post("/temp-hp")
def temp(cid: int, pid: int, body: S.TempHp, db: Session = DB):
    p = me(db, cid, pid)
    dm.temp_hp_creature(db, p, body)
    return views.own_character(db, p)


@router.post("/conditions")
def conditions(cid: int, pid: int, body: S.ConditionChange, db: Session = DB):
    p = me(db, cid, pid)
    dm.conditions_creature(db, p, body)
    return views.own_character(db, p)


@router.post("/concentration")
def concentration(cid: int, pid: int, body: S.Concentration, db: Session = DB):
    p = me(db, cid, pid)
    dm.concentration_creature(db, p, body)
    return views.own_character(db, p)


@router.post("/cast-spell")
def cast_spell(cid: int, pid: int, body: S.CastSpellIn, db: Session = DB):
    """Record casting outside an encounter. Combat uses its existing action economy and slot controls."""
    p = me(db, cid, pid)
    active = db.scalar(select(Encounter.id).join(Participant).where(
        Encounter.campaign_id == cid, Encounter.status == "active", Participant.creature_id == pid
    ))
    if active is not None:
        raise HTTPException(409, "Use the Combat tab to cast during an encounter")
    spells = p.spells or []
    if body.spell_index >= len(spells):
        raise HTTPException(404, "Spell not found")
    spell = spells[body.spell_index]
    reference = catalog.spells().get(spell.get("srd_key") or "")
    level = (reference or spell).get("level", 0)
    if level and not spell.get("prepared", True):
        raise HTTPException(409, "This spell is not prepared")
    if level == 0:
        if body.pact or body.slot_level:
            raise HTTPException(422, "Cantrips do not spend spell slots")
    elif body.pact:
        pact_level = rules.pact_slot_level(p.class_key or "", p.level or 1)
        if pact_level is None or pact_level < level or body.slot_level != pact_level:
            raise HTTPException(422, "Pact slot is not high enough for this spell")
        dm.change_pact_slot(db, p, 1)
    else:
        if body.slot_level < level:
            raise HTTPException(422, "Choose a slot at least as high as the spell")
        dm.change_slot(db, p, S.SlotChange(level=body.slot_level, delta=1))
    return views.own_character(db, p)


@router.post("/slots")
def slots(cid: int, pid: int, body: S.SlotChange, db: Session = DB):
    p = me(db, cid, pid)
    dm.change_slot(db, p, body)
    return views.own_character(db, p)


@router.post("/pact-slots")
def pact(cid: int, pid: int, body: S.PactSlotChange, db: Session = DB):
    p = me(db, cid, pid)
    dm.change_pact_slot(db, p, body.delta)
    return views.own_character(db, p)


@router.get("/maps/{mid}/image")
def map_image(cid: int, pid: int, mid: int, key: str = "base", db: Session = DB):
    """An image of a map the player may see."""
    me(db, cid, pid)
    m = db.get(Map, mid)
    if m is None or m.campaign_id != cid or not _player_can_see_map(db, m):
        raise HTTPException(404, "Not found")
    return dm.serve_map_image(m, key)


# ---- Sharing notes with other players, and lore documents shared by the DM ----


def _note_view(p: Player) -> dict:
    # Whitelisted fields only: another player's name and the notes they chose to share.
    return {"id": p.id, "name": p.name, "notes": p.notes or ""}


@router.get("/notes/sharing")
def notes_sharing(cid: int, pid: int, db: Session = DB):
    """Who you share your notes with, and the party you can pick from."""
    p = me(db, cid, pid)
    party = db.scalars(select(Player).where(Player.campaign_id == cid, Player.id != pid).order_by(Player.name))
    return {"shared_with": list(p.notes_shared_with or []), "party": [{"id": x.id, "name": x.name} for x in party]}


@router.put("/notes/sharing")
def share_notes(cid: int, pid: int, body: S.ShareWithIn, db: Session = DB):
    """Share your notes with these players (replaces the list). Players newly added get a notification."""
    p = me(db, cid, pid)
    valid = set(db.scalars(select(Player.id).where(Player.campaign_id == cid, Player.id != pid)))
    if set(body.player_ids) - valid:
        raise HTTPException(422, "Pick other players from this campaign")
    new = [x for x in dict.fromkeys(body.player_ids) if x not in (p.notes_shared_with or [])]
    p.notes_shared_with = list(dict.fromkeys(body.player_ids))
    notify.to_players(db, cid, new, "shared", f"{p.name} shared their notes with you.", "notes?tab=shared")
    db.commit()
    return {"shared_with": p.notes_shared_with}


@router.get("/notes/shared-with-me")
def notes_shared_with_me(cid: int, pid: int, db: Session = DB):
    me(db, cid, pid)
    rows = db.scalars(select(Player).where(Player.campaign_id == cid, Player.id != pid).order_by(Player.name))
    return [_note_view(x) for x in rows if pid in (x.notes_shared_with or [])]


def _lore_view(d: LoreDocument) -> dict:
    # Whitelisted: never who else it's shared with.
    return {
        "id": d.id,
        "title": d.title,
        "description": d.description,
        "body": d.body,
        "font": d.font,
        "background": d.background,
        "updated_at": d.updated_at,
    }


@router.get("/lore")
def my_lore(cid: int, pid: int, db: Session = DB):
    """Lore documents the DM shared with this player."""
    me(db, cid, pid)
    rows = db.scalars(select(LoreDocument).where(LoreDocument.campaign_id == cid).order_by(LoreDocument.title))
    return [_lore_view(d) for d in rows if pid in (d.shared_with or [])]


@router.post("/encounters/{eid}/end-turn")
def end_my_turn(cid: int, pid: int, eid: int, db: Session = DB):
    """End your own turn: only while the encounter runs and it is your character's turn (the DM can always move
    the turn on). Returns your combat view."""
    p = me(db, cid, pid)
    e = db.get(Encounter, eid)
    if e is None or e.campaign_id != cid or not any(x.creature_id == pid for x in e.participants):
        raise HTTPException(404, "Not found")
    order = views.ordered_participants(e)
    if e.status != "active" or not order or order[e.turn_index].creature_id != pid:
        raise HTTPException(409, "It is not your turn")
    encounter_log.log(db, e, "turn_end", p)
    before = e.round
    economy.advance(e, 1)
    if e.round > before:
        encounter_log.log(db, e, "round")
    db.commit()
    return views.encounter_player(db, e, pid)


def _my_participant(db: Session, cid: int, pid: int, eid: int) -> Participant:
    me(db, cid, pid)
    e = db.get(Encounter, eid)
    mine = next((x for x in e.participants if x.creature_id == pid), None) if e and e.campaign_id == cid else None
    if mine is None:
        raise HTTPException(404, "Not found")
    return mine


def _my_move(db: Session, mine: Participant, fn, arg):
    try:
        fn(db, mine.encounter, mine, arg, True)
    except moves.MoveError as err:
        db.rollback()
        raise HTTPException(409, str(err)) from err
    db.commit()
    return moves.card(db, mine.encounter, mine)


@router.get("/encounters/{eid}/card")
def my_card(cid: int, pid: int, eid: int, db: Session = DB):
    """Your own combat panel: your numbers, moves, and action / Bonus Action / Reaction."""
    mine = _my_participant(db, cid, pid, eid)
    return moves.card(db, mine.encounter, mine)


@router.post("/encounters/{eid}/use")
def use_move(cid: int, pid: int, eid: int, body: S.UseMove, db: Session = DB):
    """Take a move: an action or Bonus Action on your turn, a Reaction any time while the encounter runs."""
    return _my_move(db, _my_participant(db, cid, pid, eid), moves.take, body.move_id)


@router.post("/encounters/{eid}/drink")
def drink_potion(cid: int, pid: int, eid: int, body: S.DrinkPotion, db: Session = DB):
    """Drink a potion from your inventory with your Bonus Action (on your turn); it is used up."""
    return _my_move(db, _my_participant(db, cid, pid, eid), moves.drink, body.item_id)
