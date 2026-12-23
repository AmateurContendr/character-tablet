"""The DM's own rolls: matching dice to lists, prompting one roll at a time, and correcting an earlier one."""

import random

import pytest

from app.domain import loot, tablerolls
from app.domain.tablerolls import BadRoll, RollNeeded, TableRolls
from app.services import lootdrops
from app.srd import catalog
from tests.conftest import new_client, roll_through, sign_in


@pytest.mark.parametrize(("n", "sides"), [(2, 4), (3, 6), (5, 10), (7, 100), (20, 20), (100, 100), (330, 1000)])
def test_die_for(n, sides):
    assert tablerolls.die_for(n) == sides


def test_every_option_can_come_up():
    for n in (2, 3, 7, 99, 330):
        sides = tablerolls.die_for(n)
        got = {
            roll_through(lambda r, n=n: r.pick("k", "?", range(n), str), lambda p, v=v: v) for v in range(1, sides + 1)
        }
        assert got == set(range(n))
    table = [(4.0, "a"), (0.01, "b"), (3.0, "c")]
    assert {roll_through(lambda r: r.weighted("k", "?", table), lambda p, v=v: v) for v in range(1, 1001)} == set("abc")


def test_one_option_needs_no_roll():
    assert TableRolls().pick("k", "?", ["only"], str) == "only"


def test_out_of_range_rolls_are_refused():
    with pytest.raises(BadRoll):
        TableRolls([("k:d6", 7)]).pick("k", "?", [1, 2, 3], str)


def two(rolls):
    first = rolls.pick("first", "First?", ["x", "y"], str)
    return first + rolls.pick(f"second-{first}", "Second?", ["1", "2"], str)


def test_a_corrected_roll_keeps_what_still_fits_and_asks_again_for_the_rest():
    done = tablerolls.run(TableRolls([("first:d4", 1), ("second-x:d4", 4)]), two)
    assert done["result"] == "x2" and [r["outcome"] for r in done["rolls"]] == ["x", "2"]
    same = tablerolls.run(TableRolls([("first:d4", 2), ("second-x:d4", 4)]), two)
    assert same["result"] == "x2"
    changed = tablerolls.run(TableRolls([("first:d4", 3), ("second-x:d4", 4)]), two)
    assert changed["result"] is None and changed["next"]["key"] == "second-y:d4" and len(changed["rolls"]) == 1


def test_loot_is_the_dms_rolls_and_nothing_else():
    cur = [loot.Currency(a, v) for a, v in (("gp", 100), ("sp", 10), ("cp", 1))]

    def generate(rolls):
        return loot.generate(
            lootdrops.tables()["tables"], factions=["Arcane"], value_cp=90000, currencies=cur, rolls=rolls
        )

    first, second = (roll_through(generate, lambda p, rng=random.Random(5): rng.randint(p.low, p.high)) for _ in "ab")
    assert first == second and first.lines
    # The first prompt can be skipped: everything becomes coins.
    with pytest.raises(RollNeeded) as need:
        generate(TableRolls())
    assert need.value.prompt.can_stop
    drop = generate(TableRolls(stop=True))
    assert drop.lines == [] and loot.total_cp([], drop.coins, cur) == 90000


def test_prompts_over_the_api(db):
    with new_client() as dm:
        sign_in(dm, "dm@example.com")
        cid = dm.post("/api/campaigns", json={"name": "Fen Road"}).json()["id"]
        base = f"/api/campaigns/{cid}"
        assert dm.patch(f"{base}/addons/dice-roller", json={"enabled": True}).status_code == 404
        assert dm.post(f"{base}/addons/dice-roller/roll", json={"sides": 6}).status_code in (404, 405)
        for key in ("loot-drops", "random-encounters"):
            assert dm.patch(f"{base}/addons/{key}", json={"enabled": True}).status_code == 200
        url = f"{base}/addons/random-encounters/generate"
        ask = {"combat": False, "creature_type": "beast"}
        key = dm.post(url, json=ask).json()["next"]["key"]
        one = dm.post(url, json={**ask, "rolls": [{"key": key, "value": 1}]}).json()
        beasts = sorted(sb["name"] for sb in catalog.creatures().values() if sb["type"]["name"].lower() == "beast")
        assert one["rolls"][0]["outcome"] == beasts[0] and one["next"]["question"] == "What is the situation?"
        bad = dm.post(url, json={**ask, "rolls": [{"key": key, "value": 0}]})
        assert bad.status_code == 422 and "from 1 to" in bad.json()["detail"]
        stop = dm.post(f"{base}/addons/loot-drops/generate", json={"value_gp": 40, "stop": True}).json()
        assert stop["result"]["lines"] == [] and stop["result"]["total_cp"] == 4000
