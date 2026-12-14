"""Currency conversion. Pure functions over (abbreviation -> value in copper) tables.

The five standard coins and their copper values come from SRD 5.1 › Equipment › Coins › "Standard Exchange
Rates" (rules srd_coins_exchange-rates), via catalog.rules().coin_values_cp. Custom currencies are DM-entered
with a whole-number copper value (see KNOWN_LIMITATIONS.md).
"""

from __future__ import annotations

from collections.abc import Mapping
from fractions import Fraction


class CurrencyError(ValueError):
    pass


def to_copper(amounts: Mapping[str, int], values_cp: Mapping[str, int]) -> int:
    total = 0
    for abbr, amount in amounts.items():
        if abbr not in values_cp:
            raise CurrencyError(f"Unknown currency {abbr!r}")
        total += int(amount) * int(values_cp[abbr])
    return total


def convert(amount: int, from_value_cp: int, to_value_cp: int) -> tuple[int, int]:
    """Convert `amount` coins worth `from_value_cp` each into coins worth `to_value_cp` each.

    Returns (whole coins received, leftover in copper that did not make a whole coin). Never loses value:
    received * to_value_cp + leftover_cp == amount * from_value_cp.
    """
    if amount < 0:
        raise CurrencyError("Amount must not be negative")
    if from_value_cp <= 0 or to_value_cp <= 0:
        raise CurrencyError("Currency values must be positive")
    total = amount * from_value_cp
    return total // to_value_cp, total % to_value_cp


def exact_rate(from_value_cp: int, to_value_cp: int) -> Fraction:
    """How many `to` coins one `from` coin is worth (exact)."""
    return Fraction(from_value_cp, to_value_cp)


def make_change(copper: int, values_cp: Mapping[str, int], allowed: list[str] | None = None) -> dict[str, int]:
    """Express `copper` in as few coins as possible using the allowed currencies (greedy, largest first).

    Greedy is exact here as long as a 1-copper coin is allowed; otherwise any remainder is returned under "cp"
    only if cp is allowed, else raises.
    """
    if copper < 0:
        raise CurrencyError("Amount must not be negative")
    names = allowed if allowed is not None else list(values_cp)
    order = sorted(names, key=lambda a: values_cp[a], reverse=True)
    out: dict[str, int] = {}
    remaining = copper
    for abbr in order:
        n, remaining = divmod(remaining, values_cp[abbr])
        if n:
            out[abbr] = n
    if remaining:
        raise CurrencyError(f"{remaining} cp cannot be made from the allowed coins")
    return out


def total_in(amounts: Mapping[str, int], values_cp: Mapping[str, int], target: str) -> Fraction:
    """Total value of a purse expressed in one currency (exact fraction)."""
    return Fraction(to_copper(amounts, values_cp), values_cp[target])


def pay(purse: Mapping[str, int], cost_cp: int, values_cp: Mapping[str, int]) -> dict[str, int]:
    """Pay `cost_cp` out of `purse`, making change. Returns the new purse.

    Spends the smallest coins first, then breaks one larger coin and returns change in standard largest-first
    coins drawn from the currencies already known. Raises if the purse is short.
    """
    have = to_copper(purse, values_cp)
    if cost_cp > have:
        raise CurrencyError(f"Not enough money: need {cost_cp} cp, have {have} cp")
    new = {k: int(v) for k, v in purse.items()}
    remaining = cost_cp
    for abbr in sorted(new, key=lambda a: values_cp[a]):
        if remaining <= 0:
            break
        use = min(new[abbr], remaining // values_cp[abbr])
        new[abbr] -= use
        remaining -= use * values_cp[abbr]
    if remaining > 0:
        # Break the smallest coin that covers the rest.
        for abbr in sorted(new, key=lambda a: values_cp[a]):
            if new[abbr] > 0 and values_cp[abbr] >= remaining:
                new[abbr] -= 1
                change = values_cp[abbr] - remaining
                remaining = 0
                smaller = [a for a in values_cp if values_cp[a] <= change]
                for c_abbr, n in make_change(change, values_cp, smaller).items() if change else []:
                    new[c_abbr] = new.get(c_abbr, 0) + n
                break
    if remaining > 0:
        # Several small coins plus a large one: fall back to re-expressing the whole purse.
        total_left = have - cost_cp
        return make_change(total_left, values_cp)
    return {k: v for k, v in new.items() if v}
