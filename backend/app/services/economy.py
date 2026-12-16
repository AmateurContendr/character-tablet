"""Actions, Bonus Actions and Reactions in a running encounter (the combat page's action tracker).

Each participant has, per turn, one action (two while Hasted), one Bonus Action and one Reaction. They all reset when
that creature's turn starts. An attack tagged Multiattack spends half an action (domain.combat.spend_action).
"""

from __future__ import annotations

from typing import Any, Literal

from app.domain import combat
from app.models import Encounter, Participant
from app.services import encounter_log, views
from app.srd import catalog

Kind = Literal["action", "bonus", "reaction"]


def action_slots(p: Participant) -> int:
    # SRD 5.2.1 › Combat › Your Turn: "take one action"; Haste: "an additional action on each of its turns"
    # (catalog.action_rules().haste_extra_actions).
    return 1 + (catalog.action_rules().haste_extra_actions if p.hasted else 0)


def actions(p: Participant) -> list[int]:
    if p.actions_left is None:
        return combat.fresh_actions(action_slots(p))
    return combat.resize_actions(list(p.actions_left), action_slots(p))


def state(p: Participant) -> dict[str, Any]:
    return {
        "actions": actions(p),
        "bonus": not p.bonus_used,
        "reaction": not p.reaction_used,
        "hasted": bool(p.hasted),
        "haste_turns": p.haste_turns if p.hasted else None,
    }


def reset(p: Participant) -> None:
    p.actions_left, p.bonus_used, p.reaction_used = None, None, None


def end_turn(p: Participant) -> None:
    """The creature's turn is over: Haste counts down (it counts the creature's own turns)."""
    if p.hasted and p.haste_turns is not None:
        p.haste_turns -= 1
        if p.haste_turns <= 0:
            set_haste(p, False)


def current(e: Encounter) -> Participant | None:
    order = views.ordered_participants(e)
    return order[e.turn_index] if e.status == "active" and order and e.turn_index < len(order) else None


def start_encounter(e: Encounter) -> None:
    for p in e.participants:
        reset(p)


def advance(e: Encounter, step: int) -> None:
    """Move the turn on (step 1) or back (step -1). Moving on ends the current creature's turn and starts the next
    one's, which resets its action, Bonus Action and Reaction. Moving back changes nothing else, so an undo doesn't
    wipe what the previous creature spent."""
    before = current(e)
    e.turn_index, e.round = combat.advance(e.turn_index, e.round, len(e.participants), step)
    if step > 0:
        if before is not None:
            end_turn(before)
        after = current(e)
        if after is not None:
            reset(after)


def is_turn_of(e: Encounter, p: Participant) -> bool:
    c = current(e)
    return c is not None and c.id == p.id


def use(p: Participant, kind: Kind, multiattack: bool = False) -> None:
    """Spend a resource. Raises combat.EconomyError if it is already used."""
    if kind == "action":
        p.actions_left = combat.spend_action(actions(p), multiattack)
    elif kind == "bonus":
        if p.bonus_used:
            raise combat.EconomyError("The Bonus Action is already used")
        p.bonus_used = True
    else:
        if p.reaction_used:
            raise combat.EconomyError("The Reaction is already used")
        p.reaction_used = True


def set_available(p: Participant, kind: Kind, available: bool, slot: int = 0) -> None:
    """The DM restores or removes a resource (one action slot, the Bonus Action or the Reaction)."""
    if kind == "action":
        a = actions(p)
        if not 0 <= slot < len(a):
            raise combat.EconomyError("No such action")
        a[slot] = combat.FULL if available else combat.SPENT
        p.actions_left = a
    elif kind == "bonus":
        p.bonus_used = not available
    else:
        p.reaction_used = not available


def set_haste(p: Participant, on: bool, turns: int | None = None) -> None:
    """Haste on (for `turns` of the creature's turns, counting the current one; None = until removed) or off."""
    a = actions(p)
    p.hasted = True if on else None
    p.haste_turns = turns if on else None
    p.actions_left = combat.resize_actions(a, action_slots(p))


def log_move(db, e: Encounter, p: Participant, text: str) -> None:
    encounter_log.log(db, e, "move", p.creature, detail=text)
