"""Pure tabletop rules: distances on a square grid, creature spaces, Bloodied and dead.

Every number comes from `catalog.grid_rules()`, which parses it from the SRD 5.2.1 snapshot.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from app.srd import catalog


@dataclass(frozen=True)
class Space:
    """A creature's space: top-left square (column, row) and its width in squares."""

    x: float
    y: float
    size: float = 1


def space_squares(size_name: str | None) -> float:
    """SRD 5.2.1 › Creature Size and Space table: Tiny 2½ ft (half a square) up to Gargantuan 4 by 4 squares.
    Unknown sizes take one square (Medium)."""
    table = catalog.grid_rules().space_squares
    return float(table.get((size_name or "").lower(), table["medium"]))


def _steps(dx: int, dy: int) -> int:
    # SRD 5.2.1 › Playing on a Grid: entering an orthogonally or diagonally adjacent square costs the same
    # (`diagonal_squares` = 1), so a diagonal step counts like a straight one.
    diag = catalog.grid_rules().diagonal_squares
    return max(dx, dy) + (diag - 1) * min(dx, dy)


def _cells(s: Space) -> tuple[int, int, int]:
    # A Tiny creature still sits in one square for counting (SRD: four Tiny creatures share a square).
    return math.floor(s.x), math.floor(s.y), max(1, math.ceil(s.size))


def _gap(a0: int, aw: int, b0: int, bw: int) -> int:
    if b0 >= a0 + aw:
        return b0 - (a0 + aw) + 1
    if a0 >= b0 + bw:
        return a0 - (b0 + bw) + 1
    return 0


def distance_squares(a: Space, b: Space) -> int:
    """SRD 5.2.1 › Playing on a Grid › Ranges (rules srd-2024_combat_playing-on-a-grid): "count squares from a
    square adjacent to one of them and stop counting in the space of the other one. Count by the shortest route."
    Adjacent creatures are 1 square (5 feet) apart; overlapping spaces are 0."""
    ax, ay, aw = _cells(a)
    bx, by, bw = _cells(b)
    return _steps(_gap(ax, aw, bx, bw), _gap(ay, aw, by, bw))


def measure_squares(x0: float, y0: float, x1: float, y1: float) -> int:
    """Squares moved from one square to another by the shortest route (the ruler)."""
    return _steps(abs(math.floor(x1) - math.floor(x0)), abs(math.floor(y1) - math.floor(y0)))


def feet(squares: int) -> int:
    # SRD 5.2.1 › Playing on a Grid: "Each square represents 5 feet."
    return squares * catalog.grid_rules().feet_per_square


def squares_for(feet_value: int) -> int:
    """How many squares a distance in feet covers (rounded down: a 7-foot range reaches 1 square)."""
    return feet_value // catalog.grid_rules().feet_per_square


def is_bloodied(current_hp: int, max_hp: int) -> bool:
    """SRD 5.2.1 › Hit Points (rules srd-2024_damage-and-healing_hit-points): "If you have half your Hit Points or
    fewer, you're Bloodied". A creature at 0 Hit Points is shown as down or dead instead."""
    if max_hp <= 0 or current_hp <= 0:
        return False
    return current_hp <= max_hp * catalog.grid_rules().bloodied_fraction


def is_dead(is_player: bool, current_hp: int, dm_says: bool | None = None) -> bool:
    """SRD 5.2.1 › Dropping to 0 Hit Points › Monster Death (rules
    srd-2024_damage-and-healing_dropping-to-zero-hit-points): "A monster dies the instant it drops to 0 Hit Points,
    although a Game Master can ignore this rule". Characters at 0 fall Unconscious; the DM marks a dead character
    (death saving throws are made at the table). `dm_says` overrides either way."""
    if dm_says is not None:
        return dm_says
    return not is_player and current_hp <= 0
