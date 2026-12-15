"""Commission orders: pure rules for the Item commissions add-on (no DB, no web, no clock).

The menu (steps, options, prices, rarities) is the user's own data, uploaded per campaign. Nothing here knows any
item, price or rarity name: every number and name comes from the menu. These functions check an order against the
menu and add it up.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


class OrderError(ValueError):
    pass


@dataclass
class Line:
    step: str
    step_title: str
    option: dict[str, Any]
    warnings: list[str] = field(default_factory=list)


@dataclass
class Order:
    lines: list[Line]
    total_cost: float  # in the menu's currency
    total_days: int
    rarity: str
    requires_attunement: bool
    item_type: str
    warnings: list[str]


def option_allowed(option: dict[str, Any], base_tags: set[str]) -> bool:
    """An option with `requires_any` fits only a base item carrying at least one of those tags; `excludes` rules
    out base items carrying any of those tags."""
    need = set(option.get("requires_any") or [])
    if need and not (need & base_tags):
        return False
    return not (set(option.get("excludes") or []) & base_tags)


def restriction_text(option: dict[str, Any]) -> str:
    return option.get("restriction") or (
        "Needs: " + ", ".join(option["requires_any"]) if option.get("requires_any") else ""
    )


def _rarity_index(rarities: list[str], name: str) -> int:
    low = [r.lower() for r in rarities]
    return low.index(name.lower()) if name and name.lower() in low else -1


def build_order(menu: dict[str, Any], picks: dict[str, list[str]], strict: bool = True) -> Order:
    """Check the chosen option ids (per step key) against the menu and total them.

    strict: a restriction that doesn't fit the base item is an error (players); otherwise it becomes a warning
    (the DM may make an exception)."""
    steps = menu.get("steps") or []
    if not steps:
        raise OrderError("The commission menu has no steps")
    known = {s["key"] for s in steps}
    unknown = set(picks) - known
    if unknown:
        raise OrderError(f"Unknown step: {', '.join(sorted(unknown))}")

    lines: list[Line] = []
    base_tags: set[str] = set()
    warnings: list[str] = []
    for i, step in enumerate(steps):
        chosen = list(dict.fromkeys(picks.get(step["key"]) or []))
        options = {o["id"]: o for o in step.get("options") or []}
        if not chosen and step.get("required"):
            raise OrderError(f"Choose an option for {step['title']}")
        limit = int(step.get("max", 1) or 1)
        if len(chosen) > limit:
            raise OrderError(f"{step['title']}: choose at most {limit}")
        for oid in chosen:
            opt = options.get(oid)
            if opt is None:
                raise OrderError(f"{step['title']}: unknown option {oid!r}")
            line = Line(step["key"], step["title"], opt)
            if i > 0 and not option_allowed(opt, base_tags):
                msg = f"{opt['name']} doesn't fit this item ({restriction_text(opt) or 'restricted'})"
                if strict:
                    raise OrderError(msg)
                line.warnings.append(msg)
                warnings.append(msg)
            lines.append(line)
        if i == 0:
            if len(chosen) != 1:
                raise OrderError(f"Choose one option for {step['title']}")
            base_tags = set(options[chosen[0]].get("tags") or [])

    rarities = list(menu.get("rarities") or [])
    best, best_name = -1, ""
    bump = 0
    cap = len(rarities) - 1
    for line in lines:
        r = line.option.get("rarity") or ""
        idx = _rarity_index(rarities, r)
        if idx > best or (not best_name and r):
            best, best_name = idx, r
        bump += int(line.option.get("rarity_bonus") or 0)
        if line.option.get("rarity_cap"):
            c = _rarity_index(rarities, line.option["rarity_cap"])
            if c >= 0:
                cap = min(cap, c)
    rarity = best_name
    if bump and best >= 0:
        rarity = rarities[max(best, min(best + bump, cap))]

    base = lines[0].option
    return Order(
        lines=lines,
        total_cost=sum(float(line.option.get("cost") or 0) for line in lines),
        total_days=sum(int(line.option.get("days") or 0) for line in lines),
        rarity=rarity,
        requires_attunement=any(bool(line.option.get("attunement")) for line in lines),
        item_type=str(base.get("item_type") or "gear"),
        warnings=warnings,
    )


def to_copper(amount: float, value_in_copper: int) -> int:
    return round(amount * value_in_copper)


def describe(lines: list[dict[str, Any]], note: str = "") -> tuple[str, str]:
    """(description, magic properties) text for the finished item, from the saved order lines."""
    desc, magic = [], []
    for line in lines:
        detail = " ".join(x for x in (line.get("details") or "", line.get("properties") or "") if x).strip()
        desc.append(f"**{line['step_title']}:** {line['name']}" + (f" ({detail})" if detail else ""))
        if line.get("effect"):
            magic.append(f"**{line['name']}.** {line['effect']}")
    if note.strip():
        desc.append(f"**Notes:** {note.strip()}")
    return "\n".join(desc), "\n\n".join(magic)
