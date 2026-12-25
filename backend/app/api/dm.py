"""DM-side REST endpoints: full CRUD on every object, plus combat and money actions."""

from __future__ import annotations

import random
import secrets
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app import schemas as S
from app.api.deps import apply_patch, campaign_or_404, check_refs, get_or_404
from app.auth.deps import require_dm
from app.db import get_session
from app.domain import combat
from app.models import (
    NPC,
    Campaign,
    Container,
    Creature,
    Currency,
    Encounter,
    Item,
    Location,
    LootDrop,
    LootLogEntry,
    LoreDocument,
    Map,
    Membership,
    Participant,
    PendingCampaign,
    Pin,
    Player,
    PlayerNpcNote,
    Transaction,
    now,
)
from app.services import (
    addons,
    character_edits,
    creature_art,
    economy,
    encounter_log,
    encounters,
    importer,
    loot,
    lootdrops,
    mappack,
    money,
    moves,
    notify,
    npcgen,
    packaccess,
    player_notes,
    tabletfiles,
    views,
)
from app.srd import catalog
from app.storage import delete_after_commit

router = APIRouter(prefix="/api", dependencies=[Depends(require_dm)])
DB = Depends(get_session)


def commit(db: Session):
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise


# ---- Campaigns -----------------------------------------------------------------------------------------------


def seed_currencies(db: Session, campaign: Campaign) -> None:
    """The standard coins. Only the base ones are in use; electrum waits for a content pack that adds it."""
    from app.services.templates import BASE_COINS

    # SRD 5.1 › Equipment › Coins › Standard Exchange Rates (srd51_supplement: srd_coins_exchange-rates).
    r = catalog.rules()
    for abbr, value in sorted(r.coin_values_cp.items(), key=lambda kv: kv[1]):
        db.add(
            Currency(
                campaign_id=campaign.id,
                name=r.coin_names[abbr],
                abbreviation=abbr,
                value_in_copper=value,
                standard=True,
                convertible=True,
                active=abbr in BASE_COINS,
            )
        )


def create_campaign(db: Session, data: S.CampaignIn) -> Campaign:
    c = Campaign(**data.model_dump())
    db.add(c)
    db.flush()
    seed_currencies(db, c)
    money.party_fund(db, c.id)
    return c


@router.get("/campaigns")
def list_campaigns(request: Request, db: Session = DB, previews: bool = False):
    """Campaigns the signed-in user belongs to, with their role."""
    from app.api.auth import campaigns_for

    rows = campaigns_for(db, request.state.user)
    if not previews or not rows:
        return rows
    groups: dict[int, list[dict]] = {
        row["id"]: [] for row in rows if row["role"] == "dm" or row["player_id"] is not None
    }
    query = select(Player).where(Player.campaign_id.in_(list(groups))).order_by(Player.name, Player.id)
    for p in db.scalars(query):
        cls = views.player_class(p)
        groups[p.campaign_id].append({
            "id": p.id, "name": p.name, "level": p.level, "gender": p.gender,
            "class_name": cls.name if cls else "", "has_portrait": bool(p.portrait_file),
        })
    for row in rows:
        row["characters"] = groups.get(row["id"], [])
    return rows


@router.post("/campaigns/demo-pack", status_code=201)
def install_demo_pack(request: Request, db: Session = DB):
    """Install a fresh, independent copy of the bundled sample adventure."""
    from app.models import CampaignAddon
    from app.seed import seed
    from app.services import demo, roles, scrying

    roles.require_can_create(request.state.user)
    campaign = seed(db)
    campaign.name = f"{campaign.name} (Demo)"
    db.add(Membership(campaign_id=campaign.id, user_id=request.state.user.id, role="dm"))
    db.add(CampaignAddon(campaign_id=campaign.id, key=scrying.KEY, enabled=True, visible_to_players=False, settings={}))
    demo.add_demo_players(db, campaign.id)
    commit(db)
    return {"id": campaign.id, "name": campaign.name}


@router.post("/campaigns", status_code=201)
def post_campaign(body: S.CampaignNew, request: Request, db: Session = DB):
    from app.services import packaccess, roles, templates

    roles.require_can_create(request.state.user)
    keys = list(body.packs)
    if body.template:
        keys.append(templates.find(body.template)[0])
    c = create_campaign(db, S.CampaignIn(**body.model_dump(exclude={"packs", "template"})))
    db.add(Membership(campaign_id=c.id, user_id=request.state.user.id, role="dm"))
    packaccess.set_campaign_packs(db, c.id, request.state.user, keys)
    db.flush()
    # Coins: the four base coins, plus any others the template or the campaign's packs use (owner, 2026-12-23).
    if body.template:
        templates.apply(db, c.id, body.template)
    else:
        templates.use_coins(db, c.id, templates.default_coins(db, c.id))
    commit(db)
    return {**views.columns(c), "role": "dm", "player_id": None}


@router.get("/campaigns/{cid}/packs")
def get_campaign_packs(cid: int, request: Request, db: Session = DB):
    """The content packs this campaign runs on, and the DM's installed packs it could add."""
    from app.services import packaccess
    from app.srd import catalog

    uid = request.state.user.id
    used, on, mine = packaccess.of_campaign(db, cid), packaccess.installed(db, uid), packaccess.owned(db, uid)
    rows = [
        {
            "key": p["key"],
            "name": p["name"],
            "description": p["description"],
            "counts": p["counts"],
            "private": p["private"],
            "used": p["key"] in used,
            "installed": p["key"] in mine,
            "disabled": p["key"] in mine - on,
        }
        for p in catalog.packs().packs
        if p["key"] in used | on
    ]
    return {"packs": rows}


@router.put("/campaigns/{cid}/packs")
def put_campaign_packs(cid: int, body: S.CampaignPacksIn, request: Request, db: Session = DB):
    """Pick which content packs the campaign runs on (from the DM's installed packs and the ones it already uses)."""
    from app.services import packaccess, templates

    get_or_404(db, Campaign, cid)
    packaccess.set_campaign_packs(db, cid, request.state.user, body.packs)
    db.flush()
    templates.settle_coins(db, cid)  # a pack can bring its own coins, such as electrum
    commit(db)
    return get_campaign_packs(cid, request, db)


@router.post("/campaigns/{cid}/packs/{key}/locations")
def add_pack_locations(cid: int, key: str, db: Session = DB):
    """Add the locations of a content pack the campaign runs on (ones with a name the campaign has are skipped)."""
    from app.services import packaccess, templates

    get_or_404(db, Campaign, cid)
    if key not in packaccess.of_campaign(db, cid):
        raise HTTPException(404, "This campaign doesn't run on that content pack")
    added = templates.add_pack_locations(db, cid, key)
    commit(db)
    return {"added": added}


@router.get("/campaigns/{cid}/export")
def export_campaign(cid: int, db: Session = DB):
    """The whole campaign as one file in the import format (download it, import it again elsewhere)."""
    from fastapi.responses import JSONResponse

    from app.services.exporter import export_campaign as build

    c = get_or_404(db, Campaign, cid)
    safe = "".join(ch if ch.isalnum() else "-" for ch in c.name.lower()).strip("-") or "campaign"
    return JSONResponse(build(db, c), headers={"Content-Disposition": f'attachment; filename="{safe}.campaign.json"'})


@router.get("/campaigns/{cid}/backups")
def campaign_versions(cid: int, db: Session = DB):
    from app.models import CampaignBackup
    from app.services.campaign_backups import utc

    c = get_or_404(db, Campaign, cid)
    rows = db.scalars(
        select(CampaignBackup).where(CampaignBackup.campaign_id == cid).order_by(CampaignBackup.id.desc())
    )
    return {
        "current": utc(c.updated_at or c.created_at),
        "backups": [{"id": b.id, "saved_at": utc(b.saved_at), "activity_at": utc(b.activity_at)} for b in rows],
    }


@router.get("/campaigns/{cid}/backups/{version}")
def download_campaign_backup(cid: int, version: int, db: Session = DB, preview: bool = False):
    from app.models import CampaignBackup

    c = get_or_404(db, Campaign, cid)
    row = db.scalar(select(CampaignBackup).where(CampaignBackup.campaign_id == cid, CampaignBackup.id == version))
    if row is None:
        raise HTTPException(404, "Backup no longer available")
    if preview:
        import json
        from io import BytesIO
        from zipfile import ZipFile

        with ZipFile(BytesIO(row.archive)) as archive:
            data = json.loads(archive.read("campaign.json"))
        return {
            "name": data["campaign"]["name"],
            "summary": data["campaign"].get("description", ""),
            "characters": [p["name"] for p in data["players"]],
            "locations": [loc["name"] for loc in data["locations"]],
        }
    name = tabletfiles.download_name(c.name, f"-{row.saved_at:%Y%m%d-%H%M%S}.tablet")
    return Response(row.archive, media_type=tabletfiles.MEDIA_TYPE, headers={
        "Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "private, no-store"
    })


@router.get("/campaigns/{cid}/file")
def campaign_file(cid: int, db: Session = DB):
    """The campaign as a .tablet file: the export above plus every map as a map pack."""
    c = get_or_404(db, Campaign, cid)
    data = tabletfiles.campaign_file(db, c)
    name = tabletfiles.download_name(c.name, tabletfiles.CAMPAIGN_EXT)
    return Response(
        data, media_type=tabletfiles.MEDIA_TYPE, headers={"Content-Disposition": f'attachment; filename="{name}"'}
    )


@router.post("/campaigns/import", status_code=201)
def import_campaign(body: importer.CampaignImport, request: Request, db: Session = DB):
    """Create a campaign from one JSON file (docs/campaign-import.md). The importing user becomes its DM."""
    c = importer.import_campaign(db, body, request.state.user)
    return {**views.columns(c), "role": "dm", "player_id": None}


@router.get("/campaigns/{cid}")
def get_campaign(cid: int, db: Session = DB):
    c = campaign_or_404(db, cid)
    d = views.columns(c)
    fund = money.party_fund(db, cid)
    db.commit()
    d["party_fund"] = views.container_tree(db, fund, include_hidden=True)
    d["currencies"] = [views.currency_out(x) for x in sorted(c.currencies, key=lambda x: x.value_in_copper)]
    return d


@router.patch("/campaigns/{cid}")
def patch_campaign(cid: int, body: S.CampaignPatch, db: Session = DB):
    c = campaign_or_404(db, cid)
    data = body.model_dump(exclude_unset=True)
    check_refs(db, cid, data)
    apply_patch(c, data)
    commit(db)
    return views.columns(c)


@router.get("/campaigns/{cid}/summary")
def campaign_summary(cid: int, db: Session = DB):
    return views.campaign_summary(db, campaign_or_404(db, cid), dm=True)


@router.get("/campaigns/{cid}/here")
def campaign_here(cid: int, db: Session = DB):
    """The party's current location with every NPC and place there (DM view, including unrevealed ones)."""
    return views.current_location(db, campaign_or_404(db, cid))


@router.get("/campaigns/{cid}/shared-items")
def campaign_shared_items(cid: int, db: Session = DB):
    campaign_or_404(db, cid)
    return views.shared_items(db, cid)


@router.delete("/campaigns/{cid}", status_code=204)
def delete_campaign(cid: int, body: S.CampaignDeletion, request: Request, db: Session = DB):
    from app.services import roles

    roles.require_main_dm(db, cid, request.state.user, "delete it")
    campaign = campaign_or_404(db, cid)
    if body.name != campaign.name:
        raise HTTPException(422, "Enter the exact campaign name.")
    db.add(PendingCampaign(campaign_id=cid, token=secrets.token_hex(16)))
    commit(db)


@router.get("/pending-campaigns")
def pending_campaigns(request: Request, db: Session = DB):
    rows = db.execute(
        select(Campaign.id, Campaign.name, PendingCampaign.token, Membership.co_dm)
        .join(PendingCampaign, PendingCampaign.campaign_id == Campaign.id)
        .join(Membership, Membership.campaign_id == Campaign.id)
        .where(Membership.user_id == request.state.user.id, Membership.role == "dm")
        .order_by(Campaign.name, Campaign.id)
    )
    return [dict(r._mapping) for r in rows]


def _claim_pending(db: Session, cid: int, token: str):
    # A stale menu must never delete a recovered or re-queued campaign.
    result = db.execute(delete(PendingCampaign).where(
        PendingCampaign.campaign_id == cid, PendingCampaign.token == token
    ))
    if result.rowcount != 1:
        raise HTTPException(409, "This campaign is no longer pending deletion. Refresh the list.")


@router.post("/campaigns/{cid}/pending/{pending_token}/recover")
def recover_campaign(cid: int, pending_token: str, db: Session = DB):
    _claim_pending(db, cid, pending_token)
    commit(db)
    return {"recovered": True}


@router.delete("/campaigns/{cid}/pending/{pending_token}", status_code=204)
def permanently_delete_campaign(cid: int, pending_token: str, request: Request, db: Session = DB):
    from app.services import demo, roles

    roles.require_main_dm(db, cid, request.state.user, "delete it")
    _claim_pending(db, cid, pending_token)
    demo.remove_demo_players(db, cid)
    folder = (mappack.UPLOAD_DIR / f"campaign_{cid}").resolve()
    if folder.parent == mappack.UPLOAD_DIR.resolve() and folder.is_dir():
        delete_after_commit(db, [p for p in folder.rglob("*") if p.is_file()])
    db.delete(campaign_or_404(db, cid))
    commit(db)


# ---- Currencies ----------------------------------------------------------------------------------------------


@router.get("/campaigns/{cid}/currencies")
def list_currencies(cid: int, db: Session = DB):
    campaign_or_404(db, cid)
    return [
        views.currency_out(c)
        for c in db.scalars(select(Currency).where(Currency.campaign_id == cid).order_by(Currency.value_in_copper))
    ]


def _currency_parked() -> None:
    """While the Currency add-on is "Coming soon", a campaign's coins and currencies can't be changed at all."""
    from app.services import addons

    if "currency" in addons.COMING_SOON:
        raise HTTPException(409, "The Currency add-on is coming soon: coins and currencies can't be changed yet")


def _currency_addon(db: Session, cid: int) -> None:
    from app.services import addons

    _currency_parked()
    if not addons.is_on(addons.get_addon(db, cid, "currency")):
        raise HTTPException(409, "Switch on the Currency add-on to add currencies or change the coins in use")


def _rate_value(db: Session, cid: int, rate: float | None, coin: str | None) -> int | None:
    """One currency worth `rate` of `coin`, in copper (it must come to whole copper pieces)."""
    from fractions import Fraction

    if rate is None or not coin:
        return None
    known = money.currencies(db, cid)
    if coin not in known:
        raise HTTPException(422, f"Unknown coin {coin!r}")
    v = Fraction(str(rate)) * known[coin].value_in_copper
    if v.denominator != 1 or v < 1:
        raise HTTPException(422, "That rate doesn't come to a whole number of copper pieces")
    return int(v)


@router.post("/campaigns/{cid}/currencies", status_code=201)
def post_currency(cid: int, body: S.CurrencyIn, db: Session = DB):
    campaign_or_404(db, cid)
    _currency_addon(db, cid)
    if body.abbreviation in money.currencies(db, cid):
        raise HTTPException(409, "That abbreviation is already used")
    value = _rate_value(db, cid, body.rate, body.rate_coin) or body.value_in_copper
    c = Currency(
        campaign_id=cid,
        standard=False,
        name=body.name,
        abbreviation=body.abbreviation,
        value_in_copper=value,
        convertible=body.convertible,
        active=True,
    )
    db.add(c)
    commit(db)
    return views.currency_out(c)


@router.get("/currencies/{id}")
def get_currency(id: int, db: Session = DB):
    return views.currency_out(get_or_404(db, Currency, id))


@router.patch("/currencies/{id}")
def patch_currency(id: int, body: S.CurrencyPatch, db: Session = DB):
    c = get_or_404(db, Currency, id)
    _currency_parked()
    data = body.model_dump(exclude_unset=True)
    rate, coin = data.pop("rate", None), data.pop("rate_coin", None)
    if rate is not None:
        data["value_in_copper"] = _rate_value(db, c.campaign_id, rate, coin)
    if c.standard and any(k in data for k in ("abbreviation", "value_in_copper", "convertible")):
        raise HTTPException(409, "Standard SRD coins can only be renamed or switched on and off")
    if "active" in data:
        _currency_addon(db, c.campaign_id)
        if data["active"] is False and c.standard:
            others = [x for x in money.currencies(db, c.campaign_id).values() if x.standard and x.id != c.id]
            if not any(money.is_active(x) for x in others):
                raise HTTPException(409, "A campaign uses at least one standard coin")
    if (
        data.get("abbreviation")
        and data["abbreviation"] != c.abbreviation
        and data["abbreviation"] in money.currencies(db, c.campaign_id)
    ):
        raise HTTPException(409, "That abbreviation is already used")
    apply_patch(c, data)
    commit(db)
    return views.currency_out(c)


@router.delete("/currencies/{id}", status_code=204)
def delete_currency(id: int, db: Session = DB):
    c = get_or_404(db, Currency, id)
    if c.standard:
        raise HTTPException(409, "Standard SRD coins can't be deleted")
    _currency_parked()
    db.delete(c)
    commit(db)


@router.get("/campaigns/{cid}/convert")
def convert(cid: int, amount: int, from_abbr: str, to_abbr: str, db: Session = DB):
    from app.domain import currency as cur

    known = money.currencies(db, cid)
    if from_abbr not in known or to_abbr not in known:
        raise HTTPException(404, "Unknown currency")
    got, left = cur.convert(amount, known[from_abbr].value_in_copper, known[to_abbr].value_in_copper)
    return {
        "amount": got,
        "leftover_cp": left,
        "rate": str(cur.exact_rate(known[from_abbr].value_in_copper, known[to_abbr].value_in_copper)),
    }


# ---- Locations -----------------------------------------------------------------------------------------------


@router.get("/campaigns/{cid}/locations")
def list_locations(cid: int, db: Session = DB):
    campaign_or_404(db, cid)
    return [
        views.location_dm(db, x)
        for x in db.scalars(select(Location).where(Location.campaign_id == cid).order_by(Location.name))
    ]


@router.post("/campaigns/{cid}/locations", status_code=201)
def post_location(cid: int, body: S.LocationIn, db: Session = DB):
    campaign_or_404(db, cid)
    data = body.model_dump()
    check_refs(db, cid, data, parent_model=Location)
    loc = Location(campaign_id=cid, **data)
    db.add(loc)
    commit(db)
    return views.location_dm(db, loc)


@router.get("/locations/{id}")
def get_location(id: int, db: Session = DB):
    return views.location_dm(db, get_or_404(db, Location, id))


@router.patch("/locations/{id}")
def patch_location(id: int, body: S.LocationPatch, db: Session = DB):
    loc = get_or_404(db, Location, id)
    data = body.model_dump(exclude_unset=True)
    check_refs(db, loc.campaign_id, data, parent_model=Location, self_id=loc.id)
    if data.get("revealed") and not loc.revealed:
        _tell_all_players(db, loc.campaign_id, f"The DM revealed a place: {data.get('name') or loc.name}.", "here")
    apply_patch(loc, data)
    commit(db)
    return views.location_dm(db, loc)


@router.delete("/locations/{id}", status_code=204)
def delete_location(id: int, db: Session = DB):
    loc = get_or_404(db, Location, id)
    # Databases from before this column have it without a foreign key, so clear it by hand.
    db.execute(update(Item).where(Item.found_location_id == id).values(found_location_id=None))
    loot.rescue_coins(db, loc)
    db.delete(loc)
    commit(db)


# ---- Maps and pins -------------------------------------------------------------------------------------------

MAX_IMAGE_BYTES = mappack.MAX_IMAGE_BYTES
SAMPLE_MAP = Path(__file__).resolve().parents[1] / "data" / "seed" / "sample_map.png"
# The sample map is an original drawing (CREDITS.md); its places are invented names.
SAMPLE_PINS = [
    (0.475, 0.47, "Fernbridge", "civic"),
    (0.158, 0.36, "Cragwatch Keep", "landmark"),
    (0.833, 0.27, "The Hollow Well", "landmark"),
]


def map_or_404(db: Session, id: int) -> Map:
    return get_or_404(db, Map, id)


@router.get("/campaigns/{cid}/maps")
def list_maps(cid: int, db: Session = DB):
    campaign_or_404(db, cid)
    rows = db.scalars(select(Map).where(Map.campaign_id == cid).order_by(Map.is_default.desc(), Map.id))
    return [views.map_out(db, m) for m in rows]


@router.post("/campaigns/{cid}/maps", status_code=201)
def post_map(cid: int, body: S.MapIn, db: Session = DB):
    campaign_or_404(db, cid)
    data = body.model_dump()
    check_refs(db, cid, data)
    m = Map(campaign_id=cid, revealed=False, **data)
    db.add(m)
    commit(db)
    return views.map_out(db, m)


@router.post("/campaigns/{cid}/maps/from-pack", status_code=201)
def map_from_pack(cid: int, body: tabletfiles.FromPackIn, db: Session = DB):
    """Add a map (with its pins) from a loaded content pack. Hidden from players until the DM shows it."""
    campaign_or_404(db, cid)
    _, blob = tabletfiles.pack_folder_bytes(body.pack, "map", body.index)
    written: list[str] = []
    try:
        m = mappack.create_from_pack(db, cid, mappack.read_pack_bytes(blob), written)
        db.commit()
    except Exception:
        db.rollback()
        for f in written:
            p = mappack.image_path(f)
            if p:
                p.unlink(missing_ok=True)
        raise
    return views.map_out(db, m)


@router.post("/campaigns/{cid}/maps/import", status_code=201)
async def import_map(
    cid: int,
    file: UploadFile | None = File(None),
    url: str | None = Form(None, max_length=2000),
    name: str | None = Form(None, max_length=200),
    db: Session = DB,
):
    """Add a map: a map pack ZIP ("map-pack/1", with pins), a single image, or an image address (no pins).
    New maps are hidden from players until the DM shows them."""
    campaign_or_404(db, cid)
    written: list[str] = []
    try:
        if file is not None:
            data = await file.read(mappack.MAX_ZIP_BYTES + 1)
            if data.startswith(b"PK"):
                m = mappack.create_from_pack(db, cid, mappack.read_pack_bytes(data), written)
                if name and name.strip():
                    m.name = name.strip()
            else:
                img = mappack.check_image(data)
                stem = (file.filename or "Map").rsplit("/", 1)[-1].rsplit(".", 1)[0][:200] or "Map"
                m = mappack.create_from_image(db, cid, img, (name or "").strip() or stem)
                written += [v["file"] for v in mappack.map_images(m).values()]
        elif url and url.strip():
            img = mappack.fetch_image(url.strip())
            stem = url.strip().split("?", 1)[0].rstrip("/").rsplit("/", 1)[-1].rsplit(".", 1)[0][:200] or "Map"
            m = mappack.create_from_image(db, cid, img, (name or "").strip() or stem)
            written += [v["file"] for v in mappack.map_images(m).values()]
        else:
            raise HTTPException(422, "Choose a map pack ZIP or an image, or give an image address")
        db.commit()
    except Exception:
        db.rollback()
        for f in written:
            p = mappack.image_path(f)
            if p:
                p.unlink(missing_ok=True)
        raise
    return views.map_out(db, m)


@router.post("/campaigns/{cid}/maps/sample", status_code=201)
def add_sample_map(cid: int, db: Session = DB):
    """The app's own placeholder map (an original drawing with invented place names), to try the map features."""
    campaign_or_404(db, cid)
    m = mappack.create_from_image(db, cid, mappack.check_image(SAMPLE_MAP.read_bytes()), "The Gullwater Reach")
    m.pack_id = "sample-gullwater-reach"
    for x, y, label, kind in SAMPLE_PINS:
        db.add(Pin(map_id=m.id, x=x, y=y, label=label, type=kind, revealed=True))
    commit(db)
    return views.map_out(db, m)


@router.get("/maps/{id}")
def get_map(id: int, db: Session = DB):
    return views.map_out(db, map_or_404(db, id))


@router.patch("/maps/{id}")
def patch_map(id: int, body: S.MapPatch, db: Session = DB):
    m = map_or_404(db, id)
    data = body.model_dump(exclude_unset=True)
    check_refs(db, m.campaign_id, data)
    if "is_default" in data:
        data["is_default"] = True if data["is_default"] else None
        if data["is_default"]:
            mappack.clear_other_defaults(db, m)
    apply_patch(m, data)
    commit(db)
    return views.map_out(db, m)


@router.delete("/maps/{id}", status_code=204)
def delete_map(id: int, db: Session = DB):
    m = map_or_404(db, id)
    mappack.delete_files(m)
    db.delete(m)
    commit(db)


def store_map_image(db: Session, m: Map, data: bytes, key: str = "base", role: str = "") -> None:
    mappack.set_image(m, key, mappack.check_image(data), role)


@router.post("/maps/{id}/image")
async def upload_map_image(
    id: int,
    file: UploadFile = File(...),
    key: str = Query("base", pattern=r"^[A-Za-z0-9_-]{1,40}$"),
    role: str = Form("", max_length=100),
    db: Session = DB,
):
    """Add or replace one image of the map (key "base" is the default image; others, e.g. "labeled")."""
    m = map_or_404(db, id)
    if key not in mappack.map_images(m) and len(mappack.map_images(m)) >= mappack.MAX_IMAGES:
        raise HTTPException(422, f"At most {mappack.MAX_IMAGES} images per map")
    data = await file.read(MAX_IMAGE_BYTES + 1)
    store_map_image(db, m, data, key, role)
    commit(db)
    return views.map_out(db, m)


@router.delete("/maps/{id}/images/{key}")
def delete_map_image(id: int, key: str, db: Session = DB):
    m = map_or_404(db, id)
    mappack.remove_image(m, key)
    commit(db)
    return views.map_out(db, m)


def serve_map_image(m: Map, key: str) -> FileResponse:
    spec = mappack.map_images(m).get(key)
    path = mappack.image_path(spec["file"]) if spec else None
    if path is None:
        raise HTTPException(404, "No image")
    media = mappack.IMAGE_MEDIA.get(path.suffix.lstrip("."), "application/octet-stream")
    # The URL carries a version (?v=), so the file under it never changes: let browsers and the PWA keep it.
    headers = {"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=31536000, immutable"}
    return FileResponse(path, media_type=media, headers=headers)


@router.get("/maps/{id}/image")
def map_image(id: int, key: str = "base", db: Session = DB):
    return serve_map_image(map_or_404(db, id), key)


@router.get("/maps/{id}/pack")
def download_map_pack(id: int, db: Session = DB):
    """The map as a map pack ZIP (images, manifest, every pin as a marker)."""
    from app.services.exporter import location_names

    m = map_or_404(db, id)
    data = mappack.pack_zip(m, location_names(db, m.campaign_id))
    headers = {"Content-Disposition": f'attachment; filename="{mappack.pack_filename(m)}"'}
    return Response(data, media_type="application/zip", headers=headers)


@router.post("/maps/{id}/pins", status_code=201)
def post_pin(id: int, body: S.PinIn, db: Session = DB):
    m = get_or_404(db, Map, id)
    data = body.model_dump()
    check_refs(db, m.campaign_id, data)
    p = Pin(map_id=m.id, **data)
    db.add(p)
    commit(db)
    return views.pin_out(p)


@router.get("/pins/{id}")
def get_pin(id: int, db: Session = DB):
    return views.pin_out(get_or_404(db, Pin, id))


@router.patch("/pins/{id}")
def patch_pin(id: int, body: S.PinPatch, db: Session = DB):
    p = get_or_404(db, Pin, id)
    data = body.model_dump(exclude_unset=True)
    check_refs(db, p.map.campaign_id, data)
    apply_patch(p, data)
    commit(db)
    return views.pin_out(p)


@router.delete("/pins/{id}", status_code=204)
def delete_pin(id: int, db: Session = DB):
    db.delete(get_or_404(db, Pin, id))
    commit(db)


# ---- Creatures: players and NPCs -----------------------------------------------------------------------------


def _creature_data(db: Session, cid: int, body) -> dict[str, Any]:
    data = body.model_dump()
    check_refs(db, cid, data)
    if data.get("current_hp") is None:
        data["current_hp"] = data["max_hp"]
    data["save_proficiencies"] = data.get("save_proficiencies") or []
    _validate_creature(data)
    return data


def _validate_creature(data: dict[str, Any], keep: str | None = None) -> None:
    """`keep`: the creature's current stat block, which stays allowed even when no installed creature pack has it
    (an NPC made from a creature pack that was later removed can still be edited)."""
    valid_conditions = set(catalog.condition_names())
    bad = [c for c in data.get("conditions") or [] if c not in valid_conditions]
    if bad:
        raise HTTPException(422, f"Unknown conditions {bad}")
    skills = {s.key for s in catalog.rules().skills}
    bad = [s for s in (data.get("skill_proficiencies") or []) + (data.get("skill_expertise") or []) if s not in skills]
    if bad:
        raise HTTPException(422, f"Unknown skills {bad}")
    if data.get("class_key") and data["class_key"] not in catalog.classes():
        raise HTTPException(422, f"Unknown SRD class {data['class_key']!r}")
    sb = data.get("statblock_key")
    # A creature the app used to have built in stays allowed (an older campaign file, say): it shows again once a
    # creature pack that has it is installed (packaccess.link_creature_packs).
    if sb and sb != keep and sb not in catalog.creatures() and not sb.startswith(packaccess.BUILT_IN_CREATURE_PREFIX):
        raise HTTPException(422, f"Unknown stat block {sb!r} (is its creature pack installed?)")


def _list_creatures(db, cid, model, q: str | None = None, tag: str | None = None):
    campaign_or_404(db, cid)
    rows = list(db.scalars(select(model).where(model.campaign_id == cid).order_by(model.name)))
    if q:
        ql = q.lower()
        rows = [
            r
            for r in rows
            if ql
            in " ".join(str(getattr(r, f, "") or "") for f in ("name", "race", "role", "faction", "appearance")).lower()
            or any(ql in t.lower() for t in (getattr(r, "tags", None) or []))
        ]
    if tag:
        rows = [r for r in rows if tag.lower() in [t.lower() for t in (r.tags or [])]]
    return [views.creature_dm(db, r) for r in rows]


@router.get("/campaigns/{cid}/character-edits")
def character_edit_requests(cid: int, db: Session = DB):
    return character_edits.list_requests(db, cid)


@router.post("/campaigns/{cid}/character-edits/{rid}/decision")
def decide_character_edit(cid: int, rid: int, body: S.CharacterEditDecision, db: Session = DB):
    return character_edits.decide(db, cid, rid, body.decision)


@router.get("/campaigns/{cid}/players")
def list_players(cid: int, db: Session = DB):
    return _list_creatures(db, cid, Player)


def _player_or_404(db: Session, id: int) -> Player:
    p = get_or_404(db, Creature, id)
    if not isinstance(p, Player):
        raise HTTPException(404, "Player not found")
    return p


@router.post("/players/{id}/portrait")
async def upload_portrait(id: int, file: UploadFile = File(...), db: Session = DB):
    """Set a character's picture (PNG, JPEG, GIF or WebP). Replaces any earlier one."""
    p = _player_or_404(db, id)
    img = mappack.check_image(await file.read(MAX_IMAGE_BYTES + 1), "Picture")
    old = mappack.image_path(p.portrait_file) if p.portrait_file else None
    p.portrait_file = mappack.store_upload(p.campaign_id, f"portrait_{p.id}", img)
    commit(db)
    if old:
        old.unlink(missing_ok=True)
    return views.creature_dm(db, p)


@router.delete("/players/{id}/portrait")
def delete_portrait(id: int, db: Session = DB):
    p = _player_or_404(db, id)
    old = mappack.image_path(p.portrait_file) if p.portrait_file else None
    p.portrait_file = None
    commit(db)
    if old:
        old.unlink(missing_ok=True)
    return views.creature_dm(db, p)


@router.get("/players/{id}/portrait")
def get_portrait(id: int, db: Session = DB):
    p = _player_or_404(db, id)
    path = mappack.image_path(p.portrait_file) if p.portrait_file else None
    if path is None:
        raise HTTPException(404, "No picture")
    media = mappack.IMAGE_MEDIA.get(path.suffix.lstrip("."), "application/octet-stream")
    headers = {"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=31536000, immutable"}
    return FileResponse(path, media_type=media, headers=headers)


def portrait_response(stored: str | None) -> FileResponse:
    path = mappack.image_path(stored) if stored else None
    if path is None:
        raise HTTPException(404, "No picture")
    media = mappack.IMAGE_MEDIA.get(path.suffix.lstrip("."), "application/octet-stream")
    headers = {"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=31536000, immutable"}
    return FileResponse(path, media_type=media, headers=headers)


@router.get("/npcs/{id}/portrait")
def get_npc_portrait(id: int, db: Session = DB):
    """An NPC's picture: the portrait of the content-pack creature it was made from."""
    return portrait_response(get_or_404(db, NPC, id).portrait_file)


@router.delete("/npcs/{id}/portrait")
def delete_npc_portrait(id: int, db: Session = DB):
    n = get_or_404(db, NPC, id)
    if n.portrait_file:
        delete_after_commit(db, [mappack.image_path(n.portrait_file)])
    n.portrait_file = None
    commit(db)
    return views.creature_dm(db, n)


# ---- Lore documents (DM writes, shares with players) ----


def _lore(db: Session, cid: int, lid: int) -> LoreDocument:
    d = db.get(LoreDocument, lid)
    if d is None or d.campaign_id != cid:
        raise HTTPException(404, "Lore document not found")
    return d


@router.get("/campaigns/{cid}/lore")
def list_lore(cid: int, db: Session = DB):
    campaign_or_404(db, cid)
    rows = db.scalars(select(LoreDocument).where(LoreDocument.campaign_id == cid).order_by(LoreDocument.title))
    return [views.columns(d) for d in rows]


@router.post("/campaigns/{cid}/lore", status_code=201)
def post_lore(cid: int, body: S.LoreIn, db: Session = DB):
    campaign_or_404(db, cid)
    d = LoreDocument(campaign_id=cid, shared_with=[], **body.model_dump())
    db.add(d)
    commit(db)
    return views.columns(d)


@router.patch("/campaigns/{cid}/lore/{lid}")
def patch_lore(cid: int, lid: int, body: S.LorePatch, db: Session = DB):
    d = _lore(db, cid, lid)
    apply_patch(d, body.model_dump(exclude_unset=True))
    commit(db)
    return views.columns(d)


@router.delete("/campaigns/{cid}/lore/{lid}", status_code=204)
def delete_lore(cid: int, lid: int, db: Session = DB):
    db.delete(_lore(db, cid, lid))
    commit(db)


@router.put("/campaigns/{cid}/lore/{lid}/share")
def share_lore(cid: int, lid: int, body: S.ShareWithIn, db: Session = DB):
    """Share with these players (replaces the list). Players newly added get a notification."""
    d = _lore(db, cid, lid)
    valid = set(db.scalars(select(Player.id).where(Player.campaign_id == cid)))
    if set(body.player_ids) - valid:
        raise HTTPException(422, "Pick player characters from this campaign")
    new = [p for p in dict.fromkeys(body.player_ids) if p not in (d.shared_with or [])]
    d.shared_with = list(dict.fromkeys(body.player_ids))
    notify.to_players(db, cid, new, "shared", f"The DM shared a lore document with you: {d.title}.", "notes?tab=lore")
    commit(db)
    return views.columns(d)


@router.get("/campaigns/{cid}/player-notes")
def all_player_notes(cid: int, db: Session = DB):
    """Every player's own notes, backstory and notes on NPCs, for the DM's Notes page."""
    campaign_or_404(db, cid)
    players = db.scalars(select(Player).where(Player.campaign_id == cid).order_by(Player.name)).all()
    npc_names = dict(db.execute(select(NPC.id, NPC.name).where(NPC.campaign_id == cid)).all())
    notes = db.scalars(select(PlayerNpcNote).where(PlayerNpcNote.player_id.in_([p.id for p in players]))).all()
    out = []
    for p in players:
        on_npcs = [
            {"npc_id": n.npc_id, "npc_name": npc_names.get(n.npc_id, "?"), "text": n.text, "updated_at": n.updated_at}
            for n in notes
            if n.player_id == p.id and n.text.strip()
        ]
        out.append(
            {
                "id": p.id,
                "name": p.name,
                "notes": p.notes,
                "backstory": p.backstory,
                "entries": player_notes.list_entries(db, p, dm=True),
                "npc_notes": sorted(on_npcs, key=lambda x: x["npc_name"].lower()),
            }
        )
    return out


@router.post("/campaigns/{cid}/players/{pid}/note-entries", status_code=201)
def add_dm_player_note(cid: int, pid: int, body: S.PlayerNoteIn, db: Session = DB):
    p = get_or_404(db, Player, pid, cid)
    text = body.body.strip()
    if not text or body.kind == "player_note":
        raise HTTPException(422, "Choose a DM note or message and enter its text")
    player_notes.add(db, p, body.kind, text, dm_only=body.kind == "dm_note")
    if body.kind == "dm_note":
        p.dm_notes = "\n\n".join(filter(None, [p.dm_notes, text]))
    else:
        notify.to_players(db, cid, [pid], "shared", "The DM sent you a message.", "notes")
    db.commit()
    return player_notes.list_entries(db, p, dm=True)


@router.post("/campaigns/{cid}/players", status_code=201)
def post_player(cid: int, body: S.PlayerIn, db: Session = DB):
    campaign_or_404(db, cid)
    p = Player(campaign_id=cid, **_creature_data(db, cid, body))
    db.add(p)
    db.flush()
    money.inventory_container(db, p)
    commit(db)
    return views.creature_dm(db, p)


@router.get("/premades")
def list_premades():
    """Ready-made level-1 characters (three per SRD class) a DM can add to a party."""
    from app import premades

    return premades.listing()


@router.post("/campaigns/{cid}/players/premade", status_code=201)
def add_premade(cid: int, body: S.PremadeIn, db: Session = DB):
    from app import premades

    pm = premades.by_id(body.premade_id)
    if pm is None:
        raise HTTPException(404, "No such premade character")
    fields = premades.build(pm)
    if body.name:
        fields["name"] = body.name
    return post_player(cid, S.PlayerIn(**fields, player_name=body.player_name), db)


@router.get("/campaigns/{cid}/npcs")
def list_npcs(cid: int, q: str | None = None, tag: str | None = None, db: Session = DB):
    return _list_creatures(db, cid, NPC, q, tag)


@router.post("/campaigns/{cid}/npcs", status_code=201)
def post_npc(cid: int, body: S.NpcIn, db: Session = DB):
    campaign_or_404(db, cid)
    n = NPC(campaign_id=cid, **_creature_data(db, cid, body))
    db.add(n)
    db.flush()
    money.inventory_container(db, n)
    commit(db)
    return views.creature_dm(db, n)


@router.post("/campaigns/{cid}/npcs/from-statblock", status_code=201)
def npc_from_statblock(cid: int, body: dict[str, Any], db: Session = DB):
    key = body.get("statblock_key")
    if key not in catalog.creatures():
        raise HTTPException(422, "Unknown stat block (is its creature pack installed?)")
    sb = catalog.creatures()[key]
    fields = npcgen.statblock_fields(key)
    n = NPC(
        campaign_id=cid,
        name=body.get("name") or sb["name"],
        alignment=sb["alignment"],
        role=sb["name"],
        disposition=body.get("disposition", "hostile"),
        **fields,
    )
    campaign_or_404(db, cid)
    db.add(n)
    db.flush()
    money.inventory_container(db, n)
    stored = creature_art.copy_for_npc(db, cid, n.id, key)
    n.portrait_file = stored
    try:
        commit(db)
    except Exception:
        if stored:
            p = mappack.image_path(stored)
            if p:
                p.unlink(missing_ok=True)
        raise
    return views.creature_dm(db, n)


@router.get("/campaigns/{cid}/npc-tags")
def npc_tags(cid: int, db: Session = DB):
    tags = sorted({t for n in db.scalars(select(NPC).where(NPC.campaign_id == cid)) for t in (n.tags or [])})
    return tags


def _creature(db, id, model=Creature):
    return get_or_404(db, model, id)


@router.get("/creatures/{id}")
def get_creature(id: int, db: Session = DB):
    return views.creature_dm(db, _creature(db, id))


@router.patch("/players/{id}")
def patch_player(id: int, body: S.PlayerPatch, db: Session = DB):
    p = _creature(db, id, Player)
    if "dm_notes" in body.model_fields_set and body.dm_notes is not None and body.dm_notes != (p.dm_notes or ""):
        player_notes.add(db, p, "dm_note", body.dm_notes or "DM notes cleared.", dm_only=True)
    if "notes" in body.model_fields_set and body.notes is not None and body.notes != (p.notes or ""):
        player_notes.add(db, p, "player_note", body.notes or "Notes cleared.")
    before = character_edits.draft(p)
    changed = {
        k: v for k, v in body.model_dump(exclude_unset=True).items()
        if k in before and (v is not None or k in character_edits.NULLABLE) and v != before[k]
    }
    if changed:
        player_notes.add(db, p, "player_change", "DM updated character:\n" + character_edits.describe(changed, before))
    old_level = p.level
    new_level = body.level if "level" in body.model_fields_set else None
    if new_level is not None and old_level is not None and new_level > old_level:
        notify.to_players(db, p.campaign_id, [p.id], "level", f"The DM raised {p.name} to level {new_level}.", "sheet")
    return _patch_creature(db, p, body)


@router.patch("/npcs/{id}")
def patch_npc(id: int, body: S.NpcPatch, db: Session = DB):
    n = _creature(db, id, NPC)
    if "revealed" in body.model_fields_set and body.revealed and not n.revealed:
        _tell_all_players(db, n.campaign_id, f"The DM revealed an NPC: {body.name or n.name}.", "here/npcs")
    return _patch_creature(db, n, body)


def _tell_all_players(db: Session, cid: int, text: str, page: str) -> None:
    pids = db.scalars(select(Player.id).where(Player.campaign_id == cid))
    notify.to_players(db, cid, pids, "shared", text, page)


def _patch_creature(db, c, body):
    data = body.model_dump(exclude_unset=True)
    if "attacks" in data and data["attacks"] is not None:
        data["attacks"] = [dict(a) for a in data["attacks"]]
    check_refs(db, c.campaign_id, data)
    _validate_creature(data, keep=getattr(c, "statblock_key", None))
    apply_patch(c, data)
    c.current_hp = min(c.current_hp, c.max_hp)
    commit(db)
    return views.creature_dm(db, c)


@router.delete("/creatures/{id}", status_code=204)
def delete_creature(id: int, db: Session = DB):
    db.delete(_creature(db, id))
    commit(db)


# ---- Combat actions on creatures -----------------------------------------------------------------------------


def _hp_state(c: Creature) -> combat.HpState:
    return combat.HpState(
        c.max_hp, c.current_hp, c.temp_hp, list(c.conditions or []), c.concentrating_on, is_player=isinstance(c, Player)
    )


def _save_state(c: Creature, s: combat.HpState) -> None:
    c.current_hp, c.temp_hp, c.conditions, c.concentrating_on = (
        s.current_hp,
        s.temp_hp,
        s.conditions,
        s.concentrating_on,
    )


def damage_creature(db: Session, c: Creature, amount: int) -> dict[str, Any]:
    s = _hp_state(c)
    result = combat.apply_damage(s, amount)
    _save_state(c, s)
    notes = [
        f"{result.temp_absorbed} absorbed by temporary HP" if result.temp_absorbed else "",
        "instant death" if result.instant_death else "",
        "lost concentration" if result.concentration_lost else "",
        f"concentration save DC {result.concentration_dc}"
        if result.concentration_dc and not result.concentration_lost
        else "",
    ]
    encounter_log.log_creature(db, c, "damage", amount, "; ".join(n for n in notes if n))
    if result.dropped_to_zero:
        encounter_log.log_creature(db, c, "down")
    commit(db)
    return {"creature": views.creature_dm(db, c, full=False), "result": result.__dict__}


@router.post("/creatures/{id}/damage")
def damage(id: int, body: S.Amount, db: Session = DB):
    return damage_creature(db, _creature(db, id), body.amount)


def heal_creature(db: Session, c: Creature, amount: int) -> dict[str, Any]:
    s = _hp_state(c)
    healed = combat.apply_healing(s, amount)
    _save_state(c, s)
    if healed:
        encounter_log.log_creature(db, c, "heal", healed)
    commit(db)
    return {"creature": views.creature_dm(db, c, full=False), "result": {"healed": healed}}


@router.post("/creatures/{id}/heal")
def heal(id: int, body: S.Amount, db: Session = DB):
    return heal_creature(db, _creature(db, id), body.amount)


def temp_hp_creature(db: Session, c: Creature, body: S.TempHp):
    s = _hp_state(c)
    combat.grant_temp_hp(s, body.amount, body.keep_higher)
    _save_state(c, s)
    encounter_log.log_creature(db, c, "temp_hp", body.amount)
    commit(db)
    return {"creature": views.creature_dm(db, c, full=False)}


@router.post("/creatures/{id}/temp-hp")
def temp_hp(id: int, body: S.TempHp, db: Session = DB):
    return temp_hp_creature(db, _creature(db, id), body)


def conditions_creature(db: Session, c: Creature, body: S.ConditionChange):
    s = _hp_state(c)
    before = set(c.conditions or [])
    try:
        combat.set_conditions(s, body.add, body.remove)
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    _save_state(c, s)
    after = set(c.conditions or [])
    for name in sorted(after - before):
        encounter_log.log_creature(db, c, "condition_on", detail=name)
    for name in sorted(before - after):
        encounter_log.log_creature(db, c, "condition_off", detail=name)
    commit(db)
    return {"creature": views.creature_dm(db, c, full=False)}


@router.post("/creatures/{id}/conditions")
def conditions(id: int, body: S.ConditionChange, db: Session = DB):
    return conditions_creature(db, _creature(db, id), body)


def concentration_creature(db: Session, c: Creature, body: S.Concentration):
    if body.spell and any(x in combat.incapacitating_conditions() for x in c.conditions or []):
        raise HTTPException(409, "An incapacitated creature can't concentrate")
    if (body.spell or None) != c.concentrating_on:
        encounter_log.log_creature(db, c, "concentration", detail=body.spell or "")
    c.concentrating_on = body.spell or None
    commit(db)
    return {"creature": views.creature_dm(db, c, full=False)}


@router.post("/creatures/{id}/concentration")
def concentration(id: int, body: S.Concentration, db: Session = DB):
    return concentration_creature(db, _creature(db, id), body)


def change_slot(db: Session, p: Player, body: S.SlotChange):
    s = views.slots(p)
    used = list(s["used"])
    i = body.level - 1
    new = used[i] + body.delta
    if new < 0 or new > s["max"][i]:
        raise HTTPException(409, f"No level {body.level} slot to {'spend' if body.delta > 0 else 'restore'}")
    used[i] = new
    p.spell_slots_used = used
    commit(db)
    return views.creature_dm(db, p)


@router.post("/players/{id}/slots")
def slots(id: int, body: S.SlotChange, db: Session = DB):
    return change_slot(db, _creature(db, id, Player), body)


def change_pact_slot(db: Session, p: Player, delta: int):
    s = views.slots(p)
    new = s["pact_used"] + delta
    if new < 0 or new > s["pact_max"]:
        raise HTTPException(409, "No pact slot to change")
    p.pact_slots_used = new
    commit(db)
    return views.creature_dm(db, p)


@router.post("/players/{id}/pact-slots")
def pact(id: int, body: S.PactSlotChange, db: Session = DB):
    return change_pact_slot(db, _creature(db, id, Player), body.delta)


@router.post("/players/{id}/long-rest")
def long_rest(id: int, db: Session = DB):
    """Restore all spell slots and pact slots. HP and Hit Dice are left for the DM to set; see KNOWN_LIMITATIONS.md."""
    p = _creature(db, id, Player)
    p.spell_slots_used = [0] * 9
    p.pact_slots_used = 0
    p.downtime_exhaustion = max(0, (p.downtime_exhaustion or 0) - 1)
    commit(db)
    return views.creature_dm(db, p)


# ---- Containers and items ------------------------------------------------------------------------------------


@router.get("/campaigns/{cid}/containers")
def list_containers(cid: int, db: Session = DB):
    campaign_or_404(db, cid)
    roots = db.scalars(
        select(Container)
        .where(Container.campaign_id == cid, Container.parent_id.is_(None), Container.type != loot.COIN_PILE)
        .order_by(Container.id)
    )
    return [views.container_tree(db, c, include_hidden=True) for c in roots]


@router.post("/campaigns/{cid}/containers", status_code=201)
def post_container(cid: int, body: S.ContainerIn, db: Session = DB):
    campaign_or_404(db, cid)
    data = body.model_dump()
    if data["type"] == "party_fund":
        raise HTTPException(409, "A campaign has exactly one party fund")
    if data["type"] == "vault":
        raise HTTPException(409, "A campaign has exactly one Vault")
    check_refs(db, cid, data, parent_model=Container)
    c = Container(campaign_id=cid, **data)
    db.add(c)
    commit(db)
    return views.container_tree(db, c, include_hidden=True)


@router.get("/containers/{id}")
def get_container(id: int, db: Session = DB):
    return views.container_tree(db, get_or_404(db, Container, id), include_hidden=True)


@router.patch("/containers/{id}")
def patch_container(id: int, body: S.ContainerPatch, db: Session = DB):
    c = get_or_404(db, Container, id)
    data = body.model_dump(exclude_unset=True)
    if "type" in data and (data["type"] == "party_fund") != (c.type == "party_fund"):
        raise HTTPException(409, "Can't change a container to or from the party fund")
    if "type" in data and (data["type"] == "vault") != (c.type == "vault"):
        raise HTTPException(409, "Can't change a container to or from the Vault")
    if c.type == "vault" and data.get("hidden_from_players") is False:
        raise HTTPException(409, "The Vault is always hidden from players")
    check_refs(db, c.campaign_id, data, parent_model=Container, self_id=c.id)
    apply_patch(c, data)
    commit(db)
    return views.container_tree(db, c, include_hidden=True)


@router.delete("/containers/{id}", status_code=204)
def delete_container(id: int, db: Session = DB):
    c = get_or_404(db, Container, id)
    if c.type in ("party_fund", "vault"):
        raise HTTPException(409, f"The {c.name} can't be deleted")
    if c.type == loot.COIN_PILE:
        raise HTTPException(409, "Give the coins out from the location's Loot section instead")
    if c.type == "shop":
        raise HTTPException(409, "Delete the shop on the Shops page instead")
    db.delete(c)
    commit(db)


@router.get("/campaigns/{cid}/vault")
def get_vault(cid: int, db: Session = DB):
    """DM › Vault › Items: the Vault container (made on first use) with its items."""
    campaign_or_404(db, cid)
    v = money.vault(db, cid)
    commit(db)
    return views.container_tree(db, v, include_hidden=True)


@router.get("/campaigns/{cid}/items")
def list_items(cid: int, db: Session = DB):
    campaign_or_404(db, cid)
    return [views.columns(i) for i in db.scalars(select(Item).where(Item.campaign_id == cid).order_by(Item.name))]


@router.post("/campaigns/{cid}/items", status_code=201)
def post_item(cid: int, body: S.ItemIn, db: Session = DB):
    campaign_or_404(db, cid)
    data = body.model_dump()
    check_refs(db, cid, data)
    if data["claimable"] and (data["location_id"] is None or data["container_id"] is not None):
        raise HTTPException(422, "Only an item lying at a location can be claimed")
    i = Item(campaign_id=cid, source="custom", **data)
    db.add(i)
    db.flush()
    _log_item_arrival(db, i, "Created")
    loot.obtained(db, i, "given")
    commit(db)
    return views.columns(i)


def _log_item_arrival(db: Session, i: Item, reason: str) -> None:
    to_ref = f"container:{i.container_id}" if i.container_id else "world"
    db.add(
        Transaction(
            campaign_id=i.campaign_id,
            kind="item",
            item_id=i.id,
            item_name=i.name,
            amount=i.quantity,
            from_ref="world",
            to_ref=to_ref,
            from_label="World",
            to_label=money._container_label(db, to_ref, i.location_id),
            reason=reason,
        )
    )


def srd_item_fields(key: str) -> dict[str, Any]:
    entry = catalog.items_catalog().get(key)
    if entry is None:
        raise HTTPException(422, "Unknown SRD or content-pack item")
    # Open5e v2 item `cost` is in gold pieces; converted with the coin table's gp value in copper.
    gp = catalog.rules().coin_values_cp["gp"]
    cost = entry.get("cost")
    value_cp = int(round(float(cost) * gp)) if cost not in (None, "") else 0
    rarity = (entry.get("rarity") or {}).get("name", "") if isinstance(entry.get("rarity"), dict) else ""
    is_magic = "rarity" in entry
    return {
        "name": entry["name"],
        "type": (entry.get("category") or {}).get("name", "gear"),
        "weight": float(entry.get("weight") or 0),
        "value_cp": value_cp,
        "rarity": rarity,
        "description": "" if is_magic else entry.get("desc", ""),
        "magic_properties": entry.get("desc", "") if is_magic else "",
        "requires_attunement": bool(entry.get("requires_attunement")),
        "source": catalog.item_source(entry),
        "srd_key": key,
    }


@router.post("/campaigns/{cid}/items/from-srd", status_code=201)
def post_item_from_srd(cid: int, body: S.ItemFromSrd, db: Session = DB):
    campaign_or_404(db, cid)
    data = body.model_dump()
    check_refs(db, cid, data)
    i = Item(
        campaign_id=cid,
        quantity=body.quantity,
        container_id=body.container_id,
        location_id=body.location_id,
        **srd_item_fields(body.srd_key),
    )
    db.add(i)
    db.flush()
    _log_item_arrival(db, i, "Added from SRD")
    loot.obtained(db, i, "given")
    commit(db)
    return views.columns(i)


@router.get("/items/{id}")
def get_item(id: int, db: Session = DB):
    return views.columns(get_or_404(db, Item, id))


@router.patch("/items/{id}")
def patch_item(id: int, body: S.ItemPatch, db: Session = DB):
    i = get_or_404(db, Item, id)
    data = body.model_dump(exclude_unset=True)
    check_refs(db, i.campaign_id, data)
    if "container_id" in data and data["container_id"] != i.container_id:
        raise HTTPException(409, "Use POST /api/items/{id}/move to move items, so the move is logged")
    apply_patch(i, data)
    if i.claimable and (i.location_id is None or i.container_id is not None):
        db.rollback()
        raise HTTPException(409, "Only an item lying at a location can be claimed")
    commit(db)
    return views.columns(i)


@router.delete("/items/{id}", status_code=204)
def delete_item(id: int, db: Session = DB):
    db.delete(get_or_404(db, Item, id))
    commit(db)


@router.post("/items/{id}/move")
def move_item(id: int, body: S.ItemMove, db: Session = DB):
    i = get_or_404(db, Item, id)
    check_refs(db, i.campaign_id, {"container_id": body.to_container_id, "location_id": body.to_location_id})
    if body.claimable and (body.to_location_id is None or body.to_container_id is not None):
        raise HTTPException(422, "Only an item left at a location can be claimed")
    try:
        if body.claimable:
            moved = loot.drop_item(db, i, body.to_location_id, body.quantity, body.reason)
        else:
            moved = money.move_item(
                db,
                i.campaign_id,
                i,
                body.to_container_id,
                body.to_location_id,
                body.quantity,
                body.reason,
                loot="given",
            )
    except money.MoneyError as e:
        db.rollback()
        raise HTTPException(409, str(e)) from e
    commit(db)
    return views.columns(moved)


# ---- Money ---------------------------------------------------------------------------------------------------


def _money_call(db: Session, fn, *args, **kwargs):
    try:
        out = fn(db, *args, **kwargs)
    except money.MoneyError as e:
        db.rollback()
        raise HTTPException(409, str(e)) from e
    commit(db)
    return out


@router.get("/campaigns/{cid}/holders/{ref}")
def holder(cid: int, ref: str, db: Session = DB):
    try:
        label = money.holder_label(db, cid, ref)
    except money.MoneyError as e:
        raise HTTPException(404, str(e)) from e
    return {"ref": ref, "label": label, "coins": money.balances(db, cid, ref)}


@router.post("/campaigns/{cid}/money/transfer")
def transfer(cid: int, body: S.Transfer, db: Session = DB):
    campaign_or_404(db, cid)
    logs = _money_call(
        db, loot.transfer_coins, cid, body.from_ref, body.to_ref, body.amounts, body.reason, body.allow_change
    )
    return {"transactions": [views.columns(t) for t in logs]}


@router.post("/campaigns/{cid}/money/exchange")
def exchange(cid: int, body: S.Exchange, db: Session = DB):
    campaign_or_404(db, cid)
    logs = _money_call(db, money.exchange, cid, body.holder, body.from_abbr, body.to_abbr, body.amount)
    return {"transactions": [views.columns(t) for t in logs], "coins": money.balances(db, cid, body.holder)}


@router.post("/campaigns/{cid}/money/split")
def split(cid: int, body: S.Split, db: Session = DB):
    campaign_or_404(db, cid)
    out = _money_call(db, loot.split_coins, cid, body.from_ref, body.to_refs, body.amounts, body.reason)
    return {**out, "transactions": [views.columns(t) for t in out["transactions"]]}


@router.post("/campaigns/{cid}/money/trade")
def trade(cid: int, body: S.Trade, db: Session = DB):
    campaign_or_404(db, cid)
    gid = _money_call(
        db,
        money.trade,
        cid,
        body.a.holder,
        body.b.holder,
        body.a.coins,
        body.b.coins,
        body.a.items,
        body.b.items,
        body.a.receive_container_id,
        body.b.receive_container_id,
        body.reason,
    )
    return {
        "group_id": gid,
        "transactions": [views.columns(t) for t in db.scalars(select(Transaction).where(Transaction.group_id == gid))],
    }


@router.get("/campaigns/{cid}/transactions")
def list_transactions(cid: int, holder: str | None = None, db: Session = DB):
    campaign_or_404(db, cid)
    return views.transactions_for(db, cid, [holder] if holder else None, limit=500)


@router.post("/campaigns/{cid}/transactions", status_code=201)
def post_transaction(cid: int, body: S.TransactionIn, db: Session = DB):
    campaign_or_404(db, cid)
    t = Transaction(campaign_id=cid, from_ref="world", to_ref="world", **body.model_dump())
    db.add(t)
    commit(db)
    return views.columns(t)


@router.get("/transactions/{id}")
def get_transaction(id: int, db: Session = DB):
    return views.columns(get_or_404(db, Transaction, id))


@router.patch("/transactions/{id}")
def patch_transaction(id: int, body: S.TransactionPatch, db: Session = DB):
    t = get_or_404(db, Transaction, id)
    apply_patch(t, body.model_dump(exclude_unset=True))
    commit(db)
    return views.columns(t)


@router.delete("/transactions/{id}", status_code=204)
def delete_transaction(id: int, db: Session = DB):
    """Removes a ledger line only; balances are not reversed."""
    db.delete(get_or_404(db, Transaction, id))
    commit(db)


@router.get("/campaigns/{cid}/loot-log")
def loot_log(cid: int, db: Session = DB):
    return [
        views.columns(x)
        for x in db.scalars(
            select(LootLogEntry).where(LootLogEntry.campaign_id == cid).order_by(LootLogEntry.id.desc())
        )
    ]


@router.post("/campaigns/{cid}/loot-log", status_code=201)
def post_loot_log(cid: int, body: S.LootLogIn, db: Session = DB):
    campaign_or_404(db, cid)
    e = LootLogEntry(campaign_id=cid, text=body.text)
    db.add(e)
    commit(db)
    return views.columns(e)


@router.delete("/loot-log/{id}", status_code=204)
def delete_loot_log(id: int, db: Session = DB):
    db.delete(get_or_404(db, LootLogEntry, id))
    commit(db)


# ---- Encounters ----------------------------------------------------------------------------------------------


@router.get("/campaigns/{cid}/encounters")
def list_encounters(cid: int, db: Session = DB):
    campaign_or_404(db, cid)
    return [
        views.encounter_dm(db, e)
        for e in db.scalars(select(Encounter).where(Encounter.campaign_id == cid).order_by(Encounter.id.desc()))
    ]


@router.post("/campaigns/{cid}/encounters", status_code=201)
def post_encounter(cid: int, body: S.EncounterIn, db: Session = DB):
    campaign_or_404(db, cid)
    data = body.model_dump(exclude={"creature_ids", "roster", "loot", "loot_drop_id"})
    check_refs(db, cid, data)
    e = Encounter(campaign_id=cid, **data)
    db.add(e)
    db.flush()
    if not e.loot_container_id:
        loot = Container(
            campaign_id=cid,
            name=f"Loot: {e.name}",
            type="loot",
            owner_location_id=e.location_id,
            hidden_from_players=True,
        )
        db.add(loot)
        db.flush()
        e.loot_container_id = loot.id
    for crid in body.creature_ids:
        check_refs(db, cid, {"creature_id": crid})
        db.add(Participant(encounter_id=e.id, creature_id=crid))
    if body.roster:
        db.flush()
        db.refresh(e)
        encounters.set_roster(db, e, body.roster)
    if body.loot:
        _add_loot(db, e, body.loot)
    if body.loot_drop_id:
        _use_loot_drop(db, e, body.loot_drop_id)
    commit(db)
    db.refresh(e)
    return views.encounter_dm(db, e)


def _use_loot_drop(db: Session, e: Encounter, did: int) -> None:
    """Link a saved Loot Drop to the encounter and put its items and coins in the encounter's loot. A drop already
    linked to this encounter is not added twice."""
    addons.enabled_addon(db, e.campaign_id, lootdrops.KEY)
    d = db.get(LootDrop, did)
    if d is None or d.campaign_id != e.campaign_id:
        raise HTTPException(422, f"loot_drop_id={did} does not exist in this campaign")
    if d.encounter_id == e.id:
        return
    d.encounter_id = e.id
    items = [
        S.LootItemIn(
            srd_key=ln.get("key"),
            name=ln.get("name") or "",
            description=ln.get("description") or "",
            quantity=int(ln.get("quantity") or 1),
            value_cp=int(ln.get("unit_value_cp") or 0),
        )
        for ln in d.lines or []
    ]
    _add_loot(db, e, S.EncounterLoot(items=items, coins=dict(d.coins or {})), reason=f"Loot Drop “{d.name}”")


def _add_loot(db: Session, e: Encounter, loot: S.EncounterLoot, reason: str = "") -> None:
    """Put items and coins in the encounter's loot container (hidden from players until the DM hands them out)."""
    if not e.loot_container_id:
        box = Container(
            campaign_id=e.campaign_id,
            name=f"Loot: {e.name}",
            type="loot",
            owner_location_id=e.location_id,
            hidden_from_players=True,
        )
        db.add(box)
        db.flush()
        e.loot_container_id = box.id
    for li in loot.items:
        if li.srd_key:
            i = Item(
                campaign_id=e.campaign_id,
                quantity=li.quantity,
                container_id=e.loot_container_id,
                **srd_item_fields(li.srd_key),
            )
            how = "Added from SRD"
        elif li.name.strip():
            i = Item(
                campaign_id=e.campaign_id,
                source="custom",
                name=li.name.strip(),
                description=li.description,
                quantity=li.quantity,
                value_cp=li.value_cp,
                type=li.type or "gear",
                container_id=e.loot_container_id,
            )
            how = "Created"
        else:
            raise HTTPException(422, "A loot item needs a name or a Library item")
        db.add(i)
        db.flush()
        _log_item_arrival(db, i, f"{how} as loot for {e.name}" + (f" ({reason})" if reason else ""))
    coins = {a: n for a, n in loot.coins.items() if n}
    if coins:
        try:
            money.transfer_coins(
                db, e.campaign_id, "world", f"container:{e.loot_container_id}", coins, f"Loot for {e.name}"
            )
        except money.MoneyError as err:
            raise HTTPException(422, str(err)) from err


@router.post("/campaigns/{cid}/encounter-difficulty")
def encounter_difficulty(cid: int, body: S.EncounterRoster, db: Session = DB):
    """Difficulty of a roster that is still being built (SRD 5.2.1 › Gameplay Toolbox › Combat Encounter
    Difficulty), with the XP of each planned compendium creature."""
    campaign_or_404(db, cid)
    friendly, enemy, plan = encounters.check_roster(db, cid, body)
    idle = encounters.noncombatants(db, cid, body)
    return {
        **encounters.difficulty(friendly, enemy, plan),
        "plan": [encounters.plan_row(p) for p in plan],
        "creature_xp": {c.id: encounters.creature_xp(c) for c in friendly + enemy + idle},
    }


@router.put("/encounters/{id}")
def put_encounter(id: int, body: S.EncounterEdit, db: Session = DB):
    """Save the Create Encounter pages: name, location and both sides."""
    e = get_or_404(db, Encounter, id)
    check_refs(db, e.campaign_id, {"location_id": body.location_id})
    e.name, e.location_id = body.name, body.location_id
    encounters.set_roster(db, e, body.roster)
    if body.loot:
        _add_loot(db, e, body.loot)
    if body.loot_drop_id:
        _use_loot_drop(db, e, body.loot_drop_id)
    commit(db)
    db.refresh(e)
    return views.encounter_dm(db, e)


@router.post("/encounters/{id}/drop-loot")
def drop_loot(id: int, body: S.DropLootIn | None = None, db: Session = DB):
    """Drop the encounter's loot (or only its coins) at the party's current location, where players can claim them."""
    e = get_or_404(db, Encounter, id)
    try:
        loot.drop_encounter(db, e, coins_only=bool(body and body.coins_only))
    except money.MoneyError as err:
        db.rollback()
        raise HTTPException(409, str(err)) from err
    commit(db)
    return views.encounter_dm(db, e)


@router.post("/encounters/{id}/play")
def play_encounter(id: int, db: Session = DB):
    """Get an encounter ready to run: its planned compendium creatures become campaign NPCs in initiative."""
    e = get_or_404(db, Encounter, id)
    encounters.play(db, e)
    commit(db)
    db.refresh(e)
    return views.encounter_dm(db, e)


@router.get("/encounters/{id}")
def get_encounter(id: int, db: Session = DB):
    return views.encounter_dm(db, get_or_404(db, Encounter, id))


@router.patch("/encounters/{id}")
def patch_encounter(id: int, body: S.EncounterPatch, db: Session = DB):
    e = get_or_404(db, Encounter, id)
    data = body.model_dump(exclude_unset=True)
    check_refs(db, e.campaign_id, data)
    apply_patch(e, data)
    e.updated_at = now()
    commit(db)
    return views.encounter_dm(db, e)


@router.get("/encounters/{id}/events")
def encounter_events(id: int, db: Session = DB):
    """The encounter's log, oldest first, and how everyone stood when it ended."""
    e = get_or_404(db, Encounter, id)
    return {"events": [views.event_dm(ev) for ev in e.events], "summary": e.summary or []}


@router.delete("/encounters/{id}", status_code=204)
def delete_encounter(id: int, db: Session = DB):
    db.delete(get_or_404(db, Encounter, id))
    commit(db)


@router.post("/encounters/{id}/participants", status_code=201)
def add_participant(id: int, body: S.ParticipantIn, db: Session = DB):
    e = get_or_404(db, Encounter, id)
    check_refs(db, e.campaign_id, {"creature_id": body.creature_id})
    if any(p.creature_id == body.creature_id for p in e.participants):
        raise HTTPException(409, "Already in this encounter")
    current = _current_id(e)
    e.participants.append(Participant(**body.model_dump()))
    db.flush()
    _keep_current(e, current)
    if e.status == "active":
        encounter_log.log(db, e, "joined", db.get(Creature, body.creature_id))
    commit(db)
    return views.encounter_dm(db, e)


@router.patch("/participants/{id}")
def patch_participant(id: int, body: S.ParticipantPatch, db: Session = DB):
    p = get_or_404(db, Participant, id)
    e = p.encounter
    current = _current_id(e)
    data = body.model_dump(exclude_unset=True)
    apply_patch(p, data)
    if "initiative" in data:
        # A typed total replaces any roll, and the creature goes back to where its new Initiative puts it.
        p.roll = None
        _unplace(e, p.id)
    db.flush()
    _keep_current(e, current)
    commit(db)
    return views.encounter_dm(db, e)


# ---- The combat panel: one combatant's numbers, moves, and action / Bonus Action / Reaction ----


@router.get("/participants/{id}/card")
def participant_card(id: int, db: Session = DB):
    p = get_or_404(db, Participant, id)
    return moves.card(db, p.encounter, p)


def _move_call(db: Session, p: Participant, fn, *args):
    try:
        fn(db, p.encounter, p, *args, False)
    except moves.MoveError as err:
        db.rollback()
        raise HTTPException(409, str(err)) from err
    commit(db)
    return moves.card(db, p.encounter, p)


@router.post("/participants/{id}/use")
def participant_use(id: int, body: S.UseMove, db: Session = DB):
    return _move_call(db, get_or_404(db, Participant, id), moves.take, body.move_id)


@router.post("/participants/{id}/drink")
def participant_drink(id: int, body: S.DrinkPotion, db: Session = DB):
    return _move_call(db, get_or_404(db, Participant, id), moves.drink, body.item_id)


@router.put("/participants/{id}/economy")
def participant_economy(id: int, body: S.EconomyEdit, db: Session = DB):
    """Restore or remove an action, the Bonus Action or the Reaction (the DM's correction)."""
    p = get_or_404(db, Participant, id)
    try:
        economy.set_available(p, body.kind, body.available, body.slot)
    except combat.EconomyError as err:
        raise HTTPException(422, str(err)) from err
    commit(db)
    return moves.card(db, p.encounter, p)


@router.put("/participants/{id}/haste")
def participant_haste(id: int, body: S.HasteIn, db: Session = DB):
    p = get_or_404(db, Participant, id)
    was = bool(p.hasted)
    economy.set_haste(p, body.on, body.turns)
    if was != body.on and p.encounter.status == "active":
        encounter_log.log(db, p.encounter, "haste_on" if body.on else "haste_off", p.creature)
    commit(db)
    return moves.card(db, p.encounter, p)


def _unplace(e: Encounter, pid: int) -> None:
    if e.manual_order and pid in e.manual_order:
        e.manual_order = [i for i in e.manual_order if i != pid] or None
    if e.moved and pid in e.moved:
        e.moved = [i for i in e.moved if i != pid] or None


@router.post("/encounters/{id}/initiative")
def set_initiative(id: int, body: S.InitiativeSetup, db: Session = DB):
    """Set everyone's Initiative at once. The app never rolls dice.

    mode "auto": every combatant gets its passive Initiative (combat.passive_initiative). mode "manual": each player
    character's roll (or total) as told at the table; NPCs by `npc_mode`: "auto" (passive Initiative), "each" (a
    roll or total per NPC) or "group" (one d20 roll for all NPCs, each adding its own Initiative modifier; SRD
    5.2.1 › Combat › Initiative: "For a group of identical creatures, the GM makes a single roll"). Entries left out
    keep no Initiative. NPCs that tie are shuffled at random; the hand-arranged order is cleared.
    """
    e = get_or_404(db, Encounter, id)
    current = _current_id(e)
    given = {x.participant_id: x for x in body.entries}
    by_id = {p.id: p for p in e.participants}
    if unknown := set(given) - set(by_id):
        raise HTTPException(422, f"Not in this encounter: {sorted(unknown)}")
    if body.mode == "manual" and body.npc_mode == "group" and body.group_roll is None:
        raise HTTPException(422, "Enter the roll for the NPCs")
    for p in e.participants:
        mod = views.initiative_modifier(p.creature)
        is_npc = p.creature.kind != "player"
        if body.mode == "auto" or (is_npc and body.npc_mode == "auto"):
            p.roll, p.initiative = None, combat.passive_initiative(mod)
        elif is_npc and body.npc_mode == "group":
            # SRD 5.2.1 › Combat › Initiative: Initiative is a Dexterity check, so the check total is d20 + modifier.
            p.roll, p.initiative = body.group_roll, body.group_roll + mod
        elif (x := given.get(p.id)) is not None and x.roll is not None:
            p.roll, p.initiative = x.roll, x.roll + mod
        elif x is not None and x.total is not None:
            p.roll, p.initiative = None, x.total
        else:
            p.roll, p.initiative = None, None
    npc_ids = [p.id for p in e.participants if p.creature.kind != "player"]
    for pid, t in combat.shuffle_tiebreaks(npc_ids, random.SystemRandom()).items():
        by_id[pid].tiebreak = t
    for p in e.participants:
        if p.creature.kind == "player":
            p.tiebreak = 0
    e.manual_order, e.moved = None, None
    e.initiative_mode = body.mode
    e.npc_mode = body.npc_mode if body.mode == "manual" else None
    e.npc_group_roll = body.group_roll if body.mode == "manual" and body.npc_mode == "group" else None
    db.flush()
    _keep_current(e, current)
    commit(db)
    return views.encounter_dm(db, e)


@router.put("/encounters/{id}/order")
def set_turn_order(id: int, body: S.TurnOrderIn, db: Session = DB):
    """Arrange the turn order by hand (drag and drop). `moved_id` is the combatant that was moved: it is marked
    with * while its place differs from where its Initiative puts it."""
    e = get_or_404(db, Encounter, id)
    ids = {p.id for p in e.participants}
    if sorted(body.participant_ids) != sorted(ids):
        raise HTTPException(422, "Send every participant of this encounter exactly once")
    if body.moved_id is not None and body.moved_id not in ids:
        raise HTTPException(422, "That combatant is not in this encounter")
    current = _current_id(e)
    e.manual_order = list(body.participant_ids)
    if body.moved_id is not None:
        e.moved = sorted({*(e.moved or []), body.moved_id})
    db.flush()
    _keep_current(e, current)
    commit(db)
    return views.encounter_dm(db, e)


@router.delete("/encounters/{id}/order")
def reset_turn_order(id: int, db: Session = DB):
    """Back to initiative order."""
    e = get_or_404(db, Encounter, id)
    current = _current_id(e)
    e.manual_order, e.moved = None, None
    db.flush()
    _keep_current(e, current)
    commit(db)
    return views.encounter_dm(db, e)


@router.delete("/participants/{id}")
def delete_participant(id: int, db: Session = DB):
    p = get_or_404(db, Participant, id)
    e = p.encounter
    order = views.ordered_participants(e)
    idx = order.index(p)
    if e.status == "active":
        encounter_log.log(db, e, "left", p.creature)
    _unplace(e, p.id)
    e.participants.remove(p)
    db.flush()
    if idx < e.turn_index:
        e.turn_index -= 1
    e.turn_index = min(e.turn_index, max(0, len(e.participants) - 1))
    commit(db)
    return views.encounter_dm(db, e)


def _current_id(e: Encounter) -> int | None:
    order = views.ordered_participants(e)
    return order[e.turn_index].id if e.status == "active" and order and e.turn_index < len(order) else None


def _keep_current(e: Encounter, pid: int | None) -> None:
    """Initiative edits re-sort the order; keep the turn on the same creature."""
    if pid is None:
        return
    ids = [p.id for p in views.ordered_participants(e)]
    if pid in ids:
        e.turn_index = ids.index(pid)


@router.post("/encounters/{id}/start")
def start(id: int, db: Session = DB):
    e = get_or_404(db, Encounter, id)
    if not e.participants:
        raise HTTPException(409, "Add participants first")
    e.status, e.round, e.turn_index = "active", 1, 0
    economy.start_encounter(e)
    encounter_log.start(db, e)
    commit(db)
    return views.encounter_dm(db, e)


@router.post("/encounters/{id}/next")
def next_turn(id: int, db: Session = DB):
    return _step(db, id, 1)


@router.post("/encounters/{id}/prev")
def prev_turn(id: int, db: Session = DB):
    return _step(db, id, -1)


def _step(db: Session, id: int, step: int):
    e = get_or_404(db, Encounter, id)
    if e.status != "active":
        raise HTTPException(409, "Encounter is not running")
    before = e.round
    economy.advance(e, step)
    if e.round > before:
        encounter_log.log(db, e, "round")
    commit(db)
    return views.encounter_dm(db, e)


@router.post("/encounters/{id}/end")
def end(id: int, db: Session = DB):
    e = get_or_404(db, Encounter, id)
    if e.status == "ended":
        raise HTTPException(409, "Encounter has already ended")
    e.status = "ended"
    encounter_log.end(db, e)
    commit(db)
    return views.encounter_dm(db, e)


# ---- NPC generator -------------------------------------------------------------------------------------------


@router.get("/npcgen/options")
def npcgen_options():
    return npcgen.NpcGenerator().options()


@router.post("/npcgen/generate")
def npcgen_generate(body: S.GenerateIn):
    try:
        return npcgen.NpcGenerator(seed=body.seed).generate(body.locks)
    except npcgen.GeneratorError as e:
        raise HTTPException(422, str(e)) from e


@router.post("/npcgen/reroll")
def npcgen_reroll(body: S.RerollIn):
    try:
        return npcgen.NpcGenerator(seed=body.seed).reroll(body.npc, body.field, body.locks)
    except (npcgen.GeneratorError, KeyError) as e:
        raise HTTPException(422, str(e)) from e


@router.post("/campaigns/{cid}/npcgen/save", status_code=201)
def npcgen_save(cid: int, body: S.SaveGenerated, db: Session = DB):
    campaign_or_404(db, cid)
    try:
        fields = npcgen.to_npc_fields(body.npc)
    except KeyError as e:
        raise HTTPException(422, f"Generated NPC is missing {e}") from e
    check_refs(db, cid, {"location_id": body.location_id})
    n = NPC(campaign_id=cid, location_id=body.location_id, active=body.active, **fields)
    db.add(n)
    db.flush()
    money.inventory_container(db, n)
    commit(db)
    return views.creature_dm(db, n)


# ---- Player notes on NPCs (the DM may read them; players only ever see their own) ----


@router.get("/npcs/{id}/player-notes")
def npc_player_notes(id: int, db: Session = DB):
    n = _creature(db, id, NPC)
    return [views.columns(x) for x in db.scalars(select(PlayerNpcNote).where(PlayerNpcNote.npc_id == n.id))]
