"""Pure combat rules: damage, healing, temporary HP, concentration, initiative order.

Each rule cites the SRD 5.2.1 entry it implements (Open5e srd-2024 keys).
"""

from __future__ import annotations

import random
import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from functools import cache

from app.domain import rules
from app.srd import catalog


@dataclass
class HpState:
    max_hp: int
    current_hp: int
    temp_hp: int = 0
    conditions: list[str] = field(default_factory=list)
    concentrating_on: str | None = None
    is_player: bool = True


@dataclass
class DamageResult:
    temp_absorbed: int
    hp_lost: int
    dropped_to_zero: bool
    instant_death: bool
    concentration_dc: int | None
    concentration_lost: bool


def condition_names() -> list[str]:
    return catalog.condition_names()


@cache
def incapacitating_conditions() -> frozenset[str]:
    """Conditions that make a creature incapacitated: Incapacitated itself, plus every SRD 5.2.1 condition whose
    text says "You have the Incapacitated condition" or "the Incapacitated and ... conditions" (SRD 5.2.1 › Rules
    Glossary › conditions, Open5e conditions srd-2024_*)."""
    out = {"Incapacitated"}
    for c in catalog.raw("conditions"):
        if re.search(r"You have the Incapacitated (?:condition|and \w+ conditions)", c["desc"]):
            out.add(c["name"])
    return frozenset(out)


def apply_damage(s: HpState, amount: int) -> DamageResult:
    if amount < 0:
        raise ValueError("Damage must not be negative")
    # SRD 5.2.1 › Temporary Hit Points (rules srd-2024_damage-and-healing_temporary-hit-points): "those points are
    # lost first, and any leftover damage carries over to your Hit Points".
    absorbed = min(s.temp_hp, amount)
    s.temp_hp -= absorbed
    rest = amount - absorbed
    was = s.current_hp
    # SRD 5.2.1 › Dropping to 0 Hit Points (rules srd-2024_damage-and-healing_dropping-to-zero-hit-points):
    # damage takes a creature down to 0 Hit Points and "damage remains" beyond that.
    s.current_hp = max(0, s.current_hp - rest)
    lost = was - s.current_hp
    overflow = rest - lost
    dropped = was > 0 and s.current_hp == 0
    # Same entry › Instant Death › Massive Damage: "When damage reduces a character to 0 Hit Points and damage
    # remains, the character dies if the remainder equals or exceeds their Hit Point maximum." (Monster Death, "A
    # monster dies the instant it drops to 0 Hit Points", is left to the GM: NPCs show 0 HP and the GM decides.)
    instant_death = dropped and s.is_player and overflow >= s.max_hp
    if dropped and s.is_player and not instant_death and "Unconscious" not in s.conditions:
        # Same entry › Falling Unconscious: "If you reach 0 Hit Points and don't die instantly, you have the
        # Unconscious condition ... until you regain any Hit Points".
        s.conditions.append("Unconscious")
    conc_dc = None
    conc_lost = False
    if s.concentrating_on and amount > 0:
        conc_dc = rules.concentration_dc(amount)
        if instant_death or any(c in incapacitating_conditions() for c in s.conditions):
            # SRD 5.2.1 › Incapacitated (condition srd-2024_incapacitated): "No Concentration. Your Concentration
            # is broken." A dead creature stops concentrating as well.
            s.concentrating_on = None
            conc_lost = True
            conc_dc = None
    return DamageResult(absorbed, lost, dropped, instant_death, conc_dc, conc_lost)


def apply_healing(s: HpState, amount: int) -> int:
    if amount < 0:
        raise ValueError("Healing must not be negative")
    # SRD 5.2.1 › Healing (rules srd-2024_damage-and-healing_healing): "Your Hit Points can't exceed your Hit Point
    # maximum, so any Hit Points regained in excess of the maximum are lost." Temporary Hit Points: "healing can't
    # restore them".
    was = s.current_hp
    s.current_hp = min(s.max_hp, s.current_hp + amount)
    if was == 0 and s.current_hp > 0 and "Unconscious" in s.conditions:
        # Dropping to 0 › Falling Unconscious: Unconscious "until you regain any Hit Points".
        s.conditions.remove("Unconscious")
    return s.current_hp - was


def grant_temp_hp(s: HpState, amount: int, keep_higher: bool = True) -> int:
    # SRD 5.2.1 › Temporary Hit Points › They Don't Stack: they "can't be added together"; "you decide whether to
    # keep the ones you have or to gain the new ones". keep_higher picks the larger; otherwise the new one replaces.
    if amount < 0:
        raise ValueError("Temporary hit points must not be negative")
    s.temp_hp = max(s.temp_hp, amount) if keep_higher else amount
    return s.temp_hp


def set_conditions(s: HpState, add: Iterable[str] = (), remove: Iterable[str] = ()) -> list[str]:
    valid = set(condition_names())
    for c in add:
        if c not in valid:
            raise ValueError(f"Unknown condition {c!r}; SRD conditions are {sorted(valid)}")
        if c not in s.conditions:
            s.conditions.append(c)
    for c in remove:
        if c in s.conditions:
            s.conditions.remove(c)
    if s.concentrating_on and any(c in incapacitating_conditions() for c in s.conditions):
        s.concentrating_on = None
    return s.conditions


@dataclass(frozen=True)
class InitiativeEntry:
    participant_id: int
    initiative: int | None
    tiebreak: int = 0
    is_player: bool = False


def passive_initiative(initiative_modifier: int) -> int:
    """Initiative without a roll (the tracker's "Automatic" setting).

    SRD 5.2.1 › Combat › Initiative (rules srd-2024_combat_the-order-of-combat): Initiative is "a Dexterity check".
    The snapshot has no fixed Initiative score, so the app uses the SRD's passive-check formula, SRD 5.2.1 ›
    Character Creation › Step 5 (rules srd-2024_create-your-character_character-creation-details): "Passive
    Perception = 10 + Wisdom (Perception) check modifier", applied to the Initiative check (DECISIONS.md).
    """
    return rules.passive_score(initiative_modifier)


def initiative_order(entries: Iterable[InitiativeEntry]) -> list[int]:
    """Participant ids, highest initiative first.

    SRD 5.2.1 › Combat › Initiative (rules srd-2024_combat_the-order-of-combat): "The GM ranks the combatants, from
    highest to lowest Initiative." Ties: "the GM decides the order among tied monsters, and the players decide the
    order among tied characters. The GM decides the order if the tie is between a monster and a player character."
    This app's default for those decisions: player characters before NPCs, then `tiebreak` (higher first; the
    tracker sets a random one for NPCs so tied NPCs are shuffled), then the order they were added. The DM changes
    any of it by moving combatants by hand (`turn_order`). Participants without initiative yet go last.
    """
    items = list(entries)
    rolled = sorted(
        (e for e in items if e.initiative is not None),
        key=lambda e: (-e.initiative, not e.is_player, -e.tiebreak, e.participant_id),
    )
    unrolled = [e for e in items if e.initiative is None]
    return [e.participant_id for e in rolled + unrolled]


def turn_order(entries: Iterable[InitiativeEntry], manual: Sequence[int] | None) -> list[int]:
    """The order turns are taken in: the DM's hand-arranged order if there is one, else initiative order.

    Participants missing from the hand-arranged order (added later, or whose initiative was changed) are slotted in
    where initiative order puts them: straight after the nearest participant that precedes them in that order.
    """
    items = list(entries)
    natural = initiative_order(items)
    if not manual:
        return natural
    ids = set(natural)
    out = [i for i in dict.fromkeys(manual) if i in ids]
    placed = set(out)
    for n, pid in enumerate(natural):
        if pid in placed:
            continue
        before = [q for q in natural[:n] if q in placed]
        out.insert(out.index(before[-1]) + 1 if before else 0, pid)
        placed.add(pid)
    return out


def out_of_place(order: Sequence[int], initiative: dict[int, int | None], moved: Iterable[int]) -> set[int]:
    """Participants the DM moved by hand to a place their Initiative would not give them: someone with a lower
    Initiative ahead of them, or a higher one behind. Equal Initiative is never out of place (ties are the DM's
    call, see `initiative_order`)."""
    out = set()
    for pid in set(moved):
        if pid not in order or initiative.get(pid) is None:
            continue
        i, mine = order.index(pid), initiative[pid]
        ahead = [initiative.get(q) for q in order[:i]]
        behind = [initiative.get(q) for q in order[i + 1 :]]
        if any(v is not None and v < mine for v in ahead) or any(v is not None and v > mine for v in behind):
            out.add(pid)
    return out


def shuffle_tiebreaks(ids: Sequence[int], rng: random.Random) -> dict[int, int]:
    """A random tiebreak per participant, so NPCs with equal Initiative are shuffled (the DM's tie decision,
    `initiative_order`). Not a die roll: it only orders creatures that already tie."""
    picks = list(range(len(ids)))
    rng.shuffle(picks)
    return dict(zip(ids, picks, strict=True))


def advance(turn_index: int, round_no: int, count: int, step: int = 1) -> tuple[int, int]:
    """Move the turn pointer forward (step=1) or back (step=-1), wrapping into the next/previous round."""
    if count <= 0:
        return 0, round_no
    t = turn_index + step
    if t >= count:
        return 0, round_no + 1
    if t < 0:
        return (count - 1, max(1, round_no - 1)) if round_no > 1 else (0, 1)
    return t, round_no


# ---- Action economy ------------------------------------------------------------------------------------------
# Each action is counted in halves: FULL (unused), HALF (half spent on a Multiattack attack) or SPENT. The owner's
# design: an attack tagged Multiattack spends half an action, and always uses up a half-spent action before starting
# a full one; any other action needs a full action. A half-spent action can only be used for a Multiattack attack.

FULL, HALF, SPENT = 2, 1, 0


class EconomyError(ValueError):
    pass


def fresh_actions(slots: int) -> list[int]:
    return [FULL] * max(1, slots)


def resize_actions(actions: list[int], slots: int) -> list[int]:
    """Gain or lose action slots (Haste on or off): a new slot starts unused; losing one drops the most-used."""
    slots = max(1, slots)
    out = list(actions)
    while len(out) < slots:
        out.append(FULL)
    while len(out) > slots:
        out.remove(min(out))
    return out


def spend_action(actions: list[int], multiattack: bool) -> list[int]:
    """Spend an action (or half of one, for an attack tagged Multiattack). Raises EconomyError when none is left."""
    out = list(actions)
    if multiattack:
        for want in (HALF, FULL):
            if want in out:
                i = out.index(want)
                out[i] -= 1
                return out
        raise EconomyError("No action left")
    if FULL not in out:
        raise EconomyError(
            "Only half an action is left: it can be used for a Multiattack attack" if HALF in out else "No action left"
        )
    out[out.index(FULL)] = SPENT
    return out
