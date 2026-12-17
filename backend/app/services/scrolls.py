"""Scroll scribe add-on: make a Spell Scroll item from a Library spell.

Price (the owner's choice, 2026-12-16: "SRD price + consumed materials"):
- SRD line: the scroll's value is double its scribing cost (SRD 5.2.1 › Magic Items › Magic Item Rarity, footnote of
  "Magic Item Rarities and Values", page 205), and the scribing cost goes by spell level (SRD 5.2.1 › Equipment ›
  Scribing Spell Scrolls, "Spell Scroll Costs", page 103). See catalog.spell_scroll_levels().
- App-made line: the gp cost of the Material components the spell consumes, added once. The SRD says the scribe
  must have them and that consumed ones are used up when the scroll is finished, but it doesn't add them to the
  scroll's value; that step is this app's (labelled App-made, and the DM can untick it or change the amount).

Rarity, save DC and attack bonus come from the Spell Scroll table (SRD 5.2.1 › Magic Items A-Z › Spell Scroll, page
244). If the DM names who scribed it, the scroll uses that creature's spell save DC and attack bonus instead (SRD
5.2.1 › Scribing Spell Scrolls › Prerequisites for the Scribe: "The scroll's spell uses your spell save DC and spell
attack bonus").
"""

from __future__ import annotations

import re
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models import NPC, Container, Creature, Item, Location, Player
from app.services import compendium, money, views
from app.srd import catalog

KEY = "scroll-scribe"
APP_MADE = "App-made"
SRD = "SRD 5.2.1"

_COIN = re.compile(r"(\d[\d,]*)\+?\s*(CP|SP|EP|GP|PP)\b")
_COIN_WORDS = re.compile(r"(\d[\d,]*)\s+(Copper|Silver|Electrum|Gold|Platinum) Pieces?", re.I)
_WORD_ABBR = {"copper": "cp", "silver": "sp", "electrum": "ep", "gold": "gp", "platinum": "pp"}


def consumed_materials(spell: dict[str, Any]) -> tuple[int, list[str]]:
    """(copper value, the parts of the Material text that are consumed and priced) for one spell.

    Reads the spell's own Material text (Open5e `material_specified`): a part counts when it says the spell consumes
    it ("…, which the spell consumes" or "…, all of which the spell consumes"). Parts are split at ", and " so that
    Clone's unconsumed vessel or Legend Lore's ivory strips aren't counted. A price given per target ("for each of the
    spell's targets") is counted once; the DM can change the amount."""
    text = (spell.get("material_specified") or "").strip() if spell.get("material") is not False else ""
    if not text or "consume" not in text.lower():
        return 0, []
    coins = catalog.rules().coin_values_cp
    total = 0
    parts: list[str] = []
    for part in re.split(r",\s+and\s+", text):
        if "consume" not in part.lower():
            continue
        found = [(int(m[1].replace(",", "")), m[2].lower()) for m in _COIN.finditer(part)]
        found += [(int(m[1].replace(",", "")), _WORD_ABBR[m[2].lower()]) for m in _COIN_WORDS.finditer(part)]
        cp = sum(n * coins[c] for n, c in found)
        if cp:
            total += cp
            parts.append(part)
    return total, parts


def _gp(cp: int) -> float:
    gp = catalog.rules().coin_values_cp["gp"]
    return round(cp / gp, 2)


def spell_or_404(key: str) -> dict[str, Any]:
    s = catalog.spells().get(key)
    if s is None:
        raise HTTPException(404, "Unknown spell")
    return s


def scribe_numbers(db: Session, cid: int, scribe_id: int | None) -> tuple[Creature | None, int | None, int | None]:
    if scribe_id is None:
        return None, None, None
    c = db.get(Creature, scribe_id)
    if c is None or c.campaign_id != cid or not isinstance(c, (Player, NPC)):
        raise HTTPException(422, "Pick a character or NPC from this campaign as the scribe")
    d = views.derived_for(c)
    if d.spell_save_dc is None:
        raise HTTPException(422, f"{c.name} has no spellcasting ability, so they can't scribe a scroll")
    return c, d.spell_save_dc, d.spell_attack_bonus


def quote(
    spell: dict[str, Any],
    include_materials: bool = True,
    materials_gp: float | None = None,
    scribe: tuple[Creature | None, int | None, int | None] = (None, None, None),
) -> dict[str, Any]:
    """Everything the Scroll scribe page shows for one spell, and what the item will get."""
    level = int(spell.get("level") or 0)
    row = catalog.spell_scroll_levels()[level]
    mult = catalog.spell_scroll_value_multiplier()
    gp_cp = catalog.rules().coin_values_cp["gp"]
    mat_cp, mat_parts = consumed_materials(spell)
    found_cp = mat_cp
    if materials_gp is not None:
        mat_cp = int(round(materials_gp * gp_cp))
    lines = [
        {
            "label": f"Scribing cost for a {'cantrip' if level == 0 else f'level {level} spell'} "
            f"({_gp(row.scribe_cost_cp):,.0f} GP) × {mult}",
            "value_cp": row.scribe_cost_cp * mult,
            "source": SRD,
            "note": "Spell Scroll Costs table (p. 103); a scroll's value is double its scribing cost (p. 205)",
            "optional": False,
            "included": True,
        }
    ]
    if found_cp or materials_gp is not None:
        lines.append(
            {
                "label": "Consumed Material components",
                "value_cp": mat_cp,
                "source": APP_MADE,
                "note": "; ".join(mat_parts) if mat_parts else "Amount entered by the DM",
                "optional": True,
                "included": include_materials,
            }
        )
    total = sum(ln["value_cp"] for ln in lines if ln["included"])
    who, dc, atk = scribe
    return {
        "spell": compendium.spell_summary(spell),
        "level": level,
        "rarity": row.rarity,
        "save_dc": dc if who else row.save_dc,
        "attack_bonus": atk if who else row.attack_bonus,
        "dc_source": f"{who.name}'s spell save DC and attack bonus" if who else "Spell Scroll table (p. 244)",
        "scribe": {"id": who.id, "name": who.name} if who else None,
        "scribe_days": row.scribe_days,
        "scribe_cost_cp": row.scribe_cost_cp,
        "materials_found_cp": found_cp,
        "materials_text": spell.get("material_specified") or "",
        "lines": lines,
        "value_cp": total,
        "value_gp": _gp(total),
        "app_made": any(ln["source"] == APP_MADE and ln["included"] and ln["value_cp"] for ln in lines),
        "default_name": f"Spell Scroll ({spell['name']})",
    }


def rules_text() -> dict[str, str]:
    return {"spell_scroll": catalog.spell_scroll_rules_text(), "scribing": catalog.scribing_rules_text()}


def _signed(n: int) -> str:
    return f"+{n}" if n >= 0 else str(n)


def describe(spell: dict[str, Any], q: dict[str, Any]) -> tuple[str, str]:
    """(description, magic properties) for the scroll item."""
    level = "Cantrip" if q["level"] == 0 else f"Level {q['level']}"
    price = "; ".join(
        f"{ln['label']}: {_gp(ln['value_cp']):,g} GP ({ln['source']})" for ln in q["lines"] if ln["included"]
    )
    head = [
        f"Spell Scroll ({spell['name']}): {level} {compendium.spell_summary(spell)['school']} spell.",
        f"Spell save DC {q['save_dc']}, spell attack bonus {_signed(q['attack_bonus'])} ({q['dc_source']}).",
        f"Value {q['value_gp']:,g} GP: {price}.",
    ]
    if q["scribe"]:
        head.append(f"Scribed by {q['scribe']['name']}.")
        if q["level"] == 0:
            head.append("A scribed cantrip works as if the caster were the scribe's level (SRD 5.2.1, p. 103).")
    spell_text = (spell.get("desc") or "").strip()
    if spell.get("higher_level"):
        spell_text += "\n\nUsing a Higher-Level Spell Slot. " + spell["higher_level"].strip()
    magic = f"{catalog.spell_scroll_rules_text()}\n\n--- {spell['name']} ---\n\n{spell_text}"
    return "\n".join(head), magic


def destination(
    db: Session, cid: int, kind: str, player_id: int | None, location_id: int | None, container_id: int | None
) -> tuple[int | None, int | None, str]:
    """(container id, location id, label) of where the scroll goes."""
    if kind == "player":
        p = db.get(Player, player_id) if player_id else None
        if p is None or p.campaign_id != cid:
            raise HTTPException(422, "Pick a player character from this campaign")
        return money.inventory_container(db, p).id, None, f"{p.name}'s inventory"
    if kind == "party":
        return money.party_fund(db, cid).id, None, "Party inventory"
    if kind == "vault":
        return money.vault(db, cid).id, None, "Vault"
    if kind == "location":
        loc = db.get(Location, location_id) if location_id else None
        if loc is None or loc.campaign_id != cid:
            raise HTTPException(422, "Pick a location from this campaign")
        if container_id is None:
            return None, loc.id, f"{loc.name} (items of interest)"
        box = db.get(Container, container_id)
        top = box
        while top is not None and top.parent_id is not None:
            top = db.get(Container, top.parent_id)
        if box is None or box.campaign_id != cid or top is None or top.owner_location_id != loc.id:
            raise HTTPException(422, "That container isn't at this location")
        return box.id, None, f"{loc.name}: {box.name}"
    raise HTTPException(422, "Choose where the scroll goes")


def make_item(db: Session, cid: int, spell: dict[str, Any], q: dict[str, Any], name: str, quantity: int) -> Item:
    desc, magic = describe(spell, q)
    origin = catalog.item_source(spell)  # "srd" or "custom" (a User-created spell)
    return Item(
        campaign_id=cid,
        name=(name.strip() or q["default_name"])[:200],
        type="Scroll",
        quantity=quantity,
        weight=0,
        value_cp=q["value_cp"],
        rarity=q["rarity"],
        description=desc,
        magic_properties=magic,
        requires_attunement=False,
        source="app" if origin == "srd" and q["app_made"] else origin,
    )
