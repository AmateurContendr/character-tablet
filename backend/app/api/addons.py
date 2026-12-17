"""Add-on endpoints: the DM's Add-ons page (switch add-ons on/off), the shard tracker, item commissions and Loot
Drops.

`dm_router` needs the DM of the campaign; `player_router` needs that player's membership (or the DM previewing).
Player responses are built from whitelisted fields only: no DM notes on other players' orders, no images of pieces
the party hasn't found.
"""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import schemas as S
from app.api.deps import campaign_or_404
from app.auth.deps import require_dm, require_player_view
from app.db import get_session
from app.domain import commission as rules
from app.models import CampaignAddon, Commission, Container, Item, LootDrop, Membership, Player
from app.services import addons, lootdrops, mappack, money, notify, tabletfiles

dm_router = APIRouter(prefix="/api/campaigns/{cid}", dependencies=[Depends(require_dm)])
player_router = APIRouter(prefix="/api/campaigns/{cid}/as-player/{pid}", dependencies=[Depends(require_player_view)])
DB = Depends(get_session)

TRACKER = "shard-tracker"
COMMISSION = "item-commission"


def _commit(db: Session) -> None:
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise


def _now() -> datetime:
    return datetime.now(UTC)


class AddonPatch(BaseModel):
    enabled: bool | None = None
    visible_to_players: bool | None = None
    title: str | None = Field(default=None, max_length=120)


class FoundIn(BaseModel):
    found: bool
    # Where a found shard is (a container id: a character's inventory, a chest...). Needed when it is first found;
    # given later, the shard's item moves there.
    container_id: int | None = None
    weight: float | None = Field(default=None, ge=addons.SHARD_MIN_LB, le=addons.SHARD_MAX_LB)


class WeightIn(BaseModel):
    weight: float = Field(ge=addons.SHARD_MIN_LB, le=addons.SHARD_MAX_LB)


class ScrambledIn(BaseModel):
    scrambled: bool


class OrderIn(BaseModel):
    picks: dict[str, list[str]] = Field(default_factory=dict)
    note: str = Field(default="", max_length=2000)


class DmOrderIn(OrderIn):
    for_player_id: int | None = None


class DecisionIn(BaseModel):
    charge: bool = True
    dm_note: str = Field(default="", max_length=2000)


class NameIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)


# ---- Shared helpers ------------------------------------------------------------------------------------------


def _dm_user_ids(db: Session, cid: int) -> list[int]:
    return list(db.scalars(select(Membership.user_id).where(Membership.campaign_id == cid, Membership.role == "dm")))


def _player(db: Session, cid: int, pid: int) -> Player:
    p = db.get(Player, pid)
    if p is None or p.campaign_id != cid:
        raise HTTPException(404, "Player not found")
    return p


def _serve(name: str) -> FileResponse:
    path = addons.image_file(name)
    if path is None:
        raise HTTPException(404, "No image")
    media = mappack.IMAGE_MEDIA.get(path.suffix.lstrip("."), "application/octet-stream")
    headers = {"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=31536000, immutable"}
    return FileResponse(path, media_type=media, headers=headers)


def _menu(a: CampaignAddon) -> dict[str, Any]:
    menu = addons.effective_menu(a.settings or {})
    if not menu:
        raise HTTPException(409, "No commission menu yet: the DM uploads one on the Item commissions page")
    return menu


def _value_of(db: Session, cid: int, abbr: str) -> int:
    cur = money.currencies(db, cid).get(abbr)
    if cur is None:
        raise HTTPException(422, f"The menu prices things in {abbr!r}, which this campaign has no currency for")
    return cur.value_in_copper


def _quote(db: Session, cid: int, menu: dict[str, Any], picks: dict[str, list[str]], strict: bool) -> dict[str, Any]:
    try:
        order = rules.build_order(menu, picks, strict=strict)
    except rules.OrderError as e:
        raise HTTPException(422, str(e)) from e
    value = _value_of(db, cid, menu.get("currency") or "gp")
    lines = [
        {
            "step": ln.step,
            "step_title": ln.step_title,
            "option_id": ln.option["id"],
            "name": ln.option["name"],
            "group": ln.option.get("group", ""),
            "details": ln.option.get("details", ""),
            "properties": ln.option.get("properties", ""),
            "effect": ln.option.get("effect", ""),
            "rarity": ln.option.get("rarity", ""),
            "cost": ln.option.get("cost", 0),
            "days": ln.option.get("days", 0),
            "attunement": bool(ln.option.get("attunement")),
            "warnings": ln.warnings,
        }
        for ln in order.lines
    ]
    return {
        "lines": lines,
        "currency": menu.get("currency") or "gp",
        "total_cost": order.total_cost,
        "total_cp": rules.to_copper(order.total_cost, value),
        "total_days": order.total_days,
        "rarity": order.rarity,
        "requires_attunement": order.requires_attunement,
        "item_type": order.item_type,
        "warnings": order.warnings,
    }


def _new_commission(db, cid, quote, note, requested_by, for_player, status) -> Commission:
    c = Commission(
        campaign_id=cid,
        requested_by_id=requested_by,
        for_player_id=for_player,
        selections=quote["lines"],
        note=note.strip(),
        total_cp=quote["total_cp"],
        total_days=quote["total_days"],
        rarity=quote["rarity"],
        requires_attunement=quote["requires_attunement"],
        status=status,
        decided_at=_now() if status == "approved" else None,
    )
    # The base item's type rides on the first line, so the finished Item gets it.
    c.selections = [{**ln, "item_type": quote["item_type"]} if i == 0 else ln for i, ln in enumerate(quote["lines"])]
    db.add(c)
    db.flush()
    return c


def _names(db: Session, ids: set[int | None]) -> dict[int, str]:
    return {i: p.name for i in ids if i and (p := db.get(Player, i))}


def commission_out(c: Commission, names: dict[int, str], dm: bool, currency: str, value: int) -> dict[str, Any]:
    d = {
        "id": c.id,
        "status": c.status,
        "requested_by_id": c.requested_by_id,
        "requested_by": names.get(c.requested_by_id or 0, "") if c.requested_by_id else "DM",
        "for_player_id": c.for_player_id,
        "for_player": names.get(c.for_player_id or 0, "") if c.for_player_id else "The party",
        "lines": c.selections,
        "note": c.note,
        "total_cp": c.total_cp,
        "total_cost": c.total_cp / value if value else 0,
        "currency": currency,
        "total_days": c.total_days,
        "rarity": c.rarity,
        "requires_attunement": c.requires_attunement,
        "dm_note": c.dm_note,
        "charged": c.charged,
        "item_id": c.item_id,
        "item_name": c.item_name,
        "created_at": c.created_at.isoformat() if c.created_at else None,
        "decided_at": c.decided_at.isoformat() if c.decided_at else None,
        "completed_at": c.completed_at.isoformat() if c.completed_at else None,
    }
    if not dm:
        # Players see only their own orders; warnings about exceptions are for the DM.
        d["lines"] = [{k: v for k, v in ln.items() if k != "warnings"} for ln in c.selections]
    return d


def _commission(db: Session, cid: int, coid: int) -> Commission:
    c = db.get(Commission, coid)
    if c is None or c.campaign_id != cid:
        raise HTTPException(404, "Commission not found")
    return c


def _commission_view(db: Session, cid: int, a: CampaignAddon, rows: list[Commission], dm: bool) -> dict[str, Any]:
    menu = addons.effective_menu(a.settings or {})
    currency = (menu or {}).get("currency") or "gp"
    cur = money.currencies(db, cid).get(currency)
    value = cur.value_in_copper if cur else 0
    names = _names(db, {r.requested_by_id for r in rows} | {r.for_player_id for r in rows})
    return {
        "title": (a.settings or {}).get("title") or (menu or {}).get("title") or "Item commissions",
        "menu": menu,
        "builtin_menu": "menu" not in (a.settings or {}),
        "commissions": [commission_out(r, names, dm, currency, value) for r in rows],
    }


def _complete(db: Session, cid: int, c: Commission, name: str) -> Item:
    if c.status != "approved":
        raise HTTPException(409, "Only an approved commission can be named and added to an inventory")
    desc, magic = rules.describe(c.selections, c.note)
    base = c.selections[0] if c.selections else {}
    item = Item(
        campaign_id=cid,
        name=name.strip(),
        type=str(base.get("item_type") or "gear")[:80],
        quantity=1,
        value_cp=c.total_cp,
        rarity=c.rarity,
        description=desc,
        magic_properties=magic,
        requires_attunement=c.requires_attunement,
        source="custom",
    )
    db.add(item)
    db.flush()
    holder = db.get(Player, c.for_player_id) if c.for_player_id else None
    target: Container = money.inventory_container(db, holder) if holder else money.party_fund(db, cid)
    money.move_item(db, cid, item, target.id, reason="Commissioned item")
    c.status, c.item_id, c.item_name, c.completed_at = "completed", item.id, item.name, _now()
    return item


# ---- DM: the Add-ons page ------------------------------------------------------------------------------------


@dm_router.get("/addons")
def list_addons(cid: int, db: Session = DB):
    campaign_or_404(db, cid)
    return addons.list_for_campaign(db, cid)


@dm_router.patch("/addons/{key}")
def patch_addon(cid: int, key: str, body: AddonPatch, db: Session = DB):
    campaign_or_404(db, cid)
    entry = addons.catalog_entry(key)
    a = addons.get_addon(db, cid, key)
    if body.enabled and not (a and a.enabled) and not addons.is_unlocked(db, cid, key):
        raise HTTPException(409, f"{entry['name']} comes with a content pack: add a pack that includes it first")
    if a is None:
        # New add-ons start off for players: the DM sets one up, then ticks "Enable for Players".
        a = CampaignAddon(campaign_id=cid, key=key, enabled=False, visible_to_players=False, settings={})
        db.add(a)
    was_open = bool(a.enabled and a.visible_to_players)
    if body.enabled is not None:
        a.enabled = body.enabled
    if body.visible_to_players is not None:
        a.visible_to_players = body.visible_to_players
    if body.title is not None:
        addons.set_settings(a, title=body.title.strip())
    if not was_open and a.enabled and a.visible_to_players and entry["for_players"]:
        # It appears in each player's menu by itself; tell them it is there.
        title = (a.settings or {}).get("title") or entry["name"]
        pids = list(db.scalars(select(Player.id).where(Player.campaign_id == cid)))
        notify.to_players(db, cid, pids, "addon", f"The DM enabled the {title} add-on for you.", f"addons/{key}")
    _commit(db)
    return addons.addon_out(entry, a, addons.is_unlocked(db, cid, key))


# ---- DM: shard tracker ---------------------------------------------------------------------------------------


def _tracker_base(cid: int) -> str:
    return f"/api/campaigns/{cid}/addons/{TRACKER}/images"


@dm_router.get(f"/addons/{TRACKER}")
def dm_tracker(cid: int, db: Session = DB):
    a = addons.enabled_addon(db, cid, TRACKER)
    out = addons.tracker_out(a, _tracker_base(cid), for_player=False, db=db)
    out["places"] = [{k: x[k] for k in ("container_id", "label", "player")} for x in addons.shard_places(db, cid)]
    db.commit()  # shard_places makes missing character inventories
    return out


def _tracker_reply(db: Session, cid: int, a: CampaignAddon) -> dict[str, Any]:
    _commit(db)
    return dm_tracker(cid, db)


def _place(db: Session, cid: int, container_id: int | None) -> Container:
    c = db.get(Container, container_id) if container_id else None
    if c is None or c.campaign_id != cid or c.type == "shop":
        raise HTTPException(422, "Choose where the shard is: a character's inventory or a container such as a chest")
    return c


def _shard_item_name(a: CampaignAddon, piece: dict[str, Any]) -> str:
    return f"Obelisk shard ({piece['label']})" if (a.settings or {}).get("builtin", True) else piece["label"]


@dm_router.put(f"/addons/{TRACKER}/pieces/{{piece}}")
def set_piece(cid: int, piece: str, body: FoundIn, db: Session = DB):
    """Mark a shard found (it becomes an item, of its weight, in the container chosen) or lost (the item leaves
    play). Both are written to the ledger."""
    a = addons.enabled_addon(db, cid, TRACKER)
    s = addons.tracker_settings(a)
    pieces = {p["id"]: p for p in s.get("pieces") or []}
    if piece not in pieces:
        raise HTTPException(404, "No such piece")
    found = [i for i in addons.effective_found(db, a) if i in pieces]
    was = piece in found
    if body.weight is not None:
        addons.set_shard(a, piece, weight=body.weight)
    it = addons.shard_item(db, a, piece)
    if body.found:
        if it is None:
            box = _place(db, cid, body.container_id)
            it = Item(
                campaign_id=cid,
                name=_shard_item_name(a, pieces[piece]),
                type=addons.SHARD_ITEM_TYPE,
                quantity=1,
                weight=addons.shard_weight(a, piece),
                description="A piece of the broken obelisk. Kept on the Shard tracker.",
                container_id=box.id,
                source="custom",
            )
            db.add(it)
            db.flush()
            from app.api.dm import _log_item_arrival

            _log_item_arrival(db, it, "Shard found")
            addons.set_shard(a, piece, item_id=it.id)
        elif body.container_id and body.container_id != it.container_id:
            money.move_item(db, cid, it, _place(db, cid, body.container_id).id, reason="Shard moved")
        if not was:
            found.append(piece)
    else:
        if it is not None:
            money.use_up_item(db, cid, it, 1, reason="Shard lost")
        addons.set_shard(a, piece, item_id=None)
        if was:
            found.remove(piece)
    if it is not None and body.found:
        it.weight = addons.shard_weight(a, piece)
    addons.set_settings(a, found=found)
    if was != body.found and a.visible_to_players:
        title = s.get("title") or "Shard tracker"
        verb = "recovered" if body.found else "lost"
        pids = list(db.scalars(select(Player.id).where(Player.campaign_id == cid)))
        if s.get("scrambled"):
            text = f"{title}: the party {verb} a shard ({len(found)} found)."
        else:
            text = f"{title}: the party {verb} {pieces[piece]['label']} ({len(found)} of {len(pieces)})."
        notify.to_players(db, cid, pids, "addon", text, f"addons/{TRACKER}")
    return _tracker_reply(db, cid, a)


@dm_router.put(f"/addons/{TRACKER}/pieces/{{piece}}/weight")
def set_piece_weight(cid: int, piece: str, body: WeightIn, db: Session = DB):
    """A shard's weight (20 to 40 lb). The DM sets it; the app doesn't roll it."""
    a = addons.enabled_addon(db, cid, TRACKER)
    if piece not in {p["id"] for p in addons.tracker_settings(a).get("pieces") or []}:
        raise HTTPException(404, "No such piece")
    addons.set_shard(a, piece, weight=body.weight)
    it = addons.shard_item(db, a, piece)
    if it is not None:
        it.weight = body.weight
    return _tracker_reply(db, cid, a)


@dm_router.put(f"/addons/{TRACKER}/scrambled")
def set_scrambled(cid: int, body: ScrambledIn, db: Session = DB):
    """Scrambled: players see only the shards they hold, loose and unnumbered, with no total and no base."""
    a = addons.enabled_addon(db, cid, TRACKER)
    addons.set_settings(a, scrambled=body.scrambled)
    return _tracker_reply(db, cid, a)


@dm_router.get(f"/addons/{TRACKER}/images/{{piece}}")
def dm_tracker_image(cid: int, piece: str, db: Session = DB):
    a = addons.enabled_addon(db, cid, TRACKER)
    return _serve(addons.tracker_image_file(a, piece, for_player=False))


# ---- Currency add-on ----------------------------------------------------------------------------------------

CURRENCY = "currency"


def _currency_view(db: Session, cid: int, players: bool) -> dict[str, Any]:
    from app.services import views

    rows = sorted(money.currencies(db, cid).values(), key=lambda c: -c.value_in_copper)
    gp = money.currencies(db, cid).get("gp")
    out = []
    for c in rows:
        if players and not money.is_active(c):
            continue
        d = views.currency_out(c)
        if gp is not None:
            d["in_gp"] = f"{c.value_in_copper / gp.value_in_copper:.4f}".rstrip("0").rstrip(".")
        out.append(d)
    return {"currencies": out}


def _worth(db: Session, cid: int, amount: float, from_abbr: str) -> dict[str, Any]:
    try:
        return {"rows": money.worth(db, cid, amount, from_abbr)}
    except money.MoneyError as e:
        raise HTTPException(422, str(e)) from e


@dm_router.get(f"/addons/{CURRENCY}")
def dm_currency(cid: int, db: Session = DB):
    addons.enabled_addon(db, cid, CURRENCY)
    return _currency_view(db, cid, players=False)


@dm_router.get(f"/addons/{CURRENCY}/convert")
def dm_convert(cid: int, amount: float, from_abbr: str, db: Session = DB):
    addons.enabled_addon(db, cid, CURRENCY)
    return _worth(db, cid, amount, from_abbr)


# ---- DM: item commissions ------------------------------------------------------------------------------------


@dm_router.get(f"/addons/{COMMISSION}")
def dm_commissions(cid: int, db: Session = DB):
    a = addons.enabled_addon(db, cid, COMMISSION)
    rows = list(db.scalars(select(Commission).where(Commission.campaign_id == cid).order_by(Commission.id.desc())))
    return _commission_view(db, cid, a, rows, dm=True)


@dm_router.put(f"/addons/{COMMISSION}/menu")
async def upload_menu(cid: int, file: UploadFile = File(...), db: Session = DB):
    a = addons.enabled_addon(db, cid, COMMISSION)
    menu = addons.read_menu(await file.read(addons.MAX_MENU_BYTES + 1))
    _value_of(db, cid, menu.get("currency") or "gp")
    addons.set_settings(a, menu=menu)
    _commit(db)
    return {"title": menu.get("title") or "", "steps": len(menu["steps"])}


@dm_router.put(f"/addons/{COMMISSION}/menu/from-pack")
def menu_from_pack(cid: int, body: tabletfiles.FromPackIn, db: Session = DB):
    """Use a commission menu from a loaded content pack (replacing the current one)."""
    a = addons.enabled_addon(db, cid, COMMISSION)
    _, pack = tabletfiles.pack_source(body.pack)
    if not 0 <= body.index < len(pack.commission_menus):
        raise HTTPException(404, "That pack has no such commission menu")
    menu = addons.check_menu(pack.commission_menus[body.index].menu)
    _value_of(db, cid, menu.get("currency") or "gp")
    addons.set_settings(a, menu=menu)
    _commit(db)
    return {"title": menu.get("title") or "", "steps": len(menu["steps"])}


@dm_router.delete(f"/addons/{COMMISSION}/menu", status_code=204)
def delete_menu(cid: int, db: Session = DB):
    a = addons.enabled_addon(db, cid, COMMISSION)
    addons.set_settings(a, menu=None)
    _commit(db)


# ---- DM: editing the menu in the app -------------------------------------------------------------------------


class MenuMetaIn(BaseModel):
    title: str | None = Field(default=None, max_length=120)
    currency: str | None = Field(default=None, max_length=12)
    rules: list[str] | None = Field(default=None, max_length=50)
    rarities: list[str] | None = Field(default=None, max_length=20)


class StepIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    required: bool = False
    max: int = Field(default=1, ge=1, le=20)


class OptionIn(BaseModel):
    """An option as the DM edits it; the id is made from the name when it is new."""

    name: str = Field(min_length=1, max_length=120)
    group: str = Field(default="", max_length=120)
    cost: float = Field(default=0, ge=0, le=10_000_000)
    days: int = Field(default=0, ge=0, le=100_000)
    rarity: str = Field(default="", max_length=40)
    details: str = Field(default="", max_length=200)
    properties: str = Field(default="", max_length=300)
    effect: str = Field(default="", max_length=2000)
    restriction: str = Field(default="", max_length=200)
    requires_any: list[str] = Field(default_factory=list, max_length=20)
    excludes: list[str] = Field(default_factory=list, max_length=20)
    tags: list[str] = Field(default_factory=list, max_length=30)
    item_type: str = Field(default="", max_length=40)
    attunement: bool = False
    rarity_bonus: int = Field(default=0, ge=0, le=10)
    rarity_cap: str = Field(default="", max_length=40)


def _editable_menu(a: CampaignAddon) -> dict[str, Any]:
    import copy

    return copy.deepcopy(addons.effective_menu(a.settings or {}) or addons.blank_menu())


def _save_menu(db: Session, cid: int, a: CampaignAddon, menu: dict[str, Any]) -> dict[str, Any]:
    menu = addons.check_menu(menu)
    _value_of(db, cid, menu.get("currency") or "gp")
    addons.set_settings(a, menu=menu)
    _commit(db)
    return menu


def _step(menu: dict[str, Any], key: str) -> dict[str, Any]:
    for st in menu["steps"]:
        if st["key"] == key:
            return st
    raise HTTPException(404, "No such step")


def _clean_tags(xs: list[str]) -> list[str]:
    return list(dict.fromkeys(t.strip().lower() for t in xs if t.strip()))


def _option_data(body: OptionIn) -> dict[str, Any]:
    d = body.model_dump()
    for k in ("requires_any", "excludes", "tags"):
        d[k] = _clean_tags(d[k])
    return {k: (v.strip() if isinstance(v, str) else v) for k, v in d.items()}


@dm_router.post(f"/addons/{COMMISSION}/menu/blank")
def blank_menu(cid: int, db: Session = DB):
    """Start an empty menu to fill in by hand."""
    a = addons.enabled_addon(db, cid, COMMISSION)
    if addons.effective_menu(a.settings or {}):
        raise HTTPException(409, "There is already a menu: edit it, or remove it first")
    return _save_menu(db, cid, a, addons.blank_menu())


@dm_router.post(f"/addons/{COMMISSION}/menu/builtin")
def use_builtin_menu(cid: int, db: Session = DB):
    """Go back to the built-in menu (drops this campaign's edits)."""
    a = addons.enabled_addon(db, cid, COMMISSION)
    a.settings = {k: v for k, v in (a.settings or {}).items() if k != "menu"}
    _commit(db)
    return addons.effective_menu(a.settings)


@dm_router.get(f"/addons/{COMMISSION}/menu/download")
def download_menu(cid: int, db: Session = DB):
    a = addons.enabled_addon(db, cid, COMMISSION)
    menu = _menu(a)
    name = re.sub(r"[^A-Za-z0-9]+", "-", menu.get("title") or "commission-menu").strip("-").lower() or "commission-menu"
    headers = {"Content-Disposition": f'attachment; filename="{name}.json"'}
    return Response(json.dumps(menu, indent=1, ensure_ascii=False), media_type="application/json", headers=headers)


@dm_router.patch(f"/addons/{COMMISSION}/menu")
def edit_menu_meta(cid: int, body: MenuMetaIn, db: Session = DB):
    a = addons.enabled_addon(db, cid, COMMISSION)
    menu = _editable_menu(a)
    for k, v in body.model_dump(exclude_none=True).items():
        menu[k] = [x.strip() for x in v if x.strip()] if isinstance(v, list) else v.strip()
    return _save_menu(db, cid, a, menu)


@dm_router.post(f"/addons/{COMMISSION}/menu/steps", status_code=201)
def add_step(cid: int, body: StepIn, db: Session = DB):
    a = addons.enabled_addon(db, cid, COMMISSION)
    menu = _editable_menu(a)
    key = addons.new_id(body.title, {s["key"] for s in menu["steps"]})[:40]
    menu["steps"].append({**body.model_dump(), "key": key, "options": []})
    return _save_menu(db, cid, a, menu)


@dm_router.patch(f"/addons/{COMMISSION}/menu/steps/{{key}}")
def edit_step(cid: int, key: str, body: StepIn, db: Session = DB):
    a = addons.enabled_addon(db, cid, COMMISSION)
    menu = _editable_menu(a)
    _step(menu, key).update(body.model_dump())
    return _save_menu(db, cid, a, menu)


@dm_router.delete(f"/addons/{COMMISSION}/menu/steps/{{key}}")
def remove_step(cid: int, key: str, db: Session = DB):
    a = addons.enabled_addon(db, cid, COMMISSION)
    menu = _editable_menu(a)
    if menu["steps"] and menu["steps"][0]["key"] == key:
        raise HTTPException(422, "The first step (the base item) can't be removed")
    _step(menu, key)
    menu["steps"] = [s for s in menu["steps"] if s["key"] != key]
    return _save_menu(db, cid, a, menu)


@dm_router.post(f"/addons/{COMMISSION}/menu/steps/{{key}}/options", status_code=201)
def add_option(cid: int, key: str, body: OptionIn, db: Session = DB):
    a = addons.enabled_addon(db, cid, COMMISSION)
    menu = _editable_menu(a)
    st = _step(menu, key)
    oid = addons.new_id(body.name, {o["id"] for o in st["options"]})
    st["options"].append({"id": oid, **_option_data(body)})
    return _save_menu(db, cid, a, menu)


@dm_router.put(f"/addons/{COMMISSION}/menu/steps/{{key}}/options/{{oid}}")
def edit_option(cid: int, key: str, oid: str, body: OptionIn, db: Session = DB):
    a = addons.enabled_addon(db, cid, COMMISSION)
    menu = _editable_menu(a)
    st = _step(menu, key)
    for i, o in enumerate(st["options"]):
        if o["id"] == oid:
            st["options"][i] = {"id": oid, **_option_data(body)}
            return _save_menu(db, cid, a, menu)
    raise HTTPException(404, "No such option")


@dm_router.delete(f"/addons/{COMMISSION}/menu/steps/{{key}}/options/{{oid}}")
def remove_option(cid: int, key: str, oid: str, db: Session = DB):
    """Orders already made keep their copy of the option."""
    a = addons.enabled_addon(db, cid, COMMISSION)
    menu = _editable_menu(a)
    st = _step(menu, key)
    if not any(o["id"] == oid for o in st["options"]):
        raise HTTPException(404, "No such option")
    st["options"] = [o for o in st["options"] if o["id"] != oid]
    return _save_menu(db, cid, a, menu)


@dm_router.post(f"/addons/{COMMISSION}/quote")
def dm_quote(cid: int, body: OrderIn, db: Session = DB):
    a = addons.enabled_addon(db, cid, COMMISSION)
    return _quote(db, cid, _menu(a), body.picks, strict=False)


@dm_router.post("/commissions", status_code=201)
def dm_order(cid: int, body: DmOrderIn, db: Session = DB):
    """The DM's own commission (a reward, a shop's stock): approved from the start, never charged."""
    a = addons.enabled_addon(db, cid, COMMISSION)
    if body.for_player_id is not None:
        _player(db, cid, body.for_player_id)
    quote = _quote(db, cid, _menu(a), body.picks, strict=False)
    c = _new_commission(db, cid, quote, body.note, None, body.for_player_id, "approved")
    _commit(db)
    return {"id": c.id, "status": c.status}


@dm_router.post("/commissions/{coid}/approve")
def approve(cid: int, coid: int, body: DecisionIn, db: Session = DB):
    c = _commission(db, cid, coid)
    if c.status != "pending":
        raise HTTPException(409, "Only a pending commission can be approved")
    if body.charge and c.for_player_id and c.total_cp > 0:
        a = addons.enabled_addon(db, cid, COMMISSION)
        currency = (addons.effective_menu(a.settings or {}) or {}).get("currency") or "gp"
        value = _value_of(db, cid, currency)
        amounts = {currency: c.total_cp // value} if c.total_cp % value == 0 else {"cp": c.total_cp}
        try:
            money.transfer_coins(db, cid, f"creature:{c.for_player_id}", "world", amounts, reason="Item commission")
        except money.MoneyError as e:
            db.rollback()
            raise HTTPException(422, f"Can't charge: {e}") from e
        c.charged = True
    c.status, c.dm_note, c.decided_at = "approved", body.dm_note.strip(), _now()
    if c.requested_by_id:
        notify.to_players(
            db,
            cid,
            [c.requested_by_id],
            "addon",
            "The DM approved your item commission. Name it to receive it.",
            f"addons/{COMMISSION}",
        )
    _commit(db)
    return {"id": c.id, "status": c.status, "charged": c.charged}


@dm_router.post("/commissions/{coid}/reject")
def reject(cid: int, coid: int, body: DecisionIn, db: Session = DB):
    c = _commission(db, cid, coid)
    if c.status != "pending":
        raise HTTPException(409, "Only a pending commission can be rejected")
    c.status, c.dm_note, c.decided_at = "rejected", body.dm_note.strip(), _now()
    if c.requested_by_id:
        why = f" {c.dm_note}" if c.dm_note else ""
        notify.to_players(
            db,
            cid,
            [c.requested_by_id],
            "addon",
            f"The DM turned down your item commission.{why}",
            f"addons/{COMMISSION}",
        )
    _commit(db)
    return {"id": c.id, "status": c.status}


@dm_router.post("/commissions/{coid}/complete")
def dm_complete(cid: int, coid: int, body: NameIn, db: Session = DB):
    c = _commission(db, cid, coid)
    item = _complete(db, cid, c, body.name)
    _commit(db)
    return {"id": c.id, "status": c.status, "item_id": item.id}


@dm_router.delete("/commissions/{coid}", status_code=204)
def delete_commission(cid: int, coid: int, db: Session = DB):
    db.delete(_commission(db, cid, coid))
    _commit(db)


# ---- Player views --------------------------------------------------------------------------------------------


@player_router.get("/addons")
def player_addons(cid: int, pid: int, db: Session = DB):
    rows = db.scalars(
        select(CampaignAddon).where(
            CampaignAddon.campaign_id == cid,
            CampaignAddon.enabled.is_(True),
            CampaignAddon.visible_to_players.is_(True),
        )
    )
    by_key = {a.key: a for a in rows}
    out = []
    for e in addons.CATALOG:
        a = by_key.get(e["key"])
        if a and e["for_players"]:
            d = addons.addon_out(e, a)
            out.append({k: d[k] for k in ("key", "name", "title", "summary", "icon", "ready")})
    return out


@player_router.get(f"/addons/{TRACKER}")
def player_tracker(cid: int, pid: int, db: Session = DB):
    a = addons.enabled_addon(db, cid, TRACKER, for_player=True)
    base = f"/api/campaigns/{cid}/as-player/{pid}/addons/{TRACKER}/images"
    return addons.tracker_out(a, base, for_player=True, db=db)


@player_router.get(f"/addons/{TRACKER}/images/{{piece}}")
def player_tracker_image(cid: int, pid: int, piece: str, db: Session = DB):
    a = addons.enabled_addon(db, cid, TRACKER, for_player=True)
    return _serve(addons.tracker_image_file(a, piece, for_player=True, db=db))


@player_router.get(f"/addons/{CURRENCY}")
def player_currency(cid: int, pid: int, db: Session = DB):
    addons.enabled_addon(db, cid, CURRENCY, for_player=True)
    return _currency_view(db, cid, players=True)


@player_router.get(f"/addons/{CURRENCY}/convert")
def player_convert(cid: int, pid: int, amount: float, from_abbr: str, db: Session = DB):
    addons.enabled_addon(db, cid, CURRENCY, for_player=True)
    return _worth(db, cid, amount, from_abbr)


@player_router.get(f"/addons/{COMMISSION}")
def player_commissions(cid: int, pid: int, db: Session = DB):
    a = addons.enabled_addon(db, cid, COMMISSION, for_player=True)
    rows = list(
        db.scalars(
            select(Commission)
            .where(Commission.campaign_id == cid, Commission.for_player_id == pid)
            .order_by(Commission.id.desc())
        )
    )
    return _commission_view(db, cid, a, rows, dm=False)


@player_router.post(f"/addons/{COMMISSION}/quote")
def player_quote(cid: int, pid: int, body: OrderIn, db: Session = DB):
    a = addons.enabled_addon(db, cid, COMMISSION, for_player=True)
    q = _quote(db, cid, _menu(a), body.picks, strict=True)
    q["lines"] = [{k: v for k, v in ln.items() if k != "warnings"} for ln in q["lines"]]
    return q


@player_router.post("/commissions", status_code=201)
def player_order(cid: int, pid: int, body: OrderIn, request: Request, db: Session = DB):
    a = addons.enabled_addon(db, cid, COMMISSION, for_player=True)
    me = _player(db, cid, pid)
    quote = _quote(db, cid, _menu(a), body.picks, strict=True)
    c = _new_commission(db, cid, quote, body.note, pid, pid, "pending")
    me_user = getattr(request.state, "user", None)
    dms = [u for u in _dm_user_ids(db, cid) if not me_user or u != me_user.id]
    notify.to_users(
        db,
        dms,
        cid,
        "addon",
        f"{me.name} asked for an item commission ({quote['lines'][0]['name']}).",
        f"/c/{cid}/dm/addons/{COMMISSION}",
    )
    _commit(db)
    return {"id": c.id, "status": c.status}


@player_router.post("/commissions/{coid}/cancel")
def player_cancel(cid: int, pid: int, coid: int, db: Session = DB):
    c = _commission(db, cid, coid)
    if c.requested_by_id != pid:
        raise HTTPException(404, "Commission not found")
    if c.status != "pending":
        raise HTTPException(409, "Only a pending request can be cancelled")
    c.status = "cancelled"
    _commit(db)
    return {"id": c.id, "status": c.status}


@player_router.post("/commissions/{coid}/complete")
def player_complete(cid: int, pid: int, coid: int, body: NameIn, db: Session = DB):
    c = _commission(db, cid, coid)
    if c.for_player_id != pid:
        raise HTTPException(404, "Commission not found")
    item = _complete(db, cid, c, body.name)
    _commit(db)
    return {"id": c.id, "status": c.status, "item_id": item.id}


# ---- Loot Drops (DM only) ------------------------------------------------------------------------------------

LOOT = lootdrops.KEY


class LootAttributes(BaseModel):
    races: list[str] = Field(default_factory=list, max_length=30)
    classes: list[str] = Field(default_factory=list, max_length=20)
    factions: list[str] = Field(default_factory=list, max_length=20)
    value_gp: float = Field(default=0, ge=0, le=10_000_000)


class LootGenerateIn(LootAttributes):
    include_pack_items: bool = True
    seed: int | None = None


class LootLineIn(BaseModel):
    key: str | None = None
    name: str = Field(default="", max_length=200)
    group: str = "Gear"
    quantity: int = Field(default=1, ge=1, le=100000)
    unit_value_cp: int = Field(default=0, ge=0)
    # The DM's own item may give its value in gold instead (converted with the SRD coin table).
    unit_value_gp: float | None = Field(default=None, ge=0, le=10_000_000)
    table: str = ""
    description: str = Field(default="", max_length=2000)


class LootPreviewIn(BaseModel):
    lines: list[LootLineIn] = Field(default_factory=list, max_length=200)
    coins: dict[str, int] = Field(default_factory=dict)


class LootDropIn(LootPreviewIn):
    name: str = Field(min_length=1, max_length=200)
    attributes: LootAttributes = Field(default_factory=LootAttributes)
    tables: list[str] = Field(default_factory=list, max_length=40)
    notes: str = Field(default="", max_length=5000)


class LootSettingsIn(BaseModel):
    gp_per_xp: float = Field(ge=0, le=1000)


def _loot_drop(db: Session, cid: int, did: int) -> LootDrop:
    d = db.get(LootDrop, did)
    if d is None or d.campaign_id != cid:
        raise HTTPException(404, "Loot Drop not found")
    return d


@dm_router.get(f"/addons/{LOOT}")
def loot_options(cid: int, db: Session = DB):
    """Everything the generator offers: races (species and creature types), classes, faction types, the loot
    tables, and the gold-per-XP rate of the house formula."""
    a = addons.enabled_addon(db, cid, LOOT)
    return lootdrops.options(a.settings or {})


@dm_router.put(f"/addons/{LOOT}/settings")
def loot_settings(cid: int, body: LootSettingsIn, db: Session = DB):
    a = addons.enabled_addon(db, cid, LOOT)
    addons.set_settings(a, gp_per_xp=body.gp_per_xp)
    _commit(db)
    return lootdrops.options(a.settings or {})


@dm_router.post(f"/addons/{LOOT}/suggest")
def loot_suggest(cid: int, body: S.EncounterRoster, db: Session = DB):
    """Loot attributes for an encounter being built: from its enemies, and a gold value from their XP."""
    a = addons.enabled_addon(db, cid, LOOT)
    enemies, plan, xp = lootdrops.enemies_of(db, cid, body)
    return lootdrops.suggest(enemies, plan, xp, a.settings or {})


@dm_router.post(f"/addons/{LOOT}/generate")
def loot_generate(cid: int, body: LootGenerateIn, db: Session = DB):
    """A new Loot Drop table, not saved: the DM edits it, then saves it."""
    addons.enabled_addon(db, cid, LOOT)
    return lootdrops.generate(
        db,
        cid,
        races=body.races,
        classes=body.classes,
        factions=body.factions,
        value_gp=body.value_gp,
        include_pack_items=body.include_pack_items,
        seed=body.seed,
    )


@dm_router.post(f"/addons/{LOOT}/preview")
def loot_preview(cid: int, body: LootPreviewIn, db: Session = DB):
    """Price an edited table: each line from the Compendium, and the totals."""
    addons.enabled_addon(db, cid, LOOT)
    lines = lootdrops.clean_lines([x.model_dump() for x in body.lines])
    coins = lootdrops.clean_coins(db, cid, body.coins)
    return {"lines": lines, "coins": coins, **lootdrops.totals(db, cid, lines, coins)}


@dm_router.get("/loot-drops")
def list_loot_drops(cid: int, db: Session = DB):
    addons.enabled_addon(db, cid, LOOT)
    rows = db.scalars(select(LootDrop).where(LootDrop.campaign_id == cid).order_by(LootDrop.id.desc()))
    return [lootdrops.drop_out(db, d) for d in rows]


def _fill_drop(db: Session, cid: int, d: LootDrop, body: LootDropIn) -> None:
    d.name = body.name.strip()
    d.attributes = body.attributes.model_dump()
    d.lines = lootdrops.clean_lines([x.model_dump() for x in body.lines])
    d.coins = lootdrops.clean_coins(db, cid, body.coins)
    d.tables = [t[:120] for t in body.tables]
    d.notes = body.notes
    d.updated_at = _now()


@dm_router.post("/loot-drops", status_code=201)
def post_loot_drop(cid: int, body: LootDropIn, db: Session = DB):
    addons.enabled_addon(db, cid, LOOT)
    d = LootDrop(campaign_id=cid, name=body.name.strip())
    _fill_drop(db, cid, d, body)
    db.add(d)
    _commit(db)
    db.refresh(d)
    return lootdrops.drop_out(db, d)


@dm_router.get("/loot-drops/{did}")
def get_loot_drop(cid: int, did: int, db: Session = DB):
    addons.enabled_addon(db, cid, LOOT)
    return lootdrops.drop_out(db, _loot_drop(db, cid, did))


@dm_router.put("/loot-drops/{did}")
def put_loot_drop(cid: int, did: int, body: LootDropIn, db: Session = DB):
    addons.enabled_addon(db, cid, LOOT)
    d = _loot_drop(db, cid, did)
    _fill_drop(db, cid, d, body)
    _commit(db)
    db.refresh(d)
    return lootdrops.drop_out(db, d)


@dm_router.delete("/loot-drops/{did}", status_code=204)
def delete_loot_drop(cid: int, did: int, db: Session = DB):
    addons.enabled_addon(db, cid, LOOT)
    db.delete(_loot_drop(db, cid, did))
    _commit(db)
    return Response(status_code=204)
