"""Pure combat rules: damage, healing, temporary HP, concentration, initiative order.

Each rule cites the SRD 5.1 entry it implements (Open5e srd-2014 rules keys).
"""

from __future__ import annotations

import re
from collections.abc import Iterable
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
    """Conditions that make a creature incapacitated: Incapacitated itself, plus every SRD 5.1 condition whose
    text says the creature "is incapacitated" (SRD 5.1 › Appendix PH-A: Conditions)."""
    out = {"Incapacitated"}
    for c in catalog.raw("conditions"):
        # Match "A paralyzed creature is incapacitated" / "The creature is incapacitated", not "the grappler is".
        if re.search(r"^\*\s*(?:An?\s+\w+|The)\s+creature is incapacitated", c["desc"], re.MULTILINE):
            out.add(c["name"])
    return frozenset(out)


def apply_damage(s: HpState, amount: int) -> DamageResult:
    if amount < 0:
        raise ValueError("Damage must not be negative")
    # SRD 5.1 › Combat › Damage and Healing › Temporary Hit Points (srd_damage-and-healing_temporary-hit-points):
    # "the temporary hit points are lost first, and any leftover damage carries over to your normal hit points".
    absorbed = min(s.temp_hp, amount)
    s.temp_hp -= absorbed
    rest = amount - absorbed
    was = s.current_hp
    # SRD 5.1 › Damage and Healing › Hit Points (srd_damage-and-healing_hit-points): current hit points "can be any
    # number from the creature's hit point maximum down to 0".
    s.current_hp = max(0, s.current_hp - rest)
    lost = was - s.current_hp
    overflow = rest - lost
    dropped = was > 0 and s.current_hp == 0
    # SRD 5.1 › Dropping to 0 Hit Points › Instant Death (srd_damage-and-healing_dropping-to-0-hit-points):
    # "you die if the remaining damage equals or exceeds your hit point maximum".
    instant_death = dropped and overflow >= s.max_hp
    if dropped and s.is_player and not instant_death and "Unconscious" not in s.conditions:
        # Same entry, Falling Unconscious: "If damage reduces you to 0 hit points and fails to kill you, you fall
        # unconscious".
        s.conditions.append("Unconscious")
    conc_dc = None
    conc_lost = False
    if s.concentrating_on and amount > 0:
        # SRD 5.1 › Spellcasting › Duration › Concentration (srd_spellcasting_duration).
        conc_dc = rules.concentration_dc(amount)
        if instant_death or any(c in incapacitating_conditions() for c in s.conditions):
            # Same entry: "You lose concentration on a spell if you are incapacitated or if you die."
            s.concentrating_on = None
            conc_lost = True
            conc_dc = None
    return DamageResult(absorbed, lost, dropped, instant_death, conc_dc, conc_lost)


def apply_healing(s: HpState, amount: int) -> int:
    if amount < 0:
        raise ValueError("Healing must not be negative")
    # SRD 5.1 › Damage and Healing › Healing (srd_damage-and-healing_healing): "A creature's hit points can't
    # exceed its hit point maximum, so any hit points regained in excess of this number are lost."
    # Temporary HP rules: "Healing can't restore temporary hit points".
    was = s.current_hp
    s.current_hp = min(s.max_hp, s.current_hp + amount)
    if was == 0 and s.current_hp > 0 and "Unconscious" in s.conditions:
        # Dropping to 0 › Falling Unconscious: "This unconsciousness ends if you regain any hit points."
        s.conditions.remove("Unconscious")
    return s.current_hp - was


def grant_temp_hp(s: HpState, amount: int, keep_higher: bool = True) -> int:
    # SRD 5.1 › Temporary Hit Points: they "can't be added together"; you "decide whether to keep the ones you have
    # or to gain the new ones". keep_higher picks the larger; otherwise the new value replaces the old.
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


def initiative_order(entries: Iterable[InitiativeEntry]) -> list[int]:
    """Participant ids, highest initiative first.

    SRD 5.1 › Combat › Initiative (srd_combat-sequence_initiative): the GM ranks combatants "from the one with the
    highest Dexterity check total to the one with the lowest"; ties are decided by the GM/players, recorded here
    as `tiebreak` (higher first). Participants without initiative yet go last, in the order they were added.
    """
    items = list(entries)
    rolled = sorted(
        (e for e in items if e.initiative is not None), key=lambda e: (-e.initiative, -e.tiebreak, e.participant_id)
    )
    unrolled = [e for e in items if e.initiative is None]
    return [e.participant_id for e in rolled + unrolled]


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
