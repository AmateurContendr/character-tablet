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
    EncounterEvent,
    Item,
    Location,
    Map,
    Participant,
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
        "pact_level": rules.pact_slot_level(p.class_key or "", p.level or 1),
        "pact_used": p.pact_slots_used or 0,
    }


def creature_dm(db: Session, c: Creature, full: bool = True) -> dict[str, Any]:
    d = columns(c)
    derived = derived_for(c)
    d["derived"] = derived.as_dict()
    d["derived"]["initiative_bonus"] = initiative_modifier(c)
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
        from app.domain.downtime import disadvantage

        d["downtime_disadvantage"] = disadvantage(c.downtime_exhaustion or 0)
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
    # Only whether there is a picture (and a cache key), never the stored file name.
    d["portrait"] = npc.portrait_file.rsplit("_", 1)[-1].split(".")[0] if npc.portrait_file else None
    if player_id is not None:
        note = db.scalar(
            select(PlayerNpcNote).where(PlayerNpcNote.player_id == player_id, PlayerNpcNote.npc_id == npc.id)
        )
        d["my_note"] = note.text if note else ""
    return d


def party_member_public(c: Player) -> dict[str, Any]:
    cls = player_class(c)
    return {"id": c.id, "name": c.name, "race": c.race, "class_name": cls.name if cls else "", "level": c.level}


def item_metadata(db: Session, i: Item) -> dict[str, Any]:
    """Source display only: a name match is a public reference, not a change to the item's provenance or stats."""
    from app.services import compendium, packaccess

    entry = catalog.items_catalog().get(i.srd_key) if i.srd_key else None
    reference = False
    if entry is None and not i.srd_key:
        entry = catalog.public_item_references().get(i.name.strip().casefold())
        reference = entry is not None and i.source != "srd"
    label = None
    if entry is not None:
        if catalog.is_srd(entry):
            label = compendium.SRD_SOURCE
            reference = reference or i.source != "srd"
        elif catalog.is_app_made(entry):
            label = compendium.APP_SOURCE
        elif entry.get("document") in packaccess.of_campaign(db, i.campaign_id):
            label = entry.get("pack")
    return {"source_label": label, "source_is_reference": reference}


def item_row(db: Session, i: Item, for_player: bool = False) -> dict[str, Any]:
    """An item with its source and its location in words. Players never get an unrevealed location's id or name."""
    from app.services import loot

    d = {**columns(i), **item_metadata(db, i), "place": loot.place(db, i, for_player)}
    if for_player and d["place"] is None:
        d["found_location_id"] = None
    return d


def container_tree(db: Session, root: Container, include_hidden: bool) -> dict[str, Any]:
    d = columns(root)
    d["items"] = [
        item_row(db, i, for_player=not include_hidden)
        for i in db.scalars(select(Item).where(Item.container_id == root.id).order_by(Item.name))
    ]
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


def loot_public(i: Item) -> dict[str, Any]:
    """Loot a player can claim: what they'd see on picking it up."""
    return {**item_public(i), "value_cp": i.value_cp, "magic_properties": i.magic_properties, "source": i.source}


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


def initiative_modifier(c: Creature) -> int:
    """The creature's Initiative modifier: the printed one for an NPC made from a stat block (SRD 5.2.1 creatures,
    `initiative_bonus` in the snapshot, or a content pack's), else its Dexterity check modifier (rules.derive)."""
    if isinstance(c, NPC) and c.statblock_key:
        sb = catalog.creatures().get(c.statblock_key)
        if sb and sb.get("initiative_bonus") is not None:
            return int(sb["initiative_bonus"])
    return derived_for(c).initiative_bonus


def side_of(p: Participant) -> str:
    if p.side in ("friendly", "enemy"):
        return p.side
    c = p.creature
    return "friendly" if c.kind == "player" or (isinstance(c, NPC) and c.disposition == "friendly") else "enemy"


def _entries(e: Encounter) -> list[combat.InitiativeEntry]:
    return [
        combat.InitiativeEntry(p.id, p.initiative, p.tiebreak or 0, p.creature.kind == "player") for p in e.participants
    ]


def ordered_participants(e: Encounter):
    by_id = {p.id: p for p in e.participants}
    return [by_id[i] for i in combat.turn_order(_entries(e), e.manual_order)]


def out_of_place_ids(e: Encounter, order: list[Participant]) -> set[int]:
    return combat.out_of_place([p.id for p in order], {p.id: p.initiative for p in order}, e.moved or [])


def encounter_dm(db: Session, e: Encounter) -> dict[str, Any]:
    from app.services import economy

    d = columns(e)
    order = ordered_participants(e)
    starred = out_of_place_ids(e, order)
    parts = []
    for i, part in enumerate(order):
        c = part.creature
        parts.append(
            {
                **columns(part),
                "creature": creature_dm(db, c, full=False),
                "kind": c.kind,
                "side": side_of(part),
                "initiative_modifier": initiative_modifier(c),
                "out_of_place": part.id in starred,
                "is_current": e.status == "active" and i == e.turn_index,
                "economy": economy.state(part),
            }
        )
    d["participants"] = parts
    from app.services import encounters

    d["plan"] = [encounters.plan_row(x) for x in e.plan or []]
    d["noncombatants"] = encounters.noncombatant_rows(db, e)
    d["difficulty"] = encounters.of_encounter(e)
    d["updated_at"] = d.get("updated_at") or d.get("created_at")
    d["location_name"] = e.location.name if getattr(e, "location", None) else None
    box = db.get(Container, e.loot_container_id) if e.loot_container_id else None
    d["loot"] = container_tree(db, box, include_hidden=True) if box else None
    from app.models import LootDrop

    d["loot_drops"] = [
        {"id": x.id, "name": x.name}
        for x in db.scalars(select(LootDrop).where(LootDrop.encounter_id == e.id).order_by(LootDrop.id))
    ]
    d["hand_ordered"] = bool(e.manual_order)
    d["current_participant_id"] = order[e.turn_index].id if e.status == "active" and order else None
    return d


def _event_text(ev: EncounterEvent, numbers: bool, hp: bool) -> str | None:
    who = ev.creature_name or "Someone"
    hp_note = f" ({ev.hp_after} HP)" if hp and ev.hp_after else ""
    extra = f"; {ev.detail}" if numbers and ev.detail and ev.kind == "damage" else ""
    match ev.kind:
        case "start":
            return "Encounter started"
        case "round":
            return f"Round {ev.round} begins"
        case "end":
            return f"Encounter ended in round {ev.round}"
        case "damage":
            return (f"{who} takes {ev.amount} damage" if numbers else f"{who} is hurt") + hp_note + extra
        case "down":
            return f"{who} drops to 0 hit points"
        case "heal":
            return (f"{who} regains {ev.amount} hit points" if numbers else f"{who} is healed") + hp_note
        case "temp_hp":
            return f"{who} gains {ev.amount} temporary hit points" if numbers else None
        case "condition_on":
            return f"{who} is now {ev.detail}"
        case "condition_off":
            return f"{who} is no longer {ev.detail}"
        case "concentration":
            return f"{who} concentrates on {ev.detail}" if ev.detail else f"{who} stops concentrating"
        case "joined":
            return f"{who} joins the encounter"
        case "left":
            return f"{who} leaves the encounter"
        case "turn_end":
            return f"{who} ends their turn"
        case "move":
            # Players see the moves of player characters only; an NPC's action names are the DM's to describe.
            return f"{who}: {ev.detail}" if numbers else None
        case "haste_on":
            return f"{who} is Hasted"
        case "haste_off":
            return f"{who} is no longer Hasted"
    return None


def event_dm(ev: EncounterEvent) -> dict[str, Any]:
    return {
        "id": ev.id,
        "created_at": ev.created_at.isoformat(),
        "round": ev.round,
        "kind": ev.kind,
        "creature_id": ev.creature_id,
        "text": _event_text(ev, numbers=True, hp=True),
    }


def encounter_events_player(db: Session, e: Encounter, player_id: int) -> dict[str, Any]:
    """An encounter's log as a player may see it: only creatures shown to players, no NPC hit points or damage
    numbers, hit points only for their own character. The end summary lists names only."""
    visible = {p.creature_id for p in e.participants if p.visible_to_players} | {player_id}
    if e.summary:
        visible |= {x["creature_id"] for x in e.summary if x.get("visible_to_players")}
    events = []
    for ev in e.events:
        if ev.creature_name and ev.creature_id not in visible:
            continue
        c = db.get(Creature, ev.creature_id) if ev.creature_id else None
        is_pc = c is not None and c.kind == "player"
        text = _event_text(ev, numbers=is_pc, hp=ev.creature_id == player_id)
        if text:
            events.append({"id": ev.id, "created_at": ev.created_at.isoformat(), "round": ev.round, "text": text})
    names = [x["name"] for x in (e.summary or []) if x.get("visible_to_players") or x["creature_id"] == player_id]
    return {"events": events, "summary": [{"name": n} for n in names]}


def encounter_history_player(e: Encounter) -> dict[str, Any]:
    return {
        "id": e.id,
        "name": e.name,
        "status": e.status,
        "round": e.round,
        "started_at": e.started_at.isoformat() if e.started_at else None,
        "ended_at": e.ended_at.isoformat() if e.ended_at else None,
    }


def encounter_player(db: Session, e: Encounter, player_id: int) -> dict[str, Any]:
    """What a player may see: visible participants' names and initiative order, their own stats, whose turn it is
    (only if that creature is visible). No NPC hit points, AC, statblocks or hidden creatures."""
    from app.services import economy

    order = ordered_participants(e)
    current = order[e.turn_index] if e.status == "active" and order else None
    visible = [p for p in order if p.visible_to_players or p.creature_id == player_id]
    starred = out_of_place_ids(e, order)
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
                "side": side_of(p),
                "out_of_place": p.id in starred,
                "is_me": p.creature_id == player_id,
                "is_current": current is not None and p.id == current.id,
                # Only your own action, Bonus Action and Reaction: whether an NPC has used its Reaction is the DM's.
                **({"economy": economy.state(p)} if p.creature_id == player_id else {}),
            }
            for p in visible
        ],
        "current_hidden": current is not None and current not in visible,
    }


def map_image_list(m: Map, base_url: str) -> list[dict[str, Any]]:
    """The map's images (base first), each with a URL that changes whenever its file does."""
    from app.services.mappack import map_images

    out = []
    for key, spec in sorted(map_images(m).items(), key=lambda kv: (kv[0] != "base", kv[0])):
        version = spec["file"].rsplit("_", 1)[-1].split(".", 1)[0]
        out.append(
            {
                "key": key,
                "role": spec.get("role") or "",
                "width": spec.get("width"),
                "height": spec.get("height"),
                "url": f"{base_url}?key={key}&v={version}",
            }
        )
    return out


def pin_visible_to_players(db: Session, p: Pin) -> bool:
    if p.revealed is False:
        return False
    loc = db.get(Location, p.location_id) if p.location_id else None
    return loc is None or bool(loc.revealed)


def map_out(db: Session, m: Map, for_player: bool = False, base_url: str | None = None) -> dict[str, Any]:
    d = columns(m)
    d.pop("images", None)
    d["revealed"] = m.revealed is not False
    d["is_default"] = bool(m.is_default)
    d["images"] = map_image_list(m, base_url or f"/api/maps/{m.id}/image")
    d["image_url"] = d["images"][0]["url"] if d["images"] and d["images"][0]["key"] == "base" else None
    pins = []
    for p in m.pins:
        if for_player and not pin_visible_to_players(db, p):
            continue
        loc = db.get(Location, p.location_id) if p.location_id else None
        pins.append(pin_out(p) | {"location_name": loc.name if loc else None})
    d["pins"] = pins
    return d


def location_dm(db: Session, loc: Location) -> dict[str, Any]:
    from app.services import loot

    d = columns(loc)
    d["npcs"] = [
        {"id": n.id, "name": n.name, "disposition": n.disposition, "role": n.role}
        for n in db.scalars(select(NPC).where(NPC.location_id == loc.id).order_by(NPC.name))
    ]
    d["players"] = [
        {"id": p.id, "name": p.name} for p in db.scalars(select(Player).where(Player.location_id == loc.id))
    ]
    d["items_of_interest"] = [
        item_row(db, i)
        for i in db.scalars(select(Item).where(Item.location_id == loc.id, Item.container_id.is_(None)))
    ]
    pile = loot.coin_pile(db, loc.id)
    d["loot_coins"] = loot.coins_at(db, loc.id)
    d["loot_coins_container_id"] = pile.id if pile else None
    d["loot_claimed"] = loot.claims(db, loc.id)
    d["containers"] = [
        container_tree(db, c, include_hidden=True)
        for c in db.scalars(
            select(Container).where(
                Container.owner_location_id == loc.id, Container.parent_id.is_(None), Container.type != loot.COIN_PILE
            )
        )
    ]
    d["children"] = [
        {"id": c.id, "name": c.name} for c in db.scalars(select(Location).where(Location.parent_id == loc.id))
    ]
    sub = db.scalar(select(Map).where(Map.location_id == loc.id))
    d["sub_map_id"] = sub.id if sub else None
    return d


def currency_out(c: Currency) -> dict[str, Any]:
    return {**columns(c), "active": c.active is not False}


def coin_balance_out(b: CoinBalance) -> dict[str, Any]:
    return columns(b)


def pin_out(p: Pin) -> dict[str, Any]:
    d = columns(p)
    d["type"] = p.type or "landmark"
    d["revealed"] = p.revealed is not False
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
    from app.services import loot

    loc = db.get(Location, campaign.current_location_id) if campaign.current_location_id else None
    for_player = player_id is not None
    if loc is None or (for_player and not loc.revealed):
        return {"location": None, "npcs": [], "places": [], "loot": {"available": [], "coins": {}, "claimed": []}}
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
    # A player sees what they can claim and what they got here themselves, not what others were given.
    lying = loot.available(db, loc.id)
    found = {
        "available": [loot_public(i) if for_player else item_row(db, i) for i in lying],
        "coins": loot.coins_at(db, loc.id),
        "claimed": loot.claims(db, loc.id, player_id),
    }
    return {"location": place, "npcs": npcs, "places": places, "loot": found}


def campaign_summary(db: Session, campaign: Campaign, *, dm: bool) -> dict:
    """Read-only overview. Never include private notes, individual wallets or unrevealed bastions."""
    from app.services import addons, bastions

    cid = campaign.id
    players = list(db.scalars(select(Player).where(Player.campaign_id == cid).order_by(Player.name)))
    names = {p.id: p.name for p in players}
    addon = addons.get_addon(db, cid, "bastion")
    enabled = bool(addon and addon.enabled and (dm or addon.visible_to_players))
    strongholds = []
    if enabled:
        for b in bastions.bastions(db, cid):
            if not dm and not b.visible_to_players:
                continue
            owners = [names[i] for i in bastions.owner_ids(b) if i in names]
            strongholds.append({"name": b.name, "location": b.location, "owners": owners, "defenders": b.defenders})
    fund = db.scalar(select(Container).where(Container.campaign_id == cid, Container.type == "party_fund"))
    return {
        "name": campaign.name,
        "description": campaign.description,
        "characters": [party_member_public(p) for p in players],
        "currencies": [currency_out(c) for c in campaign.currencies if c.active],
        "fund": money.balances(db, cid, f"container:{fund.id}") if dm and fund else None,
        "bastions": strongholds if enabled else None,
    }
