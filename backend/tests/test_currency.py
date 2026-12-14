from fractions import Fraction

import pytest

from app.domain import currency as cur
from app.srd import catalog

V = catalog.rules().coin_values_cp


def test_srd_exchange_rates():
    assert cur.convert(1, V["gp"], V["sp"]) == (10, 0)
    assert cur.convert(1, V["pp"], V["gp"]) == (10, 0)
    assert cur.convert(1, V["ep"], V["sp"]) == (5, 0)
    assert cur.exact_rate(V["sp"], V["gp"]) == Fraction(1, 10)


def test_convert_keeps_leftover_value():
    got, left = cur.convert(37, V["cp"], V["sp"])
    assert (got, left) == (3, 7)
    got, left = cur.convert(3, V["sp"], V["ep"])
    assert got * V["ep"] + left == 3 * V["sp"]


def test_custom_currency():
    values = {**V, "tok": 50}
    assert cur.to_copper({"tok": 3, "gp": 1}, values) == 250
    assert cur.convert(4, values["tok"], values["gp"]) == (2, 0)
    assert cur.total_in({"tok": 3}, values, "gp") == Fraction(3, 2)


def test_make_change_greedy():
    assert cur.make_change(1234, V, ["pp", "gp", "sp", "cp"]) == {"pp": 1, "gp": 2, "sp": 3, "cp": 4}
    assert cur.make_change(0, V) == {}
    with pytest.raises(cur.CurrencyError):
        cur.make_change(5, V, ["gp"])


def test_pay_makes_change():
    after = cur.pay({"gp": 1}, 35, V)
    assert cur.to_copper(after, V) == 65
    after = cur.pay({"gp": 2, "cp": 5}, 5, V)
    assert after == {"gp": 2}
    with pytest.raises(cur.CurrencyError):
        cur.pay({"sp": 1}, 11, V)


def test_rejects_bad_input():
    with pytest.raises(cur.CurrencyError):
        cur.convert(-1, 1, 10)
    with pytest.raises(cur.CurrencyError):
        cur.to_copper({"zz": 1}, V)
