"""Compendium browser (SRD 5.2.1 plus personal content packs) and content-pack status."""

from __future__ import annotations

from datetime import UTC
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.homebrew import can_see, visible_owners
from app.auth.deps import current_user
from app.content import homebrew, packs
from app.db import get_session
from app.models import CompendiumBookmark, PackInstall, User
from app.services import compendium, mappack, packaccess, tabletfiles
from app.srd import catalog

router = APIRouter(prefix="/api/compendium", tags=["compendium"], dependencies=[Depends(current_user)])


class Viewer:
    """Who is asking: homebrew shows only to its maker and to people who share a campaign with them; a content pack's
    entries show to accounts that installed it and to everyone in a campaign that runs on it."""

    def __init__(self, user: User = Depends(current_user), db: Session = Depends(get_session)):
        self.user = user
        self.db = db
        self.owners = visible_owners(db, user)
        self.packs = packaccess.visible(db, user.id)

    def sees(self, key: str) -> bool:
        doc = catalog.pack_documents().get(key)
        return can_see(key, self.owners) and (doc is None or doc in self.packs)

    def rows(self, rows: list[dict]) -> list[dict]:
        return [self.mark(r) for r in rows if self.sees(r["key"])]

    def mark(self, row: dict) -> dict:
        return {**row, "mine": homebrew.owner_of(row["key"]) == self.user.id}

    def one(self, key: str, found: dict | None, what: str) -> dict:
        if not found or not self.sees(key):
            raise HTTPException(404, f"Unknown {what}")
        return found


Origin = Literal["", "srd", "app", "custom"]


def _arrange(rows: list[dict], origin: str, sort: str) -> list[dict]:
    """The Library's Source filter (SRD / App-made / User-created) and column sort, shared by every list."""
    try:
        return compendium.arrange(rows, origin, sort)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None


@router.get("/filters")
def get_filters(v: Viewer = Depends()):
    hb = catalog.homebrew()
    sources = [e["pack"] for e in (*hb.creatures, *hb.spells, *hb.items) if can_see(e["key"], v.owners)]
    return compendium.filters(sources, packs=v.packs)


@router.get("/spells")
def list_spells(
    q: str = "",
    level: int | None = None,
    school: str = "",
    cls: str = "",
    concentration: bool | None = None,
    ritual: bool | None = None,
    source: str = "",
    origin: Origin = "",
    sort: str = "",
    v: Viewer = Depends(),
):
    rows = v.rows(compendium.search_spells(q, level, school, cls, concentration, ritual, source))
    return _arrange(rows, origin, sort)


@router.get("/spells/{key}")
def get_spell(key: str, v: Viewer = Depends()):
    return v.mark(compendium.spell_detail(v.one(key, catalog.spells().get(key), "spell")))


@router.get("/weapons")
def list_weapons(
    q: str = "",
    category: str = "",
    prop: str = "",
    mastery: str = "",
    source: str = "",
    origin: Origin = "",
    sort: str = "",
    v: Viewer = Depends(),
):
    return _arrange(v.rows(compendium.search_weapons(q, category, prop, mastery, source)), origin, sort)


@router.get("/weapons/{key}")
def get_weapon(key: str, v: Viewer = Depends()):
    return v.mark(compendium.weapon_detail(v.one(key, catalog.weapons().get(key), "weapon")))


@router.get("/creatures")
def list_creatures(
    q: str = "",
    cr_min: str = "",
    cr_max: str = "",
    type: str = "",
    size: str = "",
    source: str = "",
    origin: Origin = "",
    sort: str = "",
    v: Viewer = Depends(),
):
    try:
        rows = v.rows(compendium.search_creatures(q, cr_min, cr_max, type, size, source))
    except (ValueError, ZeroDivisionError):
        raise HTTPException(422, "Challenge rating must be a number such as 2 or 1/4") from None
    return _arrange(rows, origin, sort)


@router.get("/creatures/{key}")
def get_creature(key: str, v: Viewer = Depends()):
    d = compendium.creature_detail(v.one(key, catalog.creatures().get(key), "creature"))
    if not d["portrait"]:  # a picture another of the viewer's packs gives this creature (creature_pictures)
        found = catalog.packs().creature_picture(key, v.packs, d["name"])
        if found:
            d["portrait"] = packs.file_url(*found)
    return v.mark(d)


@router.get("/potions")
def list_potions(
    q: str = "", rarity: str = "", source: str = "", origin: Origin = "", sort: str = "", v: Viewer = Depends()
):
    return _arrange(v.rows(compendium.search_potions(q, rarity, source)), origin, sort)


@router.get("/potions/{key}")
def get_potion(key: str, v: Viewer = Depends()):
    return v.mark(compendium.potion_detail(v.one(key, compendium.potions().get(key), "potion")))


@router.get("/items")
def list_items(
    q: str = "",
    kind: str = "",
    category: str = "",
    rarity: str = "",
    source: str = "",
    food: bool = False,
    storage: str = "",
    tag: str = "",
    origin: Origin = "",
    sort: str = "",
    v: Viewer = Depends(),
):
    """Every item: mundane equipment, wondrous items and other magic items (filter with kind; food=true for Food,
    with storage = a storage id and tag = a tag name of the built-in food list). origin and sort as for every list."""
    rows = v.rows(compendium.search_items(q, kind, category, rarity, source, food, storage, tag))
    return _arrange(rows, origin, sort)


@router.get("/items/{key}")
def get_item(key: str, v: Viewer = Depends()):
    return v.mark(compendium.item_detail(v.one(key, catalog.items_catalog().get(key), "item")))


@router.get("/conditions")
def list_conditions(q: str = ""):
    return compendium.search_conditions(q)


@router.get("/conditions/{key}")
def get_condition(key: str):
    c = catalog.conditions().get(key)
    if not c:
        raise HTTPException(404, "Unknown condition")
    return {"key": c["key"], "name": c["name"], "description": c.get("desc") or "", "source": compendium.SRD_SOURCE}


# --- Bookmarks: any compendium entry, per account; listed in the Bookmarks tab of Notes. ---

Kind = Literal["spells", "weapons", "creatures", "items", "potions", "conditions"]


def _entry_name(kind: str, key: str) -> str | None:
    found = {
        "spells": lambda: catalog.spells().get(key),
        "weapons": lambda: catalog.weapons().get(key),
        "creatures": lambda: catalog.creatures().get(key),
        "items": lambda: catalog.items_catalog().get(key),
        "potions": lambda: compendium.potions().get(key),
        "conditions": lambda: catalog.conditions().get(key),
    }[kind]()
    return found.get("name") if found else None


class BookmarkIn(BaseModel):
    kind: Kind
    key: str


def _bookmark_out(b: CompendiumBookmark) -> dict:
    return {"kind": b.kind, "key": b.key, "name": b.name, "created_at": b.created_at}


@router.get("/bookmarks")
def list_bookmarks(user: User = Depends(current_user), db: Session = Depends(get_session)):
    rows = db.scalars(select(CompendiumBookmark).where(CompendiumBookmark.user_id == user.id))
    return sorted((_bookmark_out(b) for b in rows), key=lambda b: (b["kind"], b["name"].lower()))


@router.post("/bookmarks", status_code=201)
def add_bookmark(body: BookmarkIn, user: User = Depends(current_user), db: Session = Depends(get_session)):
    name = _entry_name(body.kind, body.key)
    if not name:
        raise HTTPException(404, "That compendium entry doesn't exist")
    b = db.scalar(
        select(CompendiumBookmark).where(
            CompendiumBookmark.user_id == user.id,
            CompendiumBookmark.kind == body.kind,
            CompendiumBookmark.key == body.key,
        )
    )
    if not b:
        b = CompendiumBookmark(user_id=user.id, kind=body.kind, key=body.key, name=name)
        db.add(b)
        db.commit()
    return _bookmark_out(b)


@router.delete("/bookmarks/{kind}/{key}", status_code=204)
def remove_bookmark(kind: Kind, key: str, user: User = Depends(current_user), db: Session = Depends(get_session)):
    b = db.scalar(
        select(CompendiumBookmark).where(
            CompendiumBookmark.user_id == user.id, CompendiumBookmark.kind == kind, CompendiumBookmark.key == key
        )
    )
    if b:
        db.delete(b)
        db.commit()
    return Response(status_code=204)


def _status(db: Session, user: User) -> dict:
    """The packs this account can see: "installed" marks the ones on the account (the rest come with a campaign)."""
    p = catalog.packs()
    on, mine = packaccess.installed(db, user.id), packaccess.owned(db, user.id)
    seen = packaccess.visible(db, user.id)
    rows = [
        {**x, "installed": x["key"] in mine, "disabled": x["key"] in mine - on} for x in p.packs if x["key"] in seen
    ]
    return {"packs": rows, "errors": p.errors}


@router.get("/packs")
def get_packs(user: User = Depends(current_user), db: Session = Depends(get_session)):
    return _status(db, user)


@router.get("/rules")
def quick_rules():
    return catalog.quick_rules()


@router.get("/installations")
def installations(user: User = Depends(current_user), db: Session = Depends(get_session)):
    library = catalog.packs()
    mine = {i.pack_key: i for i in db.scalars(select(PackInstall).where(PackInstall.user_id == user.id))}
    rows = []
    for entry in library.packs:
        key = entry["key"]
        if key not in mine:
            continue
        install = mine[key]
        path, _ = library.sources[key]
        try:
            size = path.stat().st_size + sum(
                f.stat().st_size for f in packs.files_dir(path).rglob("*") if f.is_file() and not f.is_symlink()
            )
        except OSError:
            size = None
        kinds = {k for k, count in entry["counts"].items() if count}
        if kinds.intersection({"statblocks", "statblocks_built_in", "creature_pictures"}):
            kinds -= {"statblocks", "statblocks_built_in", "creature_pictures"}
            kinds.add("creatures")
        if entry["addons"]:
            kinds.add("add-ons")
        if entry["coins"]:
            kinds.add("currency")
        rows.append(
            {
                "key": key,
                "name": entry["name"],
                "disabled": install.disabled,
                "bytes": size,
                "installed_at": install.created_at.replace(tzinfo=UTC),
                "types": sorted(k.replace("_", " ").capitalize() for k in kinds),
            }
        )
    return rows


class InstallationUpdate(BaseModel):
    disabled: bool


@router.patch("/installations/{key}", status_code=204)
def change_installation(
    key: str, body: InstallationUpdate, user: User = Depends(current_user), db: Session = Depends(get_session)
):
    row = db.scalar(select(PackInstall).where(PackInstall.user_id == user.id, PackInstall.pack_key == key))
    if row is None:
        raise HTTPException(404, "Pack is not installed on your account")
    row.disabled = body.disabled
    db.commit()


@router.post("/packs/reload")
def reload_packs(user: User = Depends(current_user), db: Session = Depends(get_session)):
    """Re-read the pack files after editing them. A pack file copied into the folder by hand goes to everyone, as
    packs did before they belonged to accounts."""
    catalog.reload_packs()
    packaccess.adopt_unowned(db)
    return _status(db, user)


@router.post("/packs", status_code=201)
def add_pack(body: packs.PackFile, user: User = Depends(current_user), db: Session = Depends(get_session)):
    """Install an uploaded pack on this account (anyone may: a pack is theirs until a campaign uses it)."""
    packaccess.check_includes(db, user, [body])
    entry = packaccess.store(db, user, body)
    return {**_status(db, user), "file": entry["file"]}


@router.get("/packs/{key}/files/{rel:path}")
def pack_picture(key: str, rel: str, user: User = Depends(current_user), db: Session = Depends(get_session)):
    """A picture of a loaded pack (an item's picture or a creature's portrait)."""
    if key not in packaccess.visible(db, user.id):
        raise HTTPException(404, "No such picture")
    path, pack = tabletfiles.pack_source(key)
    if rel not in pack.files():
        raise HTTPException(404, "No such picture")
    blob = packs.read_file(path, rel)
    if blob is None:
        raise HTTPException(404, "No such picture")
    try:
        kind = mappack.sniff_image(blob)
    except HTTPException:
        raise HTTPException(404, "No such picture") from None
    headers = {"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600"}
    return Response(blob, media_type=mappack.IMAGE_MEDIA[kind], headers=headers)


@router.get("/packs/{key}/file")
def pack_download(key: str, user: User = Depends(current_user), db: Session = Depends(get_session)):
    """A loaded pack as a .tabletpack file, to take it to another device."""
    packaccess.require_installed(db, user, key, "export")
    _, pack = tabletfiles.pack_source(key)
    name = tabletfiles.download_name(pack.name, tabletfiles.PACK_EXT)
    return Response(
        tabletfiles.pack_file(key),
        media_type=tabletfiles.MEDIA_TYPE,
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )


@router.delete("/packs/{key}", status_code=204)
def delete_pack(key: str, user: User = Depends(current_user), db: Session = Depends(get_session)):
    """Take a pack off your account. Campaigns that run on it keep it until their DM switches it off."""
    packaccess.uninstall(db, user, key)
