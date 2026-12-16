"""The Relationship map add-on: links between NPCs, player characters and factions, drawn as a map.

Ends are refs: "npc:ID", "pc:ID" or "faction:ID" (factions only while the Faction reputation add-on is on). Where each
end sits on the map is layout, kept in the add-on's settings as {"positions": {ref: [x, y]}} on a 1000 × 700 board;
the DM drags them. A ref the DM has placed on the map without links yet is kept there too.

Players see (whitelisted fields only): player characters, NPCs they have met, factions the DM shows, and the links
between two ends they can see that aren't secret. Never `dm_note`, never a secret link, never an unmet NPC.
"""

from __future__ import annotations

import math
from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import NPC, CampaignAddon, Faction, Player, Relationship
from app.services import addons

KEY = "relationships"
KINDS = ("ally", "friend", "family", "romance", "employer", "member", "rival", "enemy", "other")
WIDTH, HEIGHT = 1000, 700
MAX_LINKS = 1000
REF = r"^(npc|pc|faction):\d{1,9}$"


class MapError(ValueError):
    pass


class LinkIn(BaseModel):
    a_ref: str = Field(pattern=REF)
    b_ref: str = Field(pattern=REF)
    kind: str = Field(default="ally", pattern="^(" + "|".join(KINDS) + ")$")
    label: str = Field(default="", max_length=120)
    directed: bool = False
    note: str = Field(default="", max_length=4000)
    dm_note: str = Field(default="", max_length=4000)
    secret: bool = False


class PositionsIn(BaseModel):
    positions: dict[str, tuple[float, float]] = Field(max_length=2000)


class PlaceIn(BaseModel):
    refs: list[str] = Field(max_length=200)


def _factions_on(db: Session, cid: int) -> bool:
    a = addons.get_addon(db, cid, "factions")
    return bool(a and a.enabled)


def ends(db: Session, cid: int) -> dict[str, dict[str, Any]]:
    """Every possible end on this campaign's map, by ref: {name, type, visible (to players)}."""
    out: dict[str, dict[str, Any]] = {}
    for p in db.scalars(select(Player).where(Player.campaign_id == cid).order_by(Player.name)):
        out[f"pc:{p.id}"] = {"name": p.name, "type": "pc", "visible": True}
    for n in db.scalars(select(NPC).where(NPC.campaign_id == cid).order_by(NPC.name)):
        out[f"npc:{n.id}"] = {"name": n.name, "type": "npc", "visible": bool(n.revealed)}
    if _factions_on(db, cid):
        for f in db.scalars(select(Faction).where(Faction.campaign_id == cid).order_by(Faction.name)):
            out[f"faction:{f.id}"] = {"name": f.name, "type": "faction", "visible": bool(f.visible_to_players)}
    return out


def _clamp(x: float, y: float) -> list[float]:
    return [round(min(max(x, 0.0), WIDTH), 1), round(min(max(y, 0.0), HEIGHT), 1)]


def free_spot(taken: list[list[float]]) -> list[float]:
    """Somewhere on a spiral out from the middle of the board, as far from the ends already placed as fits."""
    for gap in (230, 170, 120, 80):
        for i in range(500):
            r = (0 if not taken else 170) + 7 * i
            a = i * 2.399963  # the golden angle, in radians: spreads points evenly
            x, y = WIDTH / 2 + r * math.cos(a), HEIGHT / 2 + r * math.sin(a) * 0.75
            if 60 <= x <= WIDTH - 60 and 50 <= y <= HEIGHT - 60 and all(math.dist((x, y), t) > gap for t in taken):
                return _clamp(x, y)
    return _clamp(WIDTH / 2, HEIGHT / 2)


def positions(a: CampaignAddon) -> dict[str, list[float]]:
    return dict((a.settings or {}).get("positions") or {})


def place(a: CampaignAddon, refs: list[str], known: dict[str, Any]) -> dict[str, list[float]]:
    pos = positions(a)
    for ref in refs:
        if ref not in known:
            raise MapError("That isn't someone in this campaign")
        if ref not in pos:
            pos[ref] = free_spot(list(pos.values()))
    addons.set_settings(a, positions=pos)
    return pos


def move(a: CampaignAddon, body: PositionsIn, known: dict[str, Any]) -> None:
    pos = positions(a)
    for ref, (x, y) in body.positions.items():
        if ref not in known:
            raise MapError("That isn't someone in this campaign")
        pos[ref] = _clamp(x, y)
    addons.set_settings(a, positions=pos)


def unplace(db: Session, a: CampaignAddon, ref: str) -> None:
    """Take an end off the map, with its links."""
    for r in links(db, a.campaign_id):
        if ref in (r.a_ref, r.b_ref):
            db.delete(r)
    pos = positions(a)
    pos.pop(ref, None)
    addons.set_settings(a, positions=pos)


def apply(r: Relationship, body: LinkIn, known: dict[str, Any]) -> None:
    if body.a_ref == body.b_ref:
        raise MapError("A link needs two different ends")
    if body.a_ref not in known or body.b_ref not in known:
        raise MapError("That isn't someone in this campaign")
    r.a_ref, r.b_ref = body.a_ref, body.b_ref
    r.kind = body.kind
    r.label = body.label.strip()
    r.directed = body.directed
    r.note = body.note
    r.dm_note = body.dm_note
    r.secret = body.secret


def links(db: Session, cid: int) -> list[Relationship]:
    return list(db.scalars(select(Relationship).where(Relationship.campaign_id == cid).order_by(Relationship.id)))


def _link_out(r: Relationship, dm: bool) -> dict[str, Any]:
    out = {
        "id": r.id,
        "a_ref": r.a_ref,
        "b_ref": r.b_ref,
        "kind": r.kind,
        "label": r.label,
        "directed": r.directed,
        "note": r.note,
    }
    if dm:
        out |= {"dm_note": r.dm_note, "secret": r.secret}
    return out


def dm_view(db: Session, a: CampaignAddon) -> dict[str, Any]:
    known = ends(db, a.campaign_id)
    ls = [r for r in links(db, a.campaign_id) if r.a_ref in known and r.b_ref in known]
    pos = positions(a)
    for r in ls:  # a link's ends are always on the map
        for ref in (r.a_ref, r.b_ref):
            if ref not in pos:
                pos[ref] = free_spot(list(pos.values()))
    nodes = [
        {"ref": ref, **{k: known[ref][k] for k in ("name", "type", "visible")}, "x": xy[0], "y": xy[1]}
        for ref, xy in pos.items()
        if ref in known
    ]
    return {
        "title": (a.settings or {}).get("title") or "Relationship map",
        "width": WIDTH,
        "height": HEIGHT,
        "kinds": list(KINDS),
        "nodes": nodes,
        "links": [_link_out(r, True) for r in ls],
        "options": [{"ref": ref, "name": e["name"], "type": e["type"]} for ref, e in known.items()],
    }


def player_view(db: Session, a: CampaignAddon) -> dict[str, Any]:
    known = {ref: e for ref, e in ends(db, a.campaign_id).items() if e["visible"]}
    ls = [r for r in links(db, a.campaign_id) if not r.secret and r.a_ref in known and r.b_ref in known]
    pos = positions(a)
    on_map = {ref for ref in pos if ref in known} | {ref for r in ls for ref in (r.a_ref, r.b_ref)}
    nodes = []
    for ref in sorted(on_map):
        xy = pos.get(ref) or free_spot([[n["x"], n["y"]] for n in nodes])
        nodes.append({"ref": ref, "name": known[ref]["name"], "type": known[ref]["type"], "x": xy[0], "y": xy[1]})
    return {
        "title": (a.settings or {}).get("title") or "Relationship map",
        "width": WIDTH,
        "height": HEIGHT,
        "kinds": list(KINDS),
        "nodes": nodes,
        "links": [_link_out(r, False) for r in ls],
    }
