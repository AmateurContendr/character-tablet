"""Pure encounter-building rules: the XP budget and difficulty of a combat encounter.

SRD 5.2.1 › Gameplay Toolbox › Combat Encounters › Combat Encounter Difficulty:
- Step 2: "Using the XP Budget per Character table, cross-reference the party's level with the desired encounter
  difficulty. Multiply the number in the table by the number of characters in the party to get your XP budget."
- Step 3: "Every creature has an XP value in its stat block. When you add a creature to your combat encounter,
  deduct its XP from your XP budget ... Spend as much of your XP budget as you can without going over."
The SRD gives one party level. For a party of mixed levels this app adds each character's own row instead (the
same total when everyone shares a level); see DECISIONS.md.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass

from app.srd import catalog

DIFFICULTIES = ("low", "moderate", "high")


@dataclass(frozen=True)
class Difficulty:
    characters: int
    budgets: dict[str, int]  # whole-party budget per difficulty
    enemy_xp: int
    # "none" (no characters or no enemies), "low", "moderate", "high", or "over" (more XP than the High budget).
    rating: str
    unknown_xp: int  # enemies whose XP is unknown (not counted)


def party_budget(levels: Iterable[int]) -> dict[str, int]:
    table = catalog.encounter_xp_budget()
    out = dict.fromkeys(DIFFICULTIES, 0)
    for lv in levels:
        row = table[min(max(int(lv or 1), 1), 20)]
        for d in DIFFICULTIES:
            out[d] += row[d]
    return out


def rate(levels: Iterable[int], enemy_xp: Iterable[int | None]) -> Difficulty:
    levels = list(levels)
    xps = list(enemy_xp)
    budgets = party_budget(levels)
    total = sum(x for x in xps if x is not None)
    unknown = sum(1 for x in xps if x is None)
    if not levels or not xps:
        rating = "none"
    else:
        rating = next((d for d in DIFFICULTIES if total <= budgets[d]), "over")
    return Difficulty(len(levels), budgets, total, rating, unknown)
