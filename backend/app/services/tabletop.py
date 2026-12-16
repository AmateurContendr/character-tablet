"""Virtual tabletop: what a scene looks like to the DM, to a player, and on a streamed screen, and which creatures
an attack or spell can reach. Rules live in `app.domain.grid`; this module only gathers data and filters it.

Player and "present" views are built from whitelisted fields only: no hidden tokens, nothing under fog, no hit
points but your own, no names of NPCs the players have not met.
"""

from __future__ import annotations

import re
from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain import grid
from app.models import NPC, CampaignAddon, Encounter, Map, Participant, Player, Scene, Token
from app.services import views
from app.srd import catalog

Viewer = Literal["dm", "present"] | int  # an int is a player character id

KEY = "battle-map"  # the tabletop is the Battle map add-on (app.services.addons.CATALOG)


def switch_on_where_used(db: Session) -> int:
    """Campaigns that made scenes before the tabletop became an add-on keep it: switch the add-on on for them (and on
    for players when a scene is shared with any). Campaigns that already have a row for the add-on are left alone."""
    have = set(db.scalars(select(CampaignAddon.campaign_id).where(CampaignAddon.key == KEY)))
    shared: dict[int, bool] = {}
    for s in db.scalars(select(Scene)):
        shared[s.campaign_id] = shared.get(s.campaign_id, False) or bool(s.player_ids)
    n = 0
    for cid, to_players in shared.items():
        if cid not in have:
            db.add(CampaignAddon(campaign_id=cid, key=KEY, enabled=True, visible_to_players=to_players, settings={}))
            n += 1
    if n:
        db.commit()
    return n


# ---- Spaces and sides ----------------------------------------------------------------------------------------


def size_name(t: Token) -> str:
    c = t.creature
    if isinstance(c, NPC) and c.statblock_key:
        sb = catalog.creatures().get(c.statblock_key) or {}
        return ((sb.get("size") or {}).get("key") or "medium").lower()
    # Player characters: SRD 5.2.1 species are Small or Medium, both one square (Creature Size and Space table).
    return "medium"


def token_size(t: Token) -> float:
    return t.size if t.size else grid.space_squares(size_name(t))


def space(t: Token) -> grid.Space:
    return grid.Space(t.x, t.y, token_size(t))


def scene_encounter(db: Session, s: Scene) -> Encounter | None:
    if s.encounter_id:
        return db.get(Encounter, s.encounter_id)
    return db.scalar(
        select(Encounter)
        .where(Encounter.campaign_id == s.campaign_id, Encounter.status == "active")
        .order_by(Encounter.id.desc())
    )


def _participants(e: Encounter | None) -> dict[int, Participant]:
    return {p.creature_id: p for p in e.participants} if e else {}


def _side(t: Token, part: Participant | None) -> str:
    if part is not None:
        return views.side_of(part)
    c = t.creature
    if c is None:
        return "neutral"
    return "friendly" if c.kind == "player" or (isinstance(c, NPC) and c.disposition == "friendly") else "enemy"


def _revealed(s: Scene) -> set[tuple[int, int]]:
    return {(int(c), int(r)) for c, r in (s.revealed or [])}


def _under_fog(s: Scene, t: Token, shown: set[tuple[int, int]]) -> bool:
    if not s.fog_on:
        return False
    x0, y0 = int(t.x // 1), int(t.y // 1)
    w = max(1, int(-(-token_size(t) // 1)))
    return not any((x, y) in shown for x in range(x0, x0 + w) for y in range(y0, y0 + w))


def _public_name(t: Token, part: Participant | None) -> str:
    c = t.creature
    if c is None:
        return t.name or "Marker"
    if isinstance(c, NPC) and not c.revealed and not (part is not None and part.visible_to_players):
        return "Unknown creature"
    return t.name or c.name


# ---- Views ---------------------------------------------------------------------------------------------------


def _image(db: Session, s: Scene, viewer: Viewer) -> dict[str, Any] | None:
    m = db.get(Map, s.map_id) if s.map_id else None
    if m is None:
        return None
    base = (
        f"/api/maps/{m.id}/image"
        if not isinstance(viewer, int)
        else f"/api/campaigns/{s.campaign_id}/as-player/{viewer}/scenes/{s.id}/image"
    )
    imgs = views.map_image_list(m, base)
    img = next((i for i in imgs if i["key"] == s.image_key), imgs[0] if imgs else None)
    if img is None:
        return None
    url = img["url"] if not isinstance(viewer, int) else f"{base}?v={img['url'].rsplit('v=', 1)[-1]}"
    return {"url": url, "width": img["width"], "height": img["height"], "map_id": m.id, "map_name": m.name}


def scene_image_key(db: Session, s: Scene) -> tuple[Map, str] | None:
    m = db.get(Map, s.map_id) if s.map_id else None
    if m is None:
        return None
    from app.services.mappack import map_images

    keys = map_images(m)
    return m, (s.image_key if s.image_key in keys else next(iter(sorted(keys)), "base"))


def turn_view(e: Encounter | None, viewer: Viewer) -> dict[str, Any] | None:
    if e is None:
        return None
    order = views.ordered_participants(e)
    current = order[e.turn_index] if e.status == "active" and order and e.turn_index < len(order) else None
    starred = views.out_of_place_ids(e, order)
    dm = viewer == "dm"
    shown = [p for p in order if dm or p.visible_to_players or (isinstance(viewer, int) and p.creature_id == viewer)]
    out = []
    for p in shown:
        c = p.creature
        name = c.name
        if not dm and isinstance(c, NPC) and not c.revealed and not p.visible_to_players:
            name = "Unknown creature"
        row = {
            "participant_id": p.id,
            "creature_id": c.id,
            "name": name,
            "kind": c.kind,
            "initiative": p.initiative,
            "side": views.side_of(p),
            "out_of_place": p.id in starred,
            "is_current": current is not None and p.id == current.id,
            "is_me": isinstance(viewer, int) and c.id == viewer,
        }
        if dm:
            row["visible_to_players"] = p.visible_to_players
        out.append(row)
    return {
        "encounter_id": e.id,
        "name": e.name,
        "status": e.status,
        "round": e.round,
        "order": out,
        "current_hidden": current is not None and current not in shown,
    }


def token_view(s: Scene, t: Token, viewer: Viewer, part: Participant | None, current_cid: int | None) -> dict:
    c = t.creature
    is_player = c is not None and c.kind == "player"
    hp = c.current_hp if c is not None else 0
    d: dict[str, Any] = {
        "id": t.id,
        "creature_id": t.creature_id,
        "name": t.name or (c.name if c else "Marker") if viewer == "dm" else _public_name(t, part),
        "kind": c.kind if c is not None else "marker",
        "x": t.x,
        "y": t.y,
        "size": token_size(t),
        "side": _side(t, part),
        "bloodied": c is not None and grid.is_bloodied(hp, c.max_hp),
        "dead": c is not None and grid.is_dead(is_player, hp, t.dead),
        "is_current": c is not None and current_cid == c.id,
        "is_me": isinstance(viewer, int) and t.creature_id == viewer,
    }
    if viewer == "dm":
        d["hidden"] = t.hidden
        d["dead_override"] = t.dead
        d["size_override"] = t.size
        if c is not None:
            d.update(current_hp=c.current_hp, max_hp=c.max_hp, temp_hp=c.temp_hp, armor_class=c.armor_class)
            d["conditions"] = list(c.conditions or [])
    elif d["is_me"] and c is not None:
        d.update(current_hp=c.current_hp, max_hp=c.max_hp, temp_hp=c.temp_hp)
        d["conditions"] = list(c.conditions or [])
    return d


def visible_tokens(s: Scene, viewer: Viewer) -> list[Token]:
    if viewer == "dm":
        return list(s.tokens)
    shown = _revealed(s)
    return [
        t
        for t in s.tokens
        if (isinstance(viewer, int) and t.creature_id == viewer) or (not t.hidden and not _under_fog(s, t, shown))
    ]


def scene_view(db: Session, s: Scene, viewer: Viewer) -> dict[str, Any]:
    e = scene_encounter(db, s)
    parts = _participants(e)
    turn = turn_view(e, viewer)
    current = next((o["creature_id"] for o in (turn or {}).get("order", []) if o["is_current"]), None)
    rules = catalog.grid_rules()
    d: dict[str, Any] = {
        "id": s.id,
        "campaign_id": s.campaign_id,
        "name": s.name,
        "image": _image(db, s, viewer),
        "grid": {"px": s.grid_px, "x": s.grid_x, "y": s.grid_y, "show": s.show_grid, "feet": rules.feet_per_square},
        "fog_on": s.fog_on,
        "revealed": [list(x) for x in sorted(_revealed(s))],
        "tokens": [
            token_view(s, t, viewer, parts.get(t.creature_id or -1), current) for t in visible_tokens(s, viewer)
        ],
        "turn": turn,
    }
    if viewer == "dm":
        d.update(
            map_id=s.map_id, image_key=s.image_key, encounter_id=s.encounter_id, player_ids=list(s.player_ids or [])
        )
    return d


def scene_summary(s: Scene, viewer: Viewer) -> dict[str, Any]:
    d = {"id": s.id, "name": s.name}
    if viewer == "dm":
        d.update(map_id=s.map_id, player_ids=list(s.player_ids or []), tokens=len(s.tokens))
    return d


# ---- Attack and spell ranges ---------------------------------------------------------------------------------

_REACH_RE = re.compile(r"reach (\d+) ft", re.I)
_RANGE_RE = re.compile(r"range (\d+)(?:/(\d+))? ft", re.I)


def _option(name: str, kind: str, normal: int | None, long: int | None = None, text: str = "") -> dict[str, Any]:
    return {"name": name, "kind": kind, "normal_ft": normal, "long_ft": long, "text": text}


def _weapon_by_name(name: str) -> dict[str, Any] | None:
    base = re.sub(r"\s*[(+].*$", "", name).strip().lower()
    return next((w for w in catalog.weapons().values() if w["name"].lower() == base), None)


def _weapon_options(label: str, w: dict[str, Any]) -> list[dict[str, Any]]:
    rules = catalog.grid_rules()
    props = {p["property"]["name"] for p in w.get("properties", [])}
    out = []
    # SRD 5.2.1 › Weapons: Ammunition weapons are ranged (range and long range in the weapon table).
    if "Ammunition" in props and w.get("range"):
        return [_option(label, "weapon", int(w["range"]), int(w.get("long_range") or 0) or None)]
    # SRD 5.2.1 › Melee Attacks › Reach: 5 feet; the Reach property adds 5 feet.
    reach = rules.base_reach_feet + (rules.reach_property_feet if "Reach" in props else 0)
    out.append(_option(label, "weapon", reach, text="reach"))
    if "Thrown" in props and w.get("range"):
        out.append(_option(f"{label} (thrown)", "weapon", int(w["range"]), int(w.get("long_range") or 0) or None))
    return out


def _from_text(label: str, kind: str, text: str) -> dict[str, Any] | None:
    if m := _RANGE_RE.search(text):
        return _option(label, kind, int(m.group(1)), int(m.group(2)) if m.group(2) else None)
    if m := _REACH_RE.search(text):
        return _option(label, kind, int(m.group(1)), text="reach")
    return None


def attack_options(c) -> list[dict[str, Any]]:
    """Attacks and spells with a range in feet (normal and long), for the range overlay."""
    out: list[dict[str, Any]] = []
    if isinstance(c, NPC) and c.statblock_key:
        sb = catalog.creatures().get(c.statblock_key) or {}
        for a in sb.get("actions") or []:
            for atk in a.get("attacks") or []:
                if atk.get("range"):
                    out.append(_option(a["name"], "action", int(atk["range"]), int(atk.get("long_range") or 0) or None))
                elif atk.get("reach"):
                    out.append(_option(a["name"], "action", int(atk["reach"]), text="reach"))
    elif isinstance(c, NPC):
        for a in c.actions or []:
            if o := _from_text(a.get("name", "Action"), "action", a.get("desc", "")):
                out.append(o)
    for a in c.attacks or []:
        w = _weapon_by_name(a.get("name", ""))
        if w is not None:
            out += _weapon_options(a["name"], w)
        elif o := _from_text(a.get("name", "Attack"), "weapon", a.get("notes", "")):
            out.append(o)
    if isinstance(c, Player):
        spells = catalog.spells()
        for sp in c.spells or []:
            data = spells.get(sp.get("srd_key") or "")
            if not data:
                continue
            rng = data.get("range")
            text = data.get("range_text") or ""
            out.append(_option(sp.get("name") or data["name"], "spell", int(rng) if rng else None, text=text))
    return out


def reach(db: Session, s: Scene, t: Token, viewer: Viewer) -> dict[str, Any]:
    """Each attack or spell of the token's creature, with the creatures (visible to the viewer) within its normal
    and long range: SRD 5.2.1 › Playing on a Grid › Ranges (grid.distance_squares)."""
    if t.creature is None:
        return {"options": []}
    others = [o for o in visible_tokens(s, viewer) if o.id != t.id]
    me = space(t)
    dist = {o.id: grid.feet(grid.distance_squares(me, space(o))) for o in others}
    options = []
    for opt in attack_options(t.creature):
        n, lg = opt["normal_ft"], opt["long_ft"]
        options.append(
            {
                **opt,
                "normal_squares": grid.squares_for(n) if n else None,
                "long_squares": grid.squares_for(lg) if lg else None,
                "in_normal": [i for i, d in dist.items() if n and d <= n],
                "in_long": [i for i, d in dist.items() if lg and n and n < d <= lg],
            }
        )
    return {"options": options, "distances": dist}
