"""Virtual tabletop endpoints: scenes (a map, grid, fog of war and tokens) for the DM, and the scenes a player may
view. Every route checks campaign membership through the router-level `require_dm` / `require_player_view`.

The tabletop is the Battle map add-on: every route also needs it switched on in the campaign (players: and
"Enable for Players" ticked), else 404."""

from __future__ import annotations

import math
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import schemas as S
from app.api.deps import campaign_or_404, get_or_404
from app.api.dm import commit, serve_map_image
from app.auth.deps import campaign_of_request, require_dm, require_player_view
from app.db import get_session
from app.domain import grid
from app.models import Creature, Encounter, Map, Player, Scene, Token
from app.services import addons, tabletop

DB = Depends(get_session)


def _addon_on_for_dm(request: Request, db: Session = DB) -> None:
    cid = campaign_of_request(request, db)
    if cid is not None:
        addons.enabled_addon(db, cid, tabletop.KEY)


def _addon_on_for_player(cid: int, db: Session = DB) -> None:
    addons.enabled_addon(db, cid, tabletop.KEY, for_player=True)


dm_router = APIRouter(prefix="/api", dependencies=[Depends(require_dm), Depends(_addon_on_for_dm)])
player_router = APIRouter(
    prefix="/api/campaigns/{cid}/as-player/{pid}",
    dependencies=[Depends(require_player_view), Depends(_addon_on_for_player)],
)

MAX_TOKENS = 300


def _check_refs(db: Session, cid: int, data: dict[str, Any]) -> None:
    if data.get("map_id") is not None:
        get_or_404(db, Map, data["map_id"], cid)
    if data.get("encounter_id") is not None:
        get_or_404(db, Encounter, data["encounter_id"], cid)
    for pid in data.get("player_ids") or []:
        p = db.get(Player, pid)
        if p is None or p.campaign_id != cid:
            raise HTTPException(422, f"Player {pid} is not in this campaign")


def _measure(body: S.Measure) -> dict[str, int]:
    squares = grid.measure_squares(body.x0, body.y0, body.x1, body.y1)
    return {"squares": squares, "feet": grid.feet(squares)}


# ---- DM ------------------------------------------------------------------------------------------------------


@dm_router.get("/campaigns/{cid}/scenes")
def list_scenes(cid: int, db: Session = DB):
    campaign_or_404(db, cid)
    scenes = db.scalars(select(Scene).where(Scene.campaign_id == cid).order_by(Scene.id))
    return [tabletop.scene_summary(s, "dm") for s in scenes]


@dm_router.post("/campaigns/{cid}/scenes", status_code=201)
def create_scene(cid: int, body: S.SceneIn, db: Session = DB):
    campaign_or_404(db, cid)
    data = body.model_dump()
    data["player_ids"] = sorted(set(data["player_ids"]))
    _check_refs(db, cid, data)
    s = Scene(campaign_id=cid, revealed=[], **data)
    db.add(s)
    commit(db)
    return tabletop.scene_view(db, s, "dm")


@dm_router.get("/scenes/{id}")
def get_scene(id: int, db: Session = DB):
    return tabletop.scene_view(db, get_or_404(db, Scene, id), "dm")


@dm_router.get("/scenes/{id}/present")
def present_scene(id: int, db: Session = DB):
    """The scene as every player sees it (fog, no hidden tokens, no DM numbers): for a screen the table watches."""
    return tabletop.scene_view(db, get_or_404(db, Scene, id), "present")


@dm_router.patch("/scenes/{id}")
def patch_scene(id: int, body: S.ScenePatch, db: Session = DB):
    s = get_or_404(db, Scene, id)
    data = body.model_dump(exclude_unset=True)
    for k in ("name", "image_key", "grid_px", "grid_x", "grid_y", "show_grid", "fog_on", "player_ids"):
        if k in data and data[k] is None:
            del data[k]
    if "player_ids" in data:
        data["player_ids"] = sorted(set(data["player_ids"]))
    _check_refs(db, s.campaign_id, data)
    for k, v in data.items():
        setattr(s, k, v)
    commit(db)
    return tabletop.scene_view(db, s, "dm")


@dm_router.delete("/scenes/{id}", status_code=204)
def delete_scene(id: int, db: Session = DB):
    db.delete(get_or_404(db, Scene, id))
    commit(db)


@dm_router.patch("/scenes/{id}/fog")
def edit_fog(id: int, body: S.FogEdit, db: Session = DB):
    s = get_or_404(db, Scene, id)
    if body.all == "hide":
        cells: set[tuple[int, int]] = set()
    elif body.all == "reveal":
        cols, rows = _grid_size(db, s)
        cells = {(c, r) for c in range(-1, cols + 1) for r in range(-1, rows + 1)}
        # Tokens placed beyond the image edge are revealed too.
        for t in s.tokens:
            w = max(1, math.ceil(tabletop.token_size(t)))
            cells |= {(math.floor(t.x) + i, math.floor(t.y) + j) for i in range(w) for j in range(w)}
    else:
        cells = {(int(c), int(r)) for c, r in (s.revealed or [])}
    cells |= {(int(c), int(r)) for c, r in body.reveal}
    cells -= {(int(c), int(r)) for c, r in body.hide}
    if len(cells) > 200_000:
        raise HTTPException(422, "Too many squares")
    s.revealed = [list(x) for x in sorted(cells)]
    commit(db)
    return tabletop.scene_view(db, s, "dm")


def _grid_size(db: Session, s: Scene) -> tuple[int, int]:
    m = db.get(Map, s.map_id) if s.map_id else None
    w = (m.image_width if m else None) or 0
    h = (m.image_height if m else None) or 0
    hit = tabletop.scene_image_key(db, s)
    if hit:
        from app.services.mappack import map_images

        spec = map_images(hit[0]).get(hit[1]) or {}
        w, h = spec.get("width") or w, spec.get("height") or h
    if not w or not h:
        return 40, 30
    return int((w - s.grid_x) // s.grid_px) + 1, int((h - s.grid_y) // s.grid_px) + 1


@dm_router.post("/scenes/{id}/tokens", status_code=201)
def add_token(id: int, body: S.TokenIn, db: Session = DB):
    s = get_or_404(db, Scene, id)
    if len(s.tokens) >= MAX_TOKENS:
        raise HTTPException(422, f"At most {MAX_TOKENS} tokens per scene")
    if body.creature_id is not None:
        get_or_404(db, Creature, body.creature_id, s.campaign_id)
        if any(t.creature_id == body.creature_id for t in s.tokens):
            raise HTTPException(409, "That creature is already on this scene")
    elif not body.name.strip():
        raise HTTPException(422, "Give the marker a name")
    s.tokens.append(Token(**body.model_dump()))
    commit(db)
    return tabletop.scene_view(db, s, "dm")


@dm_router.post("/scenes/{id}/tokens/from-encounter")
def tokens_from_encounter(id: int, db: Session = DB):
    """Put every combatant of the scene's encounter that is not on the map yet along the top-left edge."""
    s = get_or_404(db, Scene, id)
    e = tabletop.scene_encounter(db, s)
    if e is None:
        raise HTTPException(409, "No encounter for this scene: choose one in the scene settings")
    on = {t.creature_id for t in s.tokens}
    n = 0
    for p in e.participants:
        if p.creature_id in on or len(s.tokens) >= MAX_TOKENS:
            continue
        side = 0 if p.creature.kind == "player" else 1
        s.tokens.append(Token(creature_id=p.creature_id, x=n % 8, y=side * 2 + n // 8 * 4, hidden=False))
        n += 1
    commit(db)
    return tabletop.scene_view(db, s, "dm")


@dm_router.patch("/tokens/{id}")
def patch_token(id: int, body: S.TokenPatch, db: Session = DB):
    t = get_or_404(db, Token, id)
    data = body.model_dump(exclude_unset=True)
    for k, v in data.items():
        if v is None and k not in ("dead", "size"):
            continue
        setattr(t, k, v)
    commit(db)
    return tabletop.scene_view(db, t.scene, "dm")


@dm_router.delete("/tokens/{id}")
def delete_token(id: int, db: Session = DB):
    t = get_or_404(db, Token, id)
    s = t.scene
    s.tokens.remove(t)
    commit(db)
    return tabletop.scene_view(db, s, "dm")


@dm_router.get("/tokens/{id}/reach")
def token_reach(id: int, db: Session = DB):
    t = get_or_404(db, Token, id)
    return tabletop.reach(db, t.scene, t, "dm")


@dm_router.post("/scenes/{id}/measure")
def measure(id: int, body: S.Measure, db: Session = DB):
    get_or_404(db, Scene, id)
    return _measure(body)


# ---- Player --------------------------------------------------------------------------------------------------


def _player_scene(db: Session, cid: int, pid: int, sid: int) -> Scene:
    s = db.get(Scene, sid)
    if s is None or s.campaign_id != cid or pid not in (s.player_ids or []):
        raise HTTPException(404, "Not found")
    return s


@player_router.get("/scenes")
def my_scenes(cid: int, pid: int, db: Session = DB):
    scenes = db.scalars(select(Scene).where(Scene.campaign_id == cid).order_by(Scene.id))
    return [tabletop.scene_summary(s, pid) for s in scenes if pid in (s.player_ids or [])]


@player_router.get("/scenes/{sid}")
def my_scene(cid: int, pid: int, sid: int, db: Session = DB):
    return tabletop.scene_view(db, _player_scene(db, cid, pid, sid), pid)


@player_router.get("/scenes/{sid}/image")
def my_scene_image(cid: int, pid: int, sid: int, db: Session = DB):
    hit = tabletop.scene_image_key(db, _player_scene(db, cid, pid, sid))
    if hit is None:
        raise HTTPException(404, "No image")
    return serve_map_image(*hit)


def _my_token(s: Scene, pid: int, tid: int) -> Token:
    t = next((t for t in s.tokens if t.id == tid), None)
    if t is None or t.creature_id != pid:
        raise HTTPException(403, "You can only move your own token")
    return t


@player_router.patch("/scenes/{sid}/tokens/{tid}")
def move_my_token(cid: int, pid: int, sid: int, tid: int, body: S.TokenMove, db: Session = DB):
    s = _player_scene(db, cid, pid, sid)
    t = _my_token(s, pid, tid)
    t.x, t.y = body.x, body.y
    commit(db)
    return tabletop.scene_view(db, s, pid)


@player_router.get("/scenes/{sid}/tokens/{tid}/reach")
def my_reach(cid: int, pid: int, sid: int, tid: int, db: Session = DB):
    s = _player_scene(db, cid, pid, sid)
    return tabletop.reach(db, s, _my_token(s, pid, tid), pid)


@player_router.post("/scenes/{sid}/measure")
def my_measure(cid: int, pid: int, sid: int, body: S.Measure, db: Session = DB):
    _player_scene(db, cid, pid, sid)
    return _measure(body)
