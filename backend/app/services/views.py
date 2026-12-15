"""Turn ORM rows into API dicts, attaching derived stats. Two audiences:

- DM views: everything.
- Player views: built only from whitelisted fields. NPC secrets, roleplay notes, DM notes, hidden participants
  and hidden containers are never included (see tests/test_player_views.py).
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.domain import combat, rules
from app.models import (
    NPC,
    Campaign,
    CoinBalance,
    Container,
    Creature,
    Currency,
    Encounter,
    Item,
    Location,
    Map,
    Pin,
    Player,
    PlayerNpcNote,
    Transaction,
)
from app.services import money
from app.srd import catalog
from app.srd.catalog import ABILITIES


def columns(obj) -> dict[str, Any]:
    out = {}
    for c in obj.__mapper__.column_attrs:
        v = getattr(obj, c.key)
        out[c.key] = v.isoformat() if hasattr(v, "isoformat") else v
    return out


def scores(c: Creature) -> dict[str, int]:
    return {a: getattr(c, a) for a in ABILITIES}


def player_class(p: Player):
    return catalog.classes().get(p.class_key or "")


def player_pb(p: Player) -> int:
    return rules.proficiency_bonus_for_level(p.level or 1)


def player_save_profs(p: Player) -> list[str]:
    if p.save_proficiencies:
        return list(p.save_proficiencies)
    cls = player_class(p)
    # SRD 5.2.1 › Classes › <class> › Core traits › Saving Throw Proficiencies (class `saving_throws`).
    return list(cls.saving_throws) if cls else []


def player_casting_ability(p: Player) -> str | None:
    if p.spellcasting_ability:
        return p.spellcasting_ability
    cls = player_class(p)
    return cls.spellcasting_ability if cls else None


def derived_for(c: Creature):
    if isinstance(c, Player):
        return rules.derive(
            scores(c),
            player_pb(c),
            player_save_profs(c),
            c.skill_proficiencies or [],
            c.skill_expertise or [],
            player_casting_ability(c),
        )
    pb = rules.proficiency_bonus_for_cr((c.challenge_rating if isinstance(c, NPC) else None) or "0")
    return rules.derive(
        scores(c),
        pb,
        c.save_proficiencies or [],
        c.skill_proficiencies or [],
        c.skill_expertise or [],
        c.spellcasting_ability,
    )


def class_features(p: Player) -> list[dict[str, Any]]:
    cls = player_class(p)
    if not cls:
        return []
    out = []
    for f in cls.features:
        levels = sorted(g["level"] for g in f.get("gained_at") or [])
        if levels and levels[0] <= (p.level or 1):
            out.append({"name": f["name"], "level": levels[0], "desc": f["desc"], "source": f"SRD 5.2.1 · {cls.name}"})
    return sorted(out, key=lambda x: (x["level"], x["name"]))


def wallet(db: Session, c: Creature) -> dict[str, int]:
    return money.balances(db, c.campaign_id, f"creature:{c.id}")


def slots(p: Player) -> dict[str, Any]:
    maximum = rules.spell_slots_for_class(p.class_key or "", p.level or 1)
    used = list(p.spell_slots_used or [0] * 9)
    return {
        "max": maximum,
        "used": used,
        "pact_max": rules.pact_slots(p.class_key or "", p.level or 1),
        "pact_used": p.pact_slots_used or 0,
    }


def creature_dm(db: Session, c: Creature, full: bool = True) -> dict[str, Any]:
    d = columns(c)
    derived = derived_for(c)
    d["derived"] = derived.as_dict()
    d["attacks"] = [
        {
            **a,
            **dict(
                zip(
                    ("to_hit", "damage_bonus"),
                    rules.attack_numbers(
                        derived.modifiers[a.get("ability", "strength")],
                        derived.proficiency_bonus,
                        a.get("proficient", True),
                        a.get("magic_bonus", 0),
                    ),
                    strict=True,
                )
            ),
        }
        for a in (c.attacks or [])
    ]
    if isinstance(c, Player):
        cls = player_class(c)
        d["class_name"] = cls.name if cls else ""
        d["hit_die"] = cls.hit_die if cls else None
        d["save_proficiencies"] = player_save_profs(c)
        d["spell_slots"] = slots(c)
        if full:
            d["class_features"] = class_features(c)
    if full:
        d["wallet"] = wallet(db, c)
        inv = db.scalar(select(Container).where(Container.owner_creature_id == c.id, Container.type == "inventory"))
        d["inventory_container_id"] = inv.id if inv else None
    loc = db.get(Location, c.location_id) if c.location_id else None
    d["location_name"] = loc.name if loc else None
    return d


# ---- player-safe projections -------------------------------------------------------------------------------

NPC_PUBLIC_FIELDS = ("id", "name", "race", "gender", "appearance", "faction")


def npc_public(db: Session, npc: NPC, player_id: int | None = None) -> dict[str, Any]:
    d = {k: getattr(npc, k) for k in NPC_PUBLIC_FIELDS}
    loc = db.get(Location, npc.location_id) if npc.location_id else None
    d["location_name"] = loc.name if loc and loc.revealed else None
    if player_id is not None:
        note = db.scalar(
            select(PlayerNpcNote).where(PlayerNpcNote.player_id == player_id, PlayerNpcNote.npc_id == npc.id)
        )
        d["my_note"] = note.text if note else ""
    return d


def party_member_public(c: Player) -> dict[str, Any]:
    cls = player_class(c)
    return {"id": c.id, "name": c.name, "race": c.race, "class_name": cls.name if cls else "", "level": c.level}


def container_tree(db: Session, root: Container, include_hidden: bool) -> dict[str, Any]:
    d = columns(root)
    d["items"] = [columns(i) for i in db.scalars(select(Item).where(Item.container_id == root.id).order_by(Item.name))]
    d["coins"] = money.balances(db, root.campaign_id, f"container:{root.id}")
    kids = db.scalars(select(Container).where(Container.parent_id == root.id).order_by(Container.name))
    d["containers"] = [
        container_tree(db, k, include_hidden) for k in kids if include_hidden or not k.hidden_from_players
    ]
    d["total_weight"] = round(
        sum(i["weight"] * i["quantity"] for i in d["items"]) + sum(k["total_weight"] for k in d["containers"]), 3
    )
    return d


def player_refs(db: Session, p: Player) -> list[str]:
    """Holder refs belonging to a player: their wallet and every container they own (recursively)."""
    refs = [f"creature:{p.id}"]
    frontier = [c.id for c in db.scalars(select(Container).where(Container.owner_creature_id == p.id))]
    while frontier:
        refs += [f"container:{i}" for i in frontier]
        frontier = [c.id for c in db.scalars(select(Container).where(Container.parent_id.in_(frontier)))]
    return refs


def transactions_for(db: Session, campaign_id: int, refs: list[str] | None = None, limit: int = 200) -> list[dict]:
    q = select(Transaction).where(Transaction.campaign_id == campaign_id)
    if refs is not None:
        q = q.where(or_(Transaction.from_ref.in_(refs), Transaction.to_ref.in_(refs)))
    return [
        columns(t) for t in db.scalars(q.order_by(Transaction.timestamp.desc(), Transaction.id.desc()).limit(limit))
    ]


# Fields of a player character that only the DM sees.
PLAYER_DM_ONLY = ("dm_notes",)


def own_character(db: Session, p: Player) -> dict[str, Any]:
    """A player's own character as they may see it: everything except the DM's notes on them."""
    d = creature_dm(db, p)
    for k in PLAYER_DM_ONLY:
        d.pop(k, None)
    return d


def item_public(i: Item) -> dict[str, Any]:
    return {
        k: getattr(i, k)
        for k in ("id", "name", "type", "quantity", "weight", "rarity", "description", "requires_attunement", "shared")
    }


def player_sheet(db: Session, p: Player) -> dict[str, Any]:
    d = own_character(db, p)
    inv = money.inventory_container(db, p)
    d["inventory"] = container_tree(db, inv, include_hidden=False)
    others = db.scalars(
        select(Container).where(
            Container.owner_creature_id == p.id, Container.type != "inventory", Container.parent_id.is_(None)
        )
    )
    d["other_containers"] = [container_tree(db, c, include_hidden=False) for c in others]
    d["transactions"] = transactions_for(db, p.campaign_id, player_refs(db, p))
    return d


def encounter_dm(db: Session, e: Encounter) -> dict[str, Any]:
    d = columns(e)
    order = ordered_participants(e)
    parts = []
    for i, part in enumerate(order):
        c = part.creature
        parts.append(
            {
                **columns(part),
                "creature": creature_dm(db, c, full=False),
                "kind": c.kind,
                "is_current": e.status == "active" and i == e.turn_index,
            }
        )
    d["participants"] = parts
    d["current_participant_id"] = order[e.turn_index].id if e.status == "active" and order else None
    return d


def ordered_participants(e: Encounter):
    by_id = {p.id: p for p in e.participants}
    ids = combat.initiative_order(combat.InitiativeEntry(p.id, p.initiative, p.tiebreak) for p in e.participants)
    return [by_id[i] for i in ids]


def encounter_player(db: Session, e: Encounter, player_id: int) -> dict[str, Any]:
    """What a player may see: visible participants' names and initiative order, their own stats, whose turn it is
    (only if that creature is visible). No NPC hit points, AC, statblocks or hidden creatures."""
    order = ordered_participants(e)
    current = order[e.turn_index] if e.status == "active" and order else None
    visible = [p for p in order if p.visible_to_players or p.creature_id == player_id]
    return {
        "id": e.id,
        "name": e.name,
        "status": e.status,
        "round": e.round,
        "order": [
            {
                "participant_id": p.id,
                "name": p.creature.name,
                "kind": p.creature.kind,
                "initiative": p.initiative,
                "is_me": p.creature_id == player_id,
                "is_current": current is not None and p.id == current.id,
            }
            for p in visible
        ],
        "current_hidden": current is not None and current not in visible,
    }


def map_out(db: Session, m: Map, for_player: bool = False, image_base: str | None = None) -> dict[str, Any]:
    """A map with its pictures and pins. For players: only pins the DM shares whose location (if any) is revealed,
    and no DM-only fields."""
    from app.services.maps import base_image

    base_url = image_base or f"/api/maps/{m.id}"
    images = [
        {
            "key": i.key,
            "role": i.role,
            "width": i.width,
            "height": i.height,
            # The version makes a replaced picture a new URL, so caches never show the old one.
            "url": f"{base_url}/images/{i.key}?v={i.filename.rsplit('-', 1)[-1].split('.')[0]}",
        }
        for i in m.images
    ]
    base = base_image(m)
    pins = []
    for p in m.pins:
        loc = db.get(Location, p.location_id) if p.location_id else None
        if for_player and (not p.visible_to_players or (loc is not None and not loc.revealed)):
            continue
        pins.append(pin_out(db, p, loc, for_player))
    d = {
        "id": m.id,
        "campaign_id": m.campaign_id,
        "name": m.name,
        "location_id": m.location_id,
        "images": images,
        "image_url": next((i["url"] for i in images if base and i["key"] == base.key), None),
        "image_width": base.width if base else None,
        "image_height": base.height if base else None,
        "pins": pins,
    }
    if not for_player:
        d["visible_to_players"] = m.visible_to_players
        d["pack_id"] = m.pack_id
    return d


def location_dm(db: Session, loc: Location) -> dict[str, Any]:
    d = columns(loc)
    d["npcs"] = [
        {"id": n.id, "name": n.name, "disposition": n.disposition, "role": n.role}
        for n in db.scalars(select(NPC).where(NPC.location_id == loc.id).order_by(NPC.name))
    ]
    d["players"] = [
        {"id": p.id, "name": p.name} for p in db.scalars(select(Player).where(Player.location_id == loc.id))
    ]
    d["items_of_interest"] = [
        columns(i) for i in db.scalars(select(Item).where(Item.location_id == loc.id, Item.container_id.is_(None)))
    ]
    d["containers"] = [
        container_tree(db, c, include_hidden=True)
        for c in db.scalars(
            select(Container).where(Container.owner_location_id == loc.id, Container.parent_id.is_(None))
        )
    ]
    d["children"] = [
        {"id": c.id, "name": c.name} for c in db.scalars(select(Location).where(Location.parent_id == loc.id))
    ]
    sub = db.scalar(select(Map).where(Map.location_id == loc.id))
    d["sub_map_id"] = sub.id if sub else None
    return d


def currency_out(c: Currency) -> dict[str, Any]:
    return columns(c)


def coin_balance_out(b: CoinBalance) -> dict[str, Any]:
    return columns(b)


def pin_out(db: Session, p: Pin, loc: Location | None = None, for_player: bool = False) -> dict[str, Any]:
    if loc is None and p.location_id:
        loc = db.get(Location, p.location_id)
    d = {
        "id": p.id,
        "map_id": p.map_id,
        "x": p.x,
        "y": p.y,
        "label": p.label,
        "type": p.type,
        "location_id": p.location_id,
        "location_name": loc.name if loc else None,
    }
    if not for_player:
        d.update(visible_to_players=p.visible_to_players, confidence=p.confidence, marker_key=p.marker_key)
    return d


def holder_of(db: Session, item: Item) -> tuple[Creature | None, bool]:
    """The creature holding an item (walking up nested containers) and whether any container on the way is hidden
    from players."""
    hidden, cid = False, item.container_id
    while cid:
        c = db.get(Container, cid)
        if c is None:
            break
        hidden = hidden or c.hidden_from_players
        if c.owner_creature_id:
            return db.get(Creature, c.owner_creature_id), hidden
        cid = c.parent_id
    return None, hidden


def shared_items(db: Session, campaign_id: int) -> list[dict[str, Any]]:
    """Items marked shared that a player character holds (not in hidden containers), with who holds them."""
    out = []
    for i in db.scalars(select(Item).where(Item.campaign_id == campaign_id, Item.shared.is_(True)).order_by(Item.name)):
        holder, hidden = holder_of(db, i)
        if isinstance(holder, Player) and not hidden:
            out.append({**item_public(i), "holder_id": holder.id, "holder_name": holder.name})
    return out


def current_location(db: Session, campaign: Campaign, player_id: int | None = None) -> dict[str, Any]:
    """Where the party is, the NPCs there and the places inside it. With player_id, only what that player may see:
    nothing unless the location is revealed, then only revealed NPCs and revealed places."""
    loc = db.get(Location, campaign.current_location_id) if campaign.current_location_id else None
    for_player = player_id is not None
    if loc is None or (for_player and not loc.revealed):
        return {"location": None, "npcs": [], "places": []}
    trail, parent = [], loc.parent_id
    while parent and len(trail) < 20:
        p = db.get(Location, parent)
        if p is None or (for_player and not p.revealed):
            break
        trail.insert(0, p.name)
        parent = p.parent_id
    npc_q = select(NPC).where(NPC.location_id == loc.id).order_by(NPC.name)
    kids_q = select(Location).where(Location.parent_id == loc.id).order_by(Location.name)
    if for_player:
        npc_q = npc_q.where(NPC.revealed.is_(True))
        kids_q = kids_q.where(Location.revealed.is_(True))
        place = {"id": loc.id, "name": loc.name, "details": loc.details, "trail": trail}
        npcs = [npc_public(db, n, player_id) for n in db.scalars(npc_q)]
        places = [{"id": k.id, "name": k.name, "details": k.details} for k in db.scalars(kids_q)]
    else:
        place = {**columns(loc), "trail": trail}
        npcs = [creature_dm(db, n, full=False) for n in db.scalars(npc_q)]
        places = [columns(k) for k in db.scalars(kids_q)]
    return {"location": place, "npcs": npcs, "places": places}
