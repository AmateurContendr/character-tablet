"""The combat page's right-hand panel for one participant: their numbers (ability modifiers, saves, ability checks,
Speed) and what they can do with their action, Bonus Action and Reaction.

Every option comes from the SRD snapshot or the creature's own sheet or stat block:
- the main actions: SRD 5.2.1 › Playing the Game › Actions table (catalog.action_rules().actions);
- weapon attacks: the character's Attacks list (the weapons they fight with) and Unarmed Strike (Rules Glossary);
- the Light property's extra attack as a Bonus Action (Weapon properties › Light);
- spells by casting time (spells `casting_time`: action, bonus-action, reaction);
- class features whose text says they take a Bonus Action, a Reaction or a Magic action;
- an NPC's stat-block actions by type (ACTION, BONUS_ACTION, REACTION);
- the Opportunity Attack (Combat › Melee Attacks) as a Reaction;
- drinking a potion as a Bonus Action (Magic Items › Potions › Using a Potion).

Multiattack (the owner's design): a creature with a Multiattack action (stat block) or the Extra Attack feature
(character) has its weapon attacks tagged "Multiattack"; each one spends half an action (domain.combat.spend_action).
"""

from __future__ import annotations

import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain import rules
from app.models import NPC, Container, Creature, Encounter, Item, Participant, Player
from app.services import compendium, economy, views
from app.srd import catalog

COSTS = ("action", "bonus", "reaction")
_SPELL_COST = {"action": "action", "bonus-action": "bonus", "reaction": "reaction"}
_STATBLOCK_COST = {"ACTION": "action", "BONUS_ACTION": "bonus", "REACTION": "reaction"}
# Class feature text that names what the feature costs (SRD 5.2.1 class features, e.g. Cunning Action "as a Bonus
# Action", Uncanny Dodge "take a Reaction", Channel Divinity "as a Magic action").
_FEATURE_COST = (
    ("bonus", re.compile(r"\bBonus Action\b")),
    ("reaction", re.compile(r"\bReaction\b")),
    ("action", re.compile(r"\b[Aa]s a Magic action\b|\b[Tt]ake a Magic action\b")),
)
_MULTIATTACK_FEATURES = ("extra attack", "multiattack")


def _signed(n: int) -> str:
    return f"+{n}" if n >= 0 else str(n)


def _move(
    mid: str, name: str, cost: str, group: str, detail: str = "", desc: str = "", multiattack: bool = False
) -> dict[str, Any]:
    return {
        "id": mid,
        "name": name,
        "cost": cost,
        "group": group,
        "detail": detail,
        "desc": desc,
        "multiattack": multiattack,
    }


def _features(c: Creature) -> list[dict[str, Any]]:
    out = list(views.class_features(c)) if isinstance(c, Player) else []
    return out + [f for f in (getattr(c, "features", None) or []) if isinstance(f, dict) and f.get("name")]


def multiattack_text(c: Creature) -> str | None:
    """The stat block's Multiattack text (NPC), or the Extra Attack feature text (character)."""
    if isinstance(c, NPC):
        for a in c.actions or []:
            if (a.get("name") or "").strip().lower() == "multiattack":
                return a.get("desc") or "Multiattack"
        return None
    for f in _features(c):
        if f["name"].strip().lower() in _MULTIATTACK_FEATURES:
            return f.get("desc") or f["name"]
    return None


def _attacks(c: Creature, d: rules.DerivedStats, multi: bool) -> list[dict[str, Any]]:
    out = []
    for i, a in enumerate(c.attacks or []):
        hit, dmg = rules.attack_numbers(
            d.modifiers[a.get("ability", "strength")], d.proficiency_bonus, a.get("proficient", True),
            a.get("magic_bonus", 0),
        )  # fmt: skip
        dice = a.get("damage_dice") or ""
        damage = f"{dice}{_signed(dmg) if dmg else ''} {a.get('damage_type', '')}".strip() if dice else ""
        detail = ", ".join(x for x in (f"{_signed(hit)} to hit", damage, a.get("notes", "")) if x)
        out.append(_move(f"attack:{i}", a.get("name") or "Attack", "action", "Attacks", detail, multiattack=multi))
    return out


def _unarmed(d: rules.DerivedStats, multi: bool) -> list[dict[str, Any]]:
    r = catalog.action_rules()
    n = rules.unarmed_strike(d.modifiers["strength"], d.proficiency_bonus)
    details = {
        "Damage": f"{_signed(n['to_hit'])} to hit, {n['damage']} Bludgeoning",
        "Grapple": f"Strength or Dexterity save DC {n['dc']}",
        "Shove": f"Strength or Dexterity save DC {n['dc']}",
    }
    return [
        _move(f"unarmed:{name.lower()}", f"Unarmed Strike: {name}", "action", "Attacks", details.get(name, ""), text,
              multiattack=multi)
        for name, text in r.unarmed_options
    ]  # fmt: skip


def _light_attacks(c: Creature) -> list[dict[str, Any]]:
    from app.services.tabletop import _weapon_by_name

    r = catalog.action_rules()
    out = []
    for i, a in enumerate(c.attacks or []):
        w = _weapon_by_name(a.get("name", ""))
        if w and "Light" in {p["property"]["name"] for p in w.get("properties", [])}:
            out.append(
                _move(f"light:{i}", f"{a['name']} (Light, extra attack)", "bonus", "Attacks", "", r.light_property)
            )
    return out


def _spells(c: Creature) -> list[dict[str, Any]]:
    data = catalog.spells()
    out = []
    for i, sp in enumerate(getattr(c, "spells", None) or []):
        s = data.get(sp.get("srd_key") or "")
        cost = _SPELL_COST.get(s.get("casting_time", "")) if s else None
        if not cost or sp.get("prepared") is False and (s.get("level") or 0) > 0:
            continue
        level = "Cantrip" if not s.get("level") else f"Level {s['level']}"
        bits = [level, s.get("range_text") or "", "Concentration" if s.get("concentration") else ""]
        if cost == "reaction" and s.get("reaction_condition"):
            bits.append(s["reaction_condition"])
        out.append(_move(f"spell:{i}", sp.get("name") or s["name"], cost, "Spells", ", ".join(b for b in bits if b)))
    return out


def _feature_moves(c: Creature) -> list[dict[str, Any]]:
    out = []
    for i, f in enumerate(_features(c)):
        if f["name"].strip().lower() in _MULTIATTACK_FEATURES:
            continue
        desc = f.get("desc") or ""
        for cost, pattern in _FEATURE_COST:
            if pattern.search(desc):
                out.append(_move(f"feature:{i}:{cost}", f["name"], cost, "Features", "", desc))
    return out


def _statblock_moves(c: NPC) -> list[dict[str, Any]]:
    multi = (multiattack_text(c) or "").lower()
    out = []
    for i, a in enumerate(c.actions or []):
        name = a.get("name") or "Action"
        cost = _STATBLOCK_COST.get(a.get("action_type") or "ACTION")
        if cost is None or name.strip().lower() == "multiattack":
            continue
        # An action named in the Multiattack text ("makes two Tentacle attacks") is one of its attacks.
        tagged = bool(multi) and cost == "action" and re.search(rf"\b{re.escape(name.lower())}\b", multi) is not None
        out.append(_move(f"statblock:{i}", name, cost, "Stat block", "", a.get("desc") or "", multiattack=tagged))
    return out


def _standard(cost_filter: str) -> list[dict[str, Any]]:
    r = catalog.action_rules()
    if cost_filter == "action":
        # Attack is covered by the attacks listed above.
        return [_move(f"std:{a.lower()}", a, "action", "Actions", "", text) for a, text in r.actions if a != "Attack"]
    if cost_filter == "reaction":
        return [_move("std:opportunity-attack", "Opportunity Attack", "reaction", "Actions", "", r.opportunity_attack)]
    return []


def move_list(c: Creature) -> list[dict[str, Any]]:
    d = views.derived_for(c)
    multi = multiattack_text(c) is not None
    out: list[dict[str, Any]] = []
    out += _attacks(c, d, multi)
    if isinstance(c, NPC) and (c.actions or []):
        out += _statblock_moves(c)
    else:
        out += _unarmed(d, multi)
    out += _light_attacks(c)
    out += _spells(c)
    out += _feature_moves(c)
    for cost in COSTS:
        out += _standard(cost)
    return out


def find_move(c: Creature, move_id: str) -> dict[str, Any] | None:
    return next((m for m in move_list(c) if m["id"] == move_id), None)


# ---- Potions -------------------------------------------------------------------------------------------------


def _carried_containers(db: Session, c: Creature) -> list[Container]:
    roots = list(db.scalars(select(Container).where(Container.owner_creature_id == c.id)))
    out, todo = [], roots
    while todo:
        box = todo.pop()
        out.append(box)
        todo += list(db.scalars(select(Container).where(Container.parent_id == box.id)))
    return out


def is_potion(i: Item) -> bool:
    # SRD 5.2.1 › Magic Items › Potions: the SRD items in the Potion category (compendium.potions), or an item the
    # user made with the type "potion" or "Potion" in its name.
    return (i.srd_key or "") in compendium.potions() or i.type.lower() == "potion" or "potion" in i.name.lower()


def potions(db: Session, c: Creature) -> list[Item]:
    ids = [b.id for b in _carried_containers(db, c)]
    if not ids:
        return []
    items = db.scalars(select(Item).where(Item.container_id.in_(ids)).order_by(Item.name, Item.id))
    return [i for i in items if is_potion(i) and i.quantity > 0]


# ---- The panel -----------------------------------------------------------------------------------------------


def stats(c: Creature) -> dict[str, Any]:
    d = views.derived_for(c)
    saves_prof = set(views.player_save_profs(c) if isinstance(c, Player) else c.save_proficiencies or [])
    abilities = [
        {"key": a, "abbr": catalog.ABILITY_ABBR[a].upper(), "score": getattr(c, a), "modifier": d.modifiers[a]}
        for a in catalog.ABILITIES
    ]
    skills = [
        {"key": s.key, "name": s.name, "ability": catalog.ABILITY_ABBR[s.ability].upper(), "bonus": d.skills[s.key]}
        for s in catalog.rules().skills
    ]
    return {
        "abilities": abilities,
        "saves": [{"key": a, "bonus": d.saves[a], "proficient": a in saves_prof} for a in catalog.ABILITIES],
        "skills": skills,
        "speed": c.speed,
        "armor_class": c.armor_class,
        "initiative_bonus": views.initiative_modifier(c),
        "proficiency_bonus": d.proficiency_bonus,
        "spell_save_dc": d.spell_save_dc,
        "spell_attack_bonus": d.spell_attack_bonus,
    }


def card(db: Session, e: Encounter, p: Participant) -> dict[str, Any]:
    c = p.creature
    r = catalog.action_rules()
    return {
        "participant_id": p.id,
        "creature_id": c.id,
        "name": c.name,
        "kind": c.kind,
        "side": views.side_of(p),
        "is_current": economy.is_turn_of(e, p),
        "running": e.status == "active",
        "hp": {"current": c.current_hp, "max": c.max_hp, "temp": c.temp_hp},
        "conditions": list(c.conditions or []),
        "stats": stats(c),
        "economy": economy.state(p),
        "moves": move_list(c),
        "multiattack": multiattack_text(c),
        "potions": [
            {"id": i.id, "name": i.name, "quantity": i.quantity, "description": i.description} for i in potions(db, c)
        ],
        "rules": {"using_a_potion": r.using_a_potion, "haste_limit": r.haste_limit, "haste_turns": r.haste_turns},
    }


# ---- Taking a move -------------------------------------------------------------------------------------------


class MoveError(ValueError):
    pass


def _check(e: Encounter, p: Participant, cost: str, by_player: bool) -> None:
    if e.status != "active":
        raise MoveError("The encounter is not running")
    # A player spends their action and Bonus Action on their own turn; a Reaction can come on anyone's turn
    # (SRD 5.2.1 › Playing the Game › Reactions: "which can occur on your turn or on someone else's"). The DM can
    # always record a move.
    if by_player and cost != "reaction" and not economy.is_turn_of(e, p):
        raise MoveError("It is not your turn")


def take(db: Session, e: Encounter, p: Participant, move_id: str, by_player: bool) -> None:
    from app.domain.combat import EconomyError

    m = find_move(p.creature, move_id)
    if m is None:
        raise MoveError("That move isn't on this creature's list")
    _check(e, p, m["cost"], by_player)
    try:
        economy.use(p, m["cost"], m["multiattack"])
    except EconomyError as err:
        raise MoveError(str(err)) from err
    economy.log_move(db, e, p, m["name"])


def drink(db: Session, e: Encounter, p: Participant, item_id: int, by_player: bool) -> None:
    from app.domain.combat import EconomyError
    from app.services import money

    item = next((i for i in potions(db, p.creature) if i.id == item_id), None)
    if item is None:
        raise MoveError("That potion isn't in this creature's inventory")
    # SRD 5.2.1 › Magic Items › Potions › Using a Potion: drinking a potion requires a Bonus Action.
    _check(e, p, "bonus", by_player)
    try:
        economy.use(p, "bonus")
    except EconomyError as err:
        raise MoveError(str(err)) from err
    name = item.name
    money.use_up_item(db, e.campaign_id, item, 1, reason=f"{p.creature.name} drank it in {e.name}")
    economy.log_move(db, e, p, f"drinks {name}")
