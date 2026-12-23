"""Built-in food and drink (Library › Food): original data written for this app, not SRD content.

The list lives in app/data/food/foods.json ("food-list/1"). Each entry becomes a Compendium item in the Open5e item
shape with document APP_DOC_KEY, so the Library, inventories, shops and loot treat it like any other item while the
UI labels it "App-made" (never "SRD 5.2.1" and never "User-created"). An entry's price is either `srd_price`, a row
of the SRD 5.2.1 Food, Drink, and Lodging table (catalog.food_prices_cp()), or `cost_cp`, a house price.
"""

from __future__ import annotations

import json
from fractions import Fraction
from functools import cache
from pathlib import Path
from typing import Any

# Stays "dungeon-tablet" after the 2026-12-23 rename: saved campaigns hold items by these keys.
APP_DOC_KEY = "dungeon-tablet"
APP_SOURCE = "App-made"
FOOD_FILE = Path(__file__).resolve().parent.parent / "data" / "food" / "foods.json"
KEY_PREFIX = f"{APP_DOC_KEY}_food_"


def _slug(text: str) -> str:
    from app.content.packs import slug

    return slug(text)


@cache
def data() -> dict[str, Any]:
    d = json.loads(FOOD_FILE.read_text(encoding="utf-8"))
    if d.get("schema") != "food-list/1":
        raise ValueError(f"{FOOD_FILE} is not a food-list/1 file")
    return d


def _price(cp: int) -> str:
    """The price in the largest of GP, SP or CP that keeps it whole, as the SRD prints prices ("4 CP", "10 GP")."""
    from app.srd import catalog

    coins = catalog.rules().coin_values_cp
    for abbr in ("gp", "sp", "cp"):
        if cp % coins[abbr] == 0:
            return f"{cp // coins[abbr]} {abbr.upper()}"
    return f"{cp} CP"


def _gp(cp: int) -> str:
    from app.srd import catalog

    return str(float(Fraction(cp, catalog.rules().coin_values_cp["gp"])))


@cache
def items() -> list[dict[str, Any]]:
    from app.srd import catalog

    d = data()
    storage = {s["id"]: s for s in d["storage"]}
    tags = {t["id"]: t for t in d["tags"]}
    srd_prices = catalog.food_prices_cp()
    out = []
    for e in d["items"]:
        if e["type"] not in ("Food", "Drink"):
            raise ValueError(f"Food {e['name']!r} has type {e['type']!r} (Food or Drink)")
        if e["storage"] not in storage or any(t not in tags for t in e["tags"]):
            raise ValueError(f"Food {e['name']!r} has an unknown storage or tag")
        if "srd_price" in e:
            if e["srd_price"] not in srd_prices:
                raise ValueError(f"Food {e['name']!r} names an unknown SRD price row {e['srd_price']!r}")
            cp = srd_prices[e["srd_price"]]
            basis = f"SRD 5.2.1 › Equipment › Food, Drink, and Lodging: {e['srd_price']}"
        else:
            cp = int(e["cost_cp"])
            basis = "House price (not SRD)"
        out.append(
            {
                "key": KEY_PREFIX + _slug(e["name"]),
                "document": APP_DOC_KEY,
                "name": e["name"],
                "desc": e["description"],
                "category": {"name": e["type"], "key": _slug(e["type"])},
                "cost": _gp(cp),
                "weight": str(e["weight"]),
                "weight_unit": "lb",
                "food": {
                    "storage": e["storage"],
                    "storage_label": storage[e["storage"]]["name"],
                    "storage_detail": storage[e["storage"]]["description"],
                    "tags": [tags[t]["name"] for t in e["tags"]],
                    "price": _price(cp),
                    "price_basis": basis,
                },
            }
        )
    keys = [i["key"] for i in out]
    if len(set(keys)) != len(keys):
        raise ValueError("Two built-in foods have the same name")
    return out


def attribute_options() -> dict[str, list[dict[str, str]]]:
    d = data()
    return {
        "storage": [{"id": s["id"], "name": s["name"], "description": s["description"]} for s in d["storage"]],
        "tags": [{"id": t["name"], "name": t["name"], "description": t["description"]} for t in d["tags"]],
    }
