"""Add-ons: optional tools a DM switches on per campaign (the Add-ons page is a small built-in marketplace).

The add-ons are code in this repository; what they show is the user's own data, uploaded per campaign and stored
outside the source tree like map images (UPLOAD_DIR/campaign_<id>/addons/). Nothing third-party ships here: the
tracker images and the commission menu come from the DM.

- shard-tracker: an artifact broken into pieces. A tracker pack is a ZIP with a base layer and one transparent
  layer per piece, all on the same canvas. The DM marks pieces found or lost; players see the found ones.
- item-commission: players (or the DM) order custom items from a commission menu ("commission-menu/1" JSON).
  Player orders wait for the DM's approval; approved orders are named and become inventory items.
- loot-drops: generate Loot Drops (Compendium items and coins) from loot tables; DM only. See app.services.lootdrops.
- scroll-scribe: make a Spell Scroll item from a Library spell, priced from SRD tables (app.services.scrolls).
- shop: shops with stock, coins on hand, staff, a location and a buy list (app.services.shops, app.api.shops).
- calendar, travel: the campaign's date and journey times (app.services.timekeeping, app.api.timekeeping).
- scrying: the DM's look at what a player sees; for players, read-only Teammates pages (app.services.scrying).
- sending-stones: linked pairs of items that carry a message once a day (app.services.sending, app.api.sending).
- battle-map: the virtual tabletop (scenes with a grid, tokens and fog of war) in Combat and on its own page
  (app.services.tabletop, app.api.tabletop).
"""

from __future__ import annotations

import functools
import io
import json
import re
import uuid
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import UPLOAD_DIR
from app.models import CampaignAddon
from app.services import mappack
from app.storage import write_atomic

CATALOG: list[dict[str, Any]] = [
    {
        "key": "random-encounters",
        "category": "DM Tools",
        "name": "Encounters",
        "summary": "Generate combat or social encounters using creature and environment filters.",
        "description": "Choose a habitat (App-made suggestions), creature, type, CR and party difficulty. "
        "Name the encounter's creatures and save them to the campaign or Combat.",
        "icon": "compass",
        "for_players": False,
    },
    {
        "key": "sessions",
        "category": "Scheduling",
        "name": "Session Manager",
        "summary": "Schedule sessions, track attendance, prepare and recap.",
        "description": "The DM manages session dates, attendance, private preparation and shared summaries.",
        "icon": "calendar",
        "for_players": True,
    },
    {
        "key": "downtime",
        "category": "Time",
        "name": "Downtime Manager",
        "summary": "Schedule downtime days with work, leisure, overtime and long rests.",
        "description": "User-created rules: each day has a work action, bonus action and long rest. "
        "Overtime adds exhaustion. "
        "Days advance the active Calendar and Bastion schedule.",
        "icon": "sun",
        "for_players": True,
    },
    {
        "key": "dice-roller",
        "category": "DM Tools",
        "name": "Dice Roller",
        "summary": "Optional DM rolls for world-management events.",
        "description": "Roll dice for tedious world events, including Bastion events. Manual rolls remain the default.",
        "icon": "star",
        "for_players": False,
    },
    {
        "key": "vault",
        "category": "DM Tools",
        "name": "Vault",
        "summary": "Organize campaign resources.",
        "description": "Browse saved items, lore documents, NPCs and encounters. Turning this off keeps your data.",
        "icon": "vault",
        "for_players": False,
    },
    {
        "key": "shard-tracker",
        "category": "Notes & Trackers",
        "name": "Shard tracker",
        "summary": "Show the party which pieces of a broken artifact they have recovered.",
        "description": (
            "A seven-shard obelisk on a pedestal. When the party finds a shard it becomes an item (20 to 40 lb) in a "
            "character's inventory or a container such as a chest, and the tracker shows where each one is. Players "
            "see the obelisk fill in. Unlocked by a content pack that includes it."
        ),
        "icon": "gem",
        "for_players": True,
        "needs_pack": True,
    },
    {
        "key": "item-commission",
        "category": "Items",
        "name": "Item commissions",
        "summary": "Players order custom-made items from a commission menu; you approve them.",
        "description": (
            "Comes with the Spell Forge menu (weapons, armor, materials, enchantments, detailing), which you can "
            "edit, or upload your own. Players pick a base item and upgrades and see the total cost and days. "
            "You approve or reject each order, optionally charge their coins, then the item is named and added "
            "to their inventory. Unlocked by a content pack that includes it."
        ),
        "icon": "hammer",
        "for_players": True,
        "needs_pack": True,
    },
    {
        "key": "loot-drops",
        "category": "World & Exploration",
        "name": "Loot Drops",
        "summary": "Generate loot from loot tables, by race, class, faction type and value in gold.",
        "description": (
            "Adds a new kind of object, the Loot Drop: a table of Compendium items and coins, mostly currency and "
            "mundane gear, sometimes potions, magic items, armor or weapons. Generate one from the add-on's page, or "
            "in Create Encounter, where the race, class and faction come from the enemies and the gold value is "
            "suggested from their XP. Edit the items, then Save; saved drops are listed in the Vault. DM only."
        ),
        "icon": "coins",
        "for_players": False,
    },
    {
        "key": "scroll-scribe",
        "category": "Items",
        "name": "Scroll scribe",
        "summary": "Turn any Library spell into a Spell Scroll item, priced from the spell's level.",
        "description": (
            "Pick a spell from the Library and get a Spell Scroll with its rarity, save DC and attack bonus from the "
            "SRD Spell Scroll table, and a gold value of double the SRD scribing cost for the spell's level. Spells "
            "that use up costly Material components add that cost too (App-made, and you can untick it). Name who "
            "scribed it to use their spell save DC. Put the scroll in a player's inventory, the party inventory, a "
            "location's loot or the Vault. DM only."
        ),
        "icon": "scroll",
        "for_players": False,
    },
    {
        "key": "shop",
        "category": "World & Exploration",
        "name": "Shops",
        "summary": "Shop inventories with prices, coins on hand, staff and what each shop buys.",
        "description": (
            "Make shops with a name, an optional location and staff from your NPCs. Stock them from the Library "
            "(or your own items) with quantities and prices, set their coins on hand, and list what they buy and "
            "for how much. You can record sales and buy-backs yourself, and players can ask to buy or sell; you "
            "approve, and the items and coins move."
        ),
        "icon": "store",
        "for_players": True,
    },
    {
        "key": "calendar",
        "category": "Time",
        "name": "Calendar",
        "summary": "Keep the campaign's date on a real-world, custom or content-pack calendar.",
        "description": (
            "Choose the real-world calendar, build your own (how many months, days per month, and a day count for "
            "each month), or use a calendar from one of your content packs. Enter the current year and the date "
            "starts on the first day of that year. Move the date on by days, or set it; the Travel add-on moves it "
            "when the party sets out. Players see today's date."
        ),
        "icon": "calendar",
        "for_players": True,
    },
    {
        "key": "travel",
        "category": "World & Exploration",
        "name": "Travel",
        "summary": "Journey times at a Fast, Normal or Slow pace, and a log of where the party has been.",
        "description": (
            "Enter a distance in miles and see how long it takes at each pace of the SRD Travel Pace table, with "
            "each pace's effect. Setting out logs the journey and, with the Calendar add-on, moves the date on by "
            "the days it takes. Players see the journey log."
        ),
        "icon": "compass",
        "for_players": True,
    },
    {
        "key": "factions",
        "category": "World & Exploration",
        "name": "Faction reputation",
        "summary": "Factions with a rank ladder, and each character's renown, membership and rank.",
        "description": (
            "Write up your factions (values, methods, recruiter, enemies) and a ladder of ranks, each with the "
            "renown it needs, its other requirements and its perks. Award or take away renown with a reason, mark "
            "characters as members or enemies, and promote them when they're ready. A character can't join a faction "
            "that sees them as an enemy, or one hostile to a faction they belong to. Players see the factions you "
            "show them, their own standing and what the next rank needs."
        ),
        "icon": "flag",
        "for_players": True,
    },
    {
        "key": "relationships",
        "category": "Notes & Trackers",
        "name": "Relationship map",
        "summary": "A map of who knows whom: NPCs, player characters and factions, linked as allies, rivals, family…",
        "description": (
            "Place NPCs, player characters and (with Faction reputation) factions on a board and link them: ally, "
            "friend, family, romance, employer, member, rival, enemy or your own label, one-way or both ways. Drag "
            "them where you like. Links can carry a note for players and a note only you see, or be secret. Players "
            "see links between characters they've met, unless you keep them secret."
        ),
        "icon": "network",
        "for_players": True,
    },
    {
        "key": "bastion",
        "category": "World & Exploration",
        "name": "Bastion",
        "summary": "Strongholds with owners, facilities to buy or earn, orders, turns, hirelings and events.",
        "description": (
            "Bastions owned by one or more characters: special facilities (slots set by the highest-level owner), "
            "basic facilities from a purchase menu with costs and build time, orders, bastion turns on a schedule "
            "(dated by the Calendar add-on when it is on), hirelings and their wages, and an event log. It comes with "
            "App-made rules (not SRD content); a content pack your campaign uses can supply its own, and you can set "
            "your own limits. You roll events at the table and type the number. Players see the bastions you show "
            "them, and owners can give their facilities orders."
        ),
        "icon": "castle",
        "for_players": True,
    },
    {
        "key": "sending-stones",
        "category": "Items",
        "name": "Sending stones",
        "summary": "Linked pairs of stones that carry a short message once a day, with one free reply.",
        "description": (
            "Make any single item a sending stone, or add a new pair to your Vault, and link stones in pairs; "
            "linking lists every unlinked stone, wherever it is. A stone sends one message a day of up to the "
            "Sending spell's word limit, and receiving a message also uses it, with one free reply before the next "
            "dawn. Dawn comes when the Calendar add-on moves to a new day, or when you press Dawn. Whoever holds "
            "the other stone is notified: the player carrying it, or you. Players see the stones they carry, can "
            "name and describe them, and see their own messages."
        ),
        "icon": "gem",
        "for_players": True,
    },
    {
        "key": "scrying",
        "category": "DM Tools",
        "name": "Scrying",
        "summary": "See what a player sees; players can look at their teammates' characters to help them plan.",
        "description": (
            "Adds the Scrying page to your menu: open any player's view of the campaign and it stays on while you "
            "move around, until you stop it. You can also read and delete the notifications that player has had "
            "here. Tick Enable for Players and each player gets a Scrying page too: a read-only look at the other "
            "characters (stats, HP, conditions, spells, features, attacks and the items they've shared) so they "
            "can help each other strategize or troubleshoot. Teammates never see a player's notes, backstory, "
            "coins, unshared items or faction standing."
        ),
        "icon": "orb",
        "for_players": True,
    },
    {
        "key": "battle-map",
        "category": "World & Exploration",
        "name": "Battle map",
        "summary": "A virtual tabletop: scenes with a square grid, tokens, fog of war, a ruler and attack ranges.",
        "description": (
            "Turn one of your maps into a scene with a square grid, put the encounter's combatants on it as tokens, "
            "and reveal it square by square under fog of war. Measure distances and see who an attack or spell can "
            "reach, using the SRD grid rules. Adds Tabletop and Split view to Combat, a Present on another screen "
            "view, and its own menu entry. Players see the scenes you share with them, move their own token and end "
            "their turn; they never see hidden tokens, anything under fog, or other creatures' numbers."
        ),
        "icon": "grid",
        "for_players": True,
    },
    {
        "key": "currency",
        "category": "World & Exploration",
        "name": "Currency",
        "summary": "Choose the coins in use, add your own currencies with exchange rates, and convert between them.",
        "description": (
            "Pick which standard coins the campaign uses (a new campaign uses gold only unless its content packs say "
            "otherwise; coins you don't use but that are smaller than gold still keep small change, shown as 0.5 gp). "
            "Add your own currencies, such as trade bars or a foreign mint, each with an exchange rate against a "
            "standard coin, and mark whether they can be changed into other coins. A converter shows what an amount "
            "is worth in every other currency. Players see the currencies and the converter."
        ),
        "icon": "coins",
        "for_players": True,
    },
]
KEYS = {a["key"] for a in CATALOG}

# Add-ons still being worked on (owner, 2026-12-23): listed under "Coming soon" on the Add-ons page and off everywhere,
# even in campaigns that had switched them on. Those campaigns' rows and data are kept as they were, so taking a key
# out of this set brings the add-on back exactly as each campaign left it.
COMING_SOON = {
    "bastion",
    "battle-map",
    "currency",
    "downtime",
    "factions",
    "item-commission",
    "relationships",
    "scroll-scribe",
    "sending-stones",
    "sessions",
    "travel",
}


def is_on(a: CampaignAddon | None) -> bool:
    """Switched on in its campaign, and not a "Coming soon" add-on."""
    return a is not None and a.enabled and a.key not in COMING_SOON


def catalog_entry(key: str) -> dict[str, Any]:
    for a in CATALOG:
        if a["key"] == key:
            return a
    raise HTTPException(404, f"No add-on {key!r}")


def get_addon(db: Session, cid: int, key: str) -> CampaignAddon | None:
    return db.scalar(select(CampaignAddon).where(CampaignAddon.campaign_id == cid, CampaignAddon.key == key))


def enabled_addon(db: Session, cid: int, key: str, for_player: bool = False) -> CampaignAddon:
    if key in COMING_SOON:
        raise HTTPException(404, f"{catalog_entry(key)['name']} is coming soon. It can't be used yet")
    a = get_addon(db, cid, key)
    if a is None or not a.enabled or (for_player and not a.visible_to_players):
        raise HTTPException(404, "That add-on is not switched on in this campaign")
    return a


def addon_out(entry: dict[str, Any], a: CampaignAddon | None, unlocked: bool = True) -> dict[str, Any]:
    settings = (a.settings or {}) if a else {}
    soon = entry["key"] in COMING_SOON
    return {
        **entry,
        "coming_soon": soon,
        "category": entry.get("category") or "Misc.",
        "needs_pack": bool(entry.get("needs_pack")),
        "locked": not unlocked,
        "enabled": not soon and (a.enabled if a else entry["key"] == "vault"),
        "visible_to_players": not soon and (a.visible_to_players if a else False),
        "title": settings.get("title") or entry["name"],
        "ready": _ready(entry["key"], settings),
    }


def _ready(key: str, settings: dict[str, Any]) -> bool:
    if key == "shard-tracker":
        return True  # the built-in obelisk until the DM uploads their own pack
    if key == "item-commission":
        return bool(effective_menu(settings))
    return True


def is_unlocked(db: Session, cid: int, key: str) -> bool:
    """An add-on marked "needs_pack" can be switched on only in a campaign whose content packs unlock it (owner's
    spec 2026-12-16: the adventure's pack adds the shard tracker and item commissions)."""
    from app.services import packaccess

    entry = catalog_entry(key)
    return not entry.get("needs_pack") or key in packaccess.unlocked_addons(db, cid)


def list_for_campaign(db: Session, cid: int) -> list[dict[str, Any]]:
    """The Add-ons page. A pack-only add-on is listed when a pack unlocks it, or while it is still switched on from
    before (a campaign keeps what it has; it can switch it off, not on again).
    "Coming soon" add-ons are always listed."""
    from app.services import packaccess

    rows = {a.key: a for a in db.scalars(select(CampaignAddon).where(CampaignAddon.campaign_id == cid))}
    unlocked = packaccess.unlocked_addons(db, cid)
    out = []
    for e in CATALOG:
        a = rows.get(e["key"])
        ok = not e.get("needs_pack") or e["key"] in unlocked
        if ok or (a and a.enabled) or e["key"] in COMING_SOON:
            out.append(addon_out(e, a, ok))
    return out


def switch_on_currency_where_used(db: Session) -> int:
    """Campaigns that made custom currencies before the Currency add-on existed get it switched on (for players
    too). Campaigns that already have a row for the add-on are left alone."""
    from app.models import Currency

    have = set(db.scalars(select(CampaignAddon.campaign_id).where(CampaignAddon.key == "currency")))
    used = set(db.scalars(select(Currency.campaign_id).where(Currency.standard.is_(False))))
    for cid in sorted(used - have):
        db.add(CampaignAddon(campaign_id=cid, key="currency", enabled=True, visible_to_players=True, settings={}))
    if used - have:
        db.commit()
    return len(used - have)


def set_settings(a: CampaignAddon, **changes: Any) -> None:
    # JSON columns only notice a new object.
    a.settings = {**(a.settings or {}), **changes}


# ---- Files ---------------------------------------------------------------------------------------------------


def _folder(cid: int, key: str) -> str:
    return f"campaign_{cid}/addons/{key}"


def store_image(cid: int, key: str, img: mappack.Image) -> str:
    folder = _folder(cid, key)
    (UPLOAD_DIR / folder).mkdir(parents=True, exist_ok=True)
    name = f"{folder}/{uuid.uuid4().hex[:12]}.{img.kind}"
    write_atomic(UPLOAD_DIR / name, img.data)
    return name


def delete_files(names: list[str]) -> None:
    for n in names:
        p = mappack.image_path(n)
        if p:
            p.unlink(missing_ok=True)


# ---- Shard tracker -------------------------------------------------------------------------------------------

TRACKER_SCHEMA = "tracker-pack/1"
MAX_PIECES = 30
_BASE_NAMES = re.compile(r"(pedestal|base|background|stand|frame)", re.I)
_SKIP_NAMES = re.compile(r"(full|original|reference|preview|complete|thumb)", re.I)
_IMAGE_EXT = (".png", ".webp", ".gif", ".jpg", ".jpeg")


class TrackerPiece(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,40}$")
    label: str = Field(min_length=1, max_length=80)
    file: str = Field(min_length=1, max_length=300)


class TrackerManifest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    schema_: str = Field(alias="schema")
    title: str = Field(default="", max_length=120)
    base: str | None = Field(default=None, max_length=300)
    pieces: list[TrackerPiece] = Field(min_length=1, max_length=MAX_PIECES)

    @field_validator("schema_")
    @classmethod
    def _schema(cls, v: str) -> str:
        if v != TRACKER_SCHEMA:
            raise ValueError(f"schema must be {TRACKER_SCHEMA!r}")
        return v

    @model_validator(mode="after")
    def _unique(self):
        ids = [p.id for p in self.pieces]
        if len(set(ids)) != len(ids):
            raise ValueError("piece ids must be unique")
        return self


def _label(stem: str) -> str:
    return re.sub(r"[-_]+", " ", stem).strip()[:80] or stem


def _read_zip(data: bytes) -> tuple[zipfile.ZipFile, dict[str, zipfile.ZipInfo]]:
    if len(data) > mappack.MAX_ZIP_BYTES:
        raise HTTPException(413, "The tracker pack is too large")
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as e:
        raise HTTPException(422, "That isn't a ZIP file") from e
    infos = zf.infolist()
    if len(infos) > mappack.MAX_ENTRIES:
        raise HTTPException(422, "The ZIP has too many files")
    entries: dict[str, zipfile.ZipInfo] = {}
    for info in infos:
        if info.is_dir():
            continue
        p = PurePosixPath(info.filename.replace("\\", "/"))
        if p.is_absolute() or ".." in p.parts or p.parts[0].startswith("__MACOSX"):
            continue
        entries[str(p)] = info
    return zf, entries


def _read_entry(zf: zipfile.ZipFile, info: zipfile.ZipInfo, budget: list[int]) -> bytes:
    if info.file_size > mappack.MAX_IMAGE_BYTES:
        raise HTTPException(413, f"{info.filename} is too large")
    if info.compress_size and info.file_size > 1024 * 1024 and info.file_size / info.compress_size > mappack.MAX_RATIO:
        raise HTTPException(422, f"{info.filename} looks like a zip bomb")
    data = zf.read(info)
    budget[0] += len(data)
    if budget[0] > mappack.MAX_TOTAL_BYTES:
        raise HTTPException(413, "The tracker pack is too large once unpacked")
    return data


def read_tracker_pack(data: bytes) -> dict[str, Any]:
    """Read a tracker pack. With a manifest.json ("tracker-pack/1": title, base, pieces [{id, label, file}]) it is
    followed exactly. Without one, the images are found by name: an "aligned" folder is preferred if there is one;
    an image named like base/pedestal/background is the base layer; images named like full/original/reference are
    previews and skipped; the rest are the pieces, in name order.

    Returns {"title", "base": Image|None, "pieces": [(id, label, Image)], "width", "height"}."""
    zf, entries = _read_zip(data)
    budget = [0]
    man_name = next((n for n in entries if PurePosixPath(n).name.lower() == "manifest.json"), None)
    if man_name:
        try:
            raw = json.loads(_read_entry(zf, entries[man_name], budget))
            man = TrackerManifest.model_validate(raw)
        except (ValueError, ValidationError) as e:
            raise HTTPException(422, f"manifest.json: {e}") from e
        root = PurePosixPath(man_name).parent

        def find(f: str) -> zipfile.ZipInfo:
            n = str(root / f) if str(root) != "." else f
            if n not in entries:
                raise HTTPException(422, f"manifest.json names {f!r}, which isn't in the ZIP")
            return entries[n]

        title = man.title
        base_info = find(man.base) if man.base else None
        piece_infos = [(p.id, p.label, find(p.file)) for p in man.pieces]
    else:
        images = sorted(n for n in entries if n.lower().endswith(_IMAGE_EXT))
        aligned = [n for n in images if "aligned" in (part.lower() for part in PurePosixPath(n).parts[:-1])]
        pool = aligned or images
        base_info = None
        piece_infos = []
        for n in pool:
            stem = PurePosixPath(n).stem
            if _SKIP_NAMES.search(stem):
                continue
            if _BASE_NAMES.search(stem) and base_info is None:
                base_info = entries[n]
                continue
            pid = re.sub(r"[^A-Za-z0-9_-]+", "-", stem).strip("-")[:40] or f"piece-{len(piece_infos) + 1}"
            piece_infos.append((pid, _label(stem), entries[n]))
        if not piece_infos:
            raise HTTPException(422, "No piece images found in the ZIP")
        if len(piece_infos) > MAX_PIECES:
            raise HTTPException(422, f"At most {MAX_PIECES} pieces")
        title = ""

    base = mappack.check_image(_read_entry(zf, base_info, budget), "Base image") if base_info else None
    pieces = [
        (pid, label, mappack.check_image(_read_entry(zf, info, budget), label)) for pid, label, info in piece_infos
    ]
    sizes = {(img.width, img.height) for _, _, img in pieces} | ({(base.width, base.height)} if base else set())
    if len(sizes) != 1:
        raise HTTPException(422, "Every layer must be the same size (one shared canvas), so the pieces line up")
    ((width, height),) = sizes
    return {"title": title, "base": base, "pieces": pieces, "width": width, "height": height}


# The built-in tracker: a seven-shard obelisk on a pedestal, artwork provided by the project owner (see CREDITS.md).
# Stored names start with "builtin:" and are served from this folder, never from UPLOAD_DIR.
BUILTIN_DIR = Path(__file__).resolve().parents[1] / "data" / "addons" / "shard-tracker"
BUILTIN_PREFIX = "builtin:"


def builtin_tracker_settings() -> dict[str, Any]:
    pieces = [
        {"id": f"Shard-{i:02}", "label": f"Shard {i:02}", "file": f"{BUILTIN_PREFIX}Shard-{i:02}.png"}
        for i in range(1, 8)
    ]
    return {
        "base": f"{BUILTIN_PREFIX}Pedestal.png",
        "pieces": pieces,
        "width": 1024,
        "height": 1536,
        "builtin": True,
        "version": "builtin1",
    }


def tracker_settings(a: CampaignAddon) -> dict[str, Any]:
    """The tracker's settings, with the built-in obelisk standing in until the DM uploads a pack."""
    s = a.settings or {}
    if s.get("pieces"):
        return s
    return {**s, **builtin_tracker_settings()}


def use_builtin_tracker(a: CampaignAddon) -> list[str]:
    """Go back to the built-in obelisk. Keeps "found" for shards with the same ids; returns uploaded files to delete."""
    old = tracker_files(a.settings or {})
    ids = {p["id"] for p in builtin_tracker_settings()["pieces"]}
    found = [i for i in (a.settings or {}).get("found") or [] if i in ids]
    a.settings = {
        k: v
        for k, v in (a.settings or {}).items()
        if k not in ("base", "pieces", "width", "height", "version", "builtin")
    }
    set_settings(a, found=found)
    return old


def image_file(stored: str):
    """The file behind a stored image name: a built-in image, or an upload inside UPLOAD_DIR."""
    if stored.startswith(BUILTIN_PREFIX):
        name = stored.removeprefix(BUILTIN_PREFIX)
        p = (BUILTIN_DIR / name).resolve()
        return p if p.parent == BUILTIN_DIR.resolve() and p.is_file() else None
    return mappack.image_path(stored)


def install_tracker(cid: int, a: CampaignAddon, pack: dict[str, Any]) -> list[str]:
    """Store a read tracker pack in the add-on, replacing any earlier one. Returns the old files to delete once the
    change is committed."""
    old = tracker_files(a.settings or {})
    found_before = set((a.settings or {}).get("found") or [])
    a.settings = {k: v for k, v in (a.settings or {}).items() if k != "builtin"}
    base = store_image(cid, a.key, pack["base"]) if pack["base"] else None
    pieces = [{"id": pid, "label": label, "file": store_image(cid, a.key, img)} for pid, label, img in pack["pieces"]]
    ids = {p["id"] for p in pieces}
    set_settings(
        a,
        title=pack["title"] or (a.settings or {}).get("title") or "",
        base=base,
        pieces=pieces,
        width=pack["width"],
        height=pack["height"],
        found=[i for i in (a.settings or {}).get("found") or [] if i in ids and i in found_before],
        version=uuid.uuid4().hex[:8],
    )
    return old


def tracker_files(settings: dict[str, Any]) -> list[str]:
    """Uploaded files of a tracker (never the built-in images)."""
    files = [settings.get("base"), *(p["file"] for p in settings.get("pieces") or [])]
    return [f for f in files if f and not f.startswith(BUILTIN_PREFIX)]


def _opaque(a: CampaignAddon, piece_id: str) -> str:
    """A piece's id as players see it while the tracker is scrambled: it gives away neither its number nor how many
    pieces there are."""
    import hashlib

    v = tracker_settings(a).get("version", "")
    return hashlib.sha256(f"{a.campaign_id}:{v}:{piece_id}".encode()).hexdigest()[:12]


def effective_found(db: Session | None, a: CampaignAddon) -> set[str]:
    """A linked shard is recovered when it exists outside the Vault."""
    s = tracker_settings(a)
    found = set(s.get("found") or [])
    if db is None:
        return found
    return {
        p["id"] for p in s.get("pieces") or []
        if (it := shard_item(db, a, p["id"])) is not None and not shard_in_vault(db, it)
    }


def tracker_out(a: CampaignAddon, image_base: str, for_player: bool, db: Session | None = None) -> dict[str, Any]:
    s = tracker_settings(a)
    found = effective_found(db, a)
    v = s.get("version", "")
    pieces = s.get("pieces") or []
    scrambled = bool(s.get("scrambled"))

    def where(pid: str) -> dict[str, Any] | None:
        if db is None:
            return None
        w = shard_where(db, shard_item(db, a, pid))
        if w is None or (for_player and w["hidden"]):
            return None
        return {"container_id": w["container_id"], "label": w["label"]}

    if for_player and scrambled:
        # Before the party knows how many pieces there are: only the found ones, unnumbered, no base, no total.
        got = [p for p in pieces if p["id"] in found]
        return {
            "title": s.get("title") or "",
            "width": s.get("width"),
            "height": s.get("height"),
            "base_url": None,
            "pieces": [
                {
                    "id": _opaque(a, p["id"]),
                    "label": f"Shard {i}",
                    "found": True,
                    "image_url": f"{image_base}/{_opaque(a, p['id'])}?v={v}",
                    "weight": shard_weight(a, p["id"]),
                    "where": where(p["id"]),
                }
                for i, p in enumerate(got, 1)
            ],
            "found_count": len(got),
            "total": None,
            "scrambled": True,
            "visible_to_players": a.visible_to_players,
            "builtin": False,
            "weight_range": [SHARD_MIN_LB, SHARD_MAX_LB],
        }
    out_pieces = []
    for p in pieces:
        got = p["id"] in found
        piece: dict[str, Any] = {"id": p["id"], "label": p["label"], "found": got}
        # Players only get the pictures of pieces they have: a missing piece's image stays on the server.
        if got or not for_player:
            piece["image_url"] = f"{image_base}/{p['id']}?v={v}"
        if got or not for_player:
            piece["weight"] = shard_weight(a, p["id"])
        if got or not for_player:
            piece["where"] = where(p["id"])
            if not for_player:
                it = shard_item(db, a, p["id"]) if db is not None else None
                piece["item_id"] = it.id if it is not None else None
        out_pieces.append(piece)
    return {
        "title": s.get("title") or "",
        "width": s.get("width"),
        "height": s.get("height"),
        "base_url": f"{image_base}/base?v={v}" if s.get("base") else None,
        "pieces": out_pieces,
        "found_count": sum(1 for p in pieces if p["id"] in found),
        "total": len(pieces),
        "visible_to_players": a.visible_to_players,
        "builtin": bool(s.get("builtin")),
        "scrambled": scrambled,
        "weight_range": [SHARD_MIN_LB, SHARD_MAX_LB],
    }


def tracker_image_file(a: CampaignAddon, piece: str, for_player: bool, db: Session | None = None) -> str:
    s = tracker_settings(a)
    found = effective_found(db, a)
    if piece == "base":
        if not s.get("base") or (for_player and s.get("scrambled")):
            raise HTTPException(404, "No base image")
        return s["base"]
    scrambled = for_player and s.get("scrambled")
    for p in s.get("pieces") or []:
        if (_opaque(a, p["id"]) if scrambled else p["id"]) == piece:
            piece = p["id"]
            if for_player and piece not in found:
                raise HTTPException(404, "Not found")
            return p["file"]
    raise HTTPException(404, "No such piece")


# ---- Shards as items (owner's choice 2026-12-16) ----------------------------------------------------------------
# Every shard is an Item (weight 20 to 40 lb), initially in the Vault; the tracker reads where it is from the item.
# settings["shards"] = {piece id: {"item_id": int | None, "weight": float}}.

SHARD_MIN_LB, SHARD_MAX_LB, SHARD_DEFAULT_LB = 20.0, 40.0, 30.0
SHARD_ITEM_TYPE = "shard"


def shard_rows(a: CampaignAddon) -> dict[str, dict[str, Any]]:
    return dict((a.settings or {}).get("shards") or {})


def shard_weight(a: CampaignAddon, piece_id: str) -> float:
    return float(shard_rows(a).get(piece_id, {}).get("weight") or SHARD_DEFAULT_LB)


def set_shard(a: CampaignAddon, piece_id: str, **changes: Any) -> None:
    rows = shard_rows(a)
    rows[piece_id] = {**rows.get(piece_id, {}), **changes}
    set_settings(a, shards=rows)


def shard_item(db: Session, a: CampaignAddon, piece_id: str):
    from app.models import Item

    iid = shard_rows(a).get(piece_id, {}).get("item_id")
    it = db.get(Item, iid) if iid else None
    return it if it is not None and it.campaign_id == a.campaign_id and it.type == SHARD_ITEM_TYPE else None


def shard_in_vault(db: Session, it) -> bool:
    from app.models import Container

    cid = it.container_id
    seen = set()
    while cid and cid not in seen:
        seen.add(cid)
        c = db.get(Container, cid)
        if c is None:
            break
        if c.type == "vault":
            return True
        cid = c.parent_id
    return False


def shard_item_name(a: CampaignAddon, piece: dict[str, Any]) -> str:
    return f"Obelisk shard ({piece['label']})" if tracker_settings(a).get("builtin") else piece["label"]


def create_vault_shard(db: Session, a: CampaignAddon, piece: dict[str, Any]):
    from app.api.dm import _log_item_arrival
    from app.models import Item
    from app.services import money

    it = Item(
        campaign_id=a.campaign_id,
        name=shard_item_name(a, piece),
        type=SHARD_ITEM_TYPE,
        quantity=1,
        weight=shard_weight(a, piece["id"]),
        description="A piece of the broken obelisk. Kept on the Shard tracker.",
        container_id=money.vault(db, a.campaign_id).id,
        source="custom",
    )
    db.add(it)
    db.flush()
    _log_item_arrival(db, it, "Shard placed in Vault")
    set_shard(a, piece["id"], item_id=it.id)
    return it


def reconcile_shards(db: Session, a: CampaignAddon) -> None:
    """Attach existing shards before filling missing pieces in the hidden Vault."""
    from app.models import Item
    from app.services import money

    items = list(db.scalars(select(Item).where(
        Item.campaign_id == a.campaign_id, Item.type == SHARD_ITEM_TYPE
    ).order_by(Item.id)))
    claimed = set()
    for piece in tracker_settings(a).get("pieces") or []:
        pid = piece["id"]
        linked = shard_item(db, a, pid)
        matches = [
            it for it in items if it.id not in claimed and (
                it is linked or it.name == shard_item_name(a, piece)
            )
        ]
        # Prefer an existing shard outside the Vault, even if an old Vault copy was linked.
        matches.sort(key=lambda it: (shard_in_vault(db, it), it is not linked, it.id))
        it = matches[0] if matches else create_vault_shard(db, a, piece)
        claimed.add(it.id)
        set_shard(a, pid, item_id=it.id, weight=it.weight)
        for duplicate in matches[1:]:
            if shard_in_vault(db, duplicate):
                money.use_up_item(db, a.campaign_id, duplicate, duplicate.quantity, reason="Duplicate Vault shard")
                claimed.add(duplicate.id)
    set_settings(a, found=sorted(effective_found(db, a)), vault_initialized=True)


def remove_vault_shards(db: Session, a: CampaignAddon) -> None:
    """Disabling the tracker removes its unrecovered items, never items held by players."""
    from app.services import money

    for piece in tracker_settings(a).get("pieces") or []:
        pid = piece["id"]
        it = shard_item(db, a, pid)
        if it is not None and shard_in_vault(db, it):
            money.use_up_item(db, a.campaign_id, it, it.quantity, reason="Shard tracker disabled")
            set_shard(a, pid, item_id=None)
    set_settings(a, vault_initialized=False)


def shard_places(db: Session, cid: int) -> list[dict[str, Any]]:
    """Only player character inventories are selectable in the tracker."""
    from app.models import Player
    from app.services import money

    out = []
    for p in db.scalars(select(Player).where(Player.campaign_id == cid)):
        c = money.inventory_container(db, p)
        out.append({"container_id": c.id, "label": p.name, "player": True, "hidden": c.hidden_from_players})
    return sorted(out, key=lambda x: x["label"].lower())


def shard_where(db: Session, it) -> dict[str, Any] | None:
    from app.models import Container, Creature

    if it is None or it.container_id is None:
        return None
    c = db.get(Container, it.container_id)
    if c is None:
        return None
    owner = db.get(Creature, c.owner_creature_id) if c.owner_creature_id else None
    return {
        "container_id": c.id,
        "label": f"{owner.name}: {c.name}" if owner else c.name,
        "hidden": c.hidden_from_players,
    }


# ---- Commission menu -----------------------------------------------------------------------------------------

MENU_SCHEMA = "commission-menu/1"
MAX_MENU_BYTES = 2 * 1024 * 1024


class MenuOption(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(pattern=r"^[A-Za-z0-9_.:-]{1,80}$")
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


class MenuStep(BaseModel):
    model_config = ConfigDict(extra="ignore")
    key: str = Field(pattern=r"^[A-Za-z0-9_-]{1,40}$")
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    required: bool = False
    max: int = Field(default=1, ge=1, le=20)
    # An empty step is allowed while the DM is still filling the menu in.
    options: list[MenuOption] = Field(default_factory=list, max_length=1000)

    @model_validator(mode="after")
    def _unique(self):
        ids = [o.id for o in self.options]
        if len(set(ids)) != len(ids):
            raise ValueError(f"step {self.key}: option ids must be unique")
        return self


class CommissionMenu(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True)
    schema_: str = Field(alias="schema")
    title: str = Field(default="", max_length=120)
    currency: str = Field(default="gp", max_length=12)
    rules: list[str] = Field(default_factory=list, max_length=50)
    rarities: list[str] = Field(default_factory=list, max_length=20)
    steps: list[MenuStep] = Field(min_length=1, max_length=20)

    @field_validator("schema_")
    @classmethod
    def _schema(cls, v: str) -> str:
        if v != MENU_SCHEMA:
            raise ValueError(f"schema must be {MENU_SCHEMA!r}")
        return v

    @model_validator(mode="after")
    def _checks(self):
        keys = [s.key for s in self.steps]
        if len(set(keys)) != len(keys):
            raise ValueError("step keys must be unique")
        if not self.steps[0].required:
            raise ValueError("the first step (the base item) must be required")
        return self


def read_menu(data: bytes) -> dict[str, Any]:
    if len(data) > MAX_MENU_BYTES:
        raise HTTPException(413, "The menu file is too large (2 MB max)")
    try:
        menu = CommissionMenu.model_validate(json.loads(data))
    except (ValueError, ValidationError) as e:
        raise HTTPException(422, f"Not a valid commission menu: {e}") from e
    return menu.model_dump(by_alias=True)


def check_menu(menu: dict[str, Any]) -> dict[str, Any]:
    """Validate an edited menu; the same rules as an uploaded one."""
    try:
        return CommissionMenu.model_validate(menu).model_dump(by_alias=True)
    except ValidationError as e:
        msgs = "; ".join(f"{'.'.join(str(x) for x in err['loc'])}: {err['msg']}" for err in e.errors())
        raise HTTPException(422, msgs) from e


def blank_menu() -> dict[str, Any]:
    return {
        "schema": MENU_SCHEMA,
        "title": "",
        "currency": "gp",
        "rules": [],
        "rarities": [],
        "steps": [
            {"key": "base", "title": "Choose item", "description": "", "required": True, "max": 1, "options": []}
        ],
    }


def new_id(name: str, taken: set[str]) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60] or "option"
    out, n = base, 2
    while out in taken:
        out, n = f"{base}-{n}", n + 1
    return out


# The built-in menu: the Spell Forge, written by the project owner for this app (see CREDITS.md). A campaign uses
# it until the DM edits, replaces or removes the menu (then its own copy lives in the add-on's settings).
BUILTIN_MENU = Path(__file__).resolve().parents[1] / "data" / "addons" / "item-commission" / "menu.json"


@functools.cache
def _builtin_menu() -> str:
    return json.dumps(read_menu(BUILTIN_MENU.read_bytes()))


def builtin_menu() -> dict[str, Any]:
    return json.loads(_builtin_menu())


def effective_menu(settings: dict[str, Any]) -> dict[str, Any] | None:
    """The campaign's menu: its own copy, none if the DM removed it, or the built-in one."""
    if "menu" in settings:
        return settings["menu"]
    return builtin_menu()
