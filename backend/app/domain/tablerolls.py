"""Dice the DM rolls at the table, asked for one at a time (owner's request, 2026-12-23). The app never rolls.

A generator that needs dice (a loot table, a random encounter) takes a TableRolls and asks it for each roll. The
rolls entered so far are replayed from the start on every request, so nothing is stored: when the generator reaches
a roll that hasn't been made yet, `RollNeeded` stops it and carries the next prompt. Correcting an earlier roll is
the same request with that number changed; later rolls are kept while they still answer the same question, and the
first one that doesn't is asked again.

How a die is matched to a list (which numbers mean which entry) is this app's own, not from the SRD.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Sequence
from dataclasses import asdict, dataclass
from typing import Any

DICE = (4, 6, 8, 10, 12, 20, 100)
MAX_ROLLS = 60


@dataclass(frozen=True)
class Prompt:
    key: str  # what is being asked: a kept roll only answers a prompt with the same key
    question: str
    die: str  # as written on the table: "d20", "2d6"
    low: int
    high: int
    hint: str = ""
    can_stop: bool = False  # the DM may finish here instead of rolling on


class RollNeeded(Exception):
    def __init__(self, prompt: Prompt):
        super().__init__(prompt.question)
        self.prompt = prompt


class RollStopped(Exception):
    """The DM chose to finish at a prompt that allows it."""


class BadRoll(ValueError):
    pass


def die_for(n: int) -> int:
    """The die for a list of n equally likely entries: the smallest that divides evenly, else a d100 (or d1,000 and
    up for longer lists), whose numbers are shared out as evenly as they go."""
    for sides in DICE:
        if sides % n == 0:
            return sides
    sides = 100
    while sides < n:
        sides *= 10
    return sides


def _hint(sides: int) -> str:
    if sides == 100:
        return "Roll two d10s and read them as tens and ones. 00 counts as 100."
    if sides > 100:
        digits = len(str(sides)) - 1
        return f"Roll {digits} d10s and read them as the digits of one number. All zeros counts as {sides:,}."
    return ""


def parse_die(text: str) -> tuple[int, int] | None:
    """(lowest, highest) result of "d20" or "2d6"; None when it isn't written that way."""
    m = re.fullmatch(r"\s*(\d*)d(\d+)\s*", text, re.IGNORECASE)
    if not m:
        return None
    count, sides = int(m[1] or 1), int(m[2])
    return (count, count * sides) if count and sides else None


class TableRolls:
    """The rolls entered so far, given to a generator in order. `given` is (key, value) pairs."""

    def __init__(self, given: Iterable[tuple[str, int]] = (), stop: bool = False):
        self._given = list(given)
        self._stop = stop
        self.made: list[dict[str, Any]] = []

    def ask(self, prompt: Prompt) -> int:
        i = len(self.made)
        if i < len(self._given) and self._given[i][0] == prompt.key:
            value = self._given[i][1]
            if not prompt.low <= value <= prompt.high:
                raise BadRoll(f"A {prompt.die} roll is a number from {prompt.low} to {prompt.high:,}")
            self.made.append({**asdict(prompt), "value": value, "outcome": ""})
            return value
        self._given = self._given[:i]  # the rest answered questions that no longer come up
        if self._stop and prompt.can_stop:
            raise RollStopped
        raise RollNeeded(prompt)

    def outcome(self, text: str) -> None:
        """What the last roll came to, shown next to it."""
        if self.made:
            self.made[-1]["outcome"] = text

    def _die(self, key: str, question: str, sides: int, can_stop: bool = False) -> int:
        return self.ask(Prompt(f"{key}:d{sides}", question, f"d{sides}", 1, sides, _hint(sides), can_stop))

    def pick[T](self, key: str, question: str, options: Sequence[T], label: Callable[[T], str]) -> T:
        """One of these, all equally likely. A single option needs no roll."""
        if len(options) == 1:
            return options[0]
        sides = die_for(len(options))
        got = options[(self._die(key, question, sides) - 1) * len(options) // sides]
        self.outcome(label(got))
        return got

    def weighted[T](self, key: str, question: str, options: Sequence[tuple[float, T]], can_stop: bool = False) -> T:
        """One of these (weight, option) pairs, on a die fine enough that every option can come up."""
        total = sum(w for w, _ in options)
        sides = 100
        while min(w for w, _ in options) / total * sides < 1:
            sides *= 10
        at = (self._die(key, question, sides, can_stop) - 0.5) / sides * total
        for w, option in options:
            at -= w
            if at < 0:
                return option
        return options[-1][1]


def run[T](rolls: TableRolls, generate: Callable[[TableRolls], T]) -> dict[str, Any]:
    """One step of a prompt: the rolls that still count, then either the next prompt or the finished result."""
    try:
        result, prompt = generate(rolls), None
    except RollNeeded as need:
        result, prompt = None, asdict(need.prompt)
    return {"rolls": rolls.made, "next": prompt, "result": result}
