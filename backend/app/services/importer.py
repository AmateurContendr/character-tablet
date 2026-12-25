"""Import a whole campaign from one JSON file (locations, players, NPCs, items, session log).

The file is the DM's own data. Nothing in it is checked against or added to the SRD; it lands in the database like
anything typed into the app. The format is documented in docs/campaign-import.md. Everything is created in one
transaction: if any entry is invalid, nothing is imported.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime
from typing import Any, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import schemas as S
from app.content.packs import PackFile
from app.models import (
    NPC,
    Campaign,
    Currency,
    Item,
    Location,
    LoreDocument,
    Membership,
    Player,
    PlayerNoteEntry,
    User,
)
from app.services import loot, money, packaccess
from app.services import timekeeping as tk


class _Entry(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class ImportLocation(_Entry):
    name: str = Field(min_length=1, max_length=200)
    parent: str | None = None
    revealed: bool = False
    details: str = ""
    dm_notes: str = ""
    source: str = ""
    nicknames: list[str] = []
    population: str = Field(default="", max_length=80)
    population_stats: str = ""
    loot_coins: dict[str, int] = {}  # coins lying there for players to claim


class ImportedPlayerNote(_Entry):
    kind: Literal["player_note", "dm_note", "message", "player_change"]
    body: str
    dm_only: bool = False
    created_at: datetime | None = None


class ImportPlayer(S.PlayerIn):
    note_entries: list[ImportedPlayerNote] = []
    location: str | None = None
    coins: dict[str, int] = {}
    # In a .tablet file: the character's picture, a file under portraits/ next to campaign.json. A bare campaign
    # JSON file has no pictures, so there it is ignored.
    portrait: str | None = Field(default=None, max_length=200, pattern=r"^portraits/[A-Za-z0-9._-]+$")


class ImportNpc(S.NpcIn):
    location: str | None = None
    source: str = ""
    coins: dict[str, int] = {}


class ImportItem(_Entry):
    name: str = Field(min_length=1, max_length=200)
    type: str = "gear"
    quantity: int = Field(default=1, ge=1)
    weight: float = Field(default=0, ge=0)
    value_cp: int = Field(default=0, ge=0)
    rarity: str = ""
    requires_attunement: bool = False
    description: str = ""
    magic_properties: str = ""
    shared: bool = False
    owner: str | None = None  # a player or NPC name; otherwise read from the description, else the party fund
    location: str | None = None  # or lying at this location (not carried by anyone)
    found_at: str | None = None  # the location a player first obtained it at
    claimable: bool = False  # with `location`: loot players there may claim
    in_vault: bool = False  # unrecovered shard items stay hidden on round trips


class LedgerEntry(_Entry):
    """One dated money movement: coins from one holder to another. A holder is a player or NPC name, "party fund",
    or "world" (coins entering or leaving the game, such as loot found or a purchase)."""

    date: str = Field(min_length=4, max_length=40)  # "2025-06-28" or an ISO date and time
    from_: str = Field(default="world", alias="from", max_length=200)
    to: str = Field(default="world", max_length=200)
    coins: dict[str, int] = Field(min_length=1)
    reason: str = Field(default="", max_length=2000)

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, populate_by_name=True)

    @field_validator("date")
    @classmethod
    def _date(cls, v: str) -> str:
        _when(v)
        return v

    @field_validator("coins")
    @classmethod
    def _positive(cls, v: dict[str, int]) -> dict[str, int]:
        if any(n <= 0 for n in v.values()):
            raise ValueError("coin amounts must be positive (swap from and to for money going the other way)")
        return v


def _when(text: str) -> datetime:
    try:
        d = datetime.fromisoformat(text)
    except ValueError:
        raise ValueError(f"{text!r} isn't a date (use YYYY-MM-DD)") from None
    if d.tzinfo is None:
        # A bare date is taken as midday UTC, so it shows as that day in any time zone near UTC.
        d = d.replace(hour=12, tzinfo=UTC) if len(text.strip()) <= 10 else d.replace(tzinfo=UTC)
    return d


class StoryNote(_Entry):
    date: str = ""
    title: str = ""
    summary: str = ""


EXPORT_FORMAT = "character-tablet-campaign/1"


class ImportAddon(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: str = Field(min_length=1, max_length=40)
    visible_to_players: bool = False


class CampaignImport(BaseModel):
    # Unknown top-level keys (such as a "_format" comment) are ignored; entries themselves are strict.
    model_config = ConfigDict(extra="ignore")
    # Set by the app's own export. Hand-written files leave it out, and then a character's "notes" are taken to be
    # the DM's notes (see below); in an export, "notes" are the player's own and "dm_notes" the DM's.
    format: str | None = None
    campaign: S.CampaignIn
    current_location: str | None = None
    currencies: list[S.CurrencyIn] = []
    party_fund_coins: dict[str, int] = {}
    locations: list[ImportLocation] = []
    players: list[ImportPlayer] = []
    npcs: list[ImportNpc] = []
    items: list[ImportItem] = []
    story_notes: list[StoryNote] = []
    open_items: list[str] = []
    # Lore documents (who they're shared with isn't exported: imported ones start unshared).
    lore: list[S.LoreIn] = []
    # Coin history, oldest first. When present, characters' and the party fund's coins are their balances after it
    # (any difference is booked as one "Imported" entry).
    ledger: list[LedgerEntry] = []
    # The Calendar add-on: switched on with this calendar, date, named days and events.
    calendar: tk.CalendarSetup | None = None
    # Content packs bundled into the file so it carries everything the campaign needs (whole pack.json objects;
    # pictures, maps and trackers of a pack aren't carried). Each is installed on the importing account unless it
    # already has a pack of that name, and the campaign runs on it.
    packs: list[PackFile] = []
    # Names of other packs the campaign runs on: linked if the importing account has them installed.
    uses_packs: list[str] = []
    # Add-ons switched on in the campaign (the Calendar has its own block above). A pack-only add-on is switched on
    # only if one of the campaign's packs unlocks it; unknown keys are skipped.
    addons: list[ImportAddon] = []


_OWNER_HINT = re.compile(r"(?:\bGift to|\bOwner:)\s+([A-Z][\w'-]*)")


def _notes(data: CampaignImport) -> str:
    parts = [data.campaign.notes.strip()] if data.campaign.notes.strip() else []
    if data.story_notes:
        lines = [f"- {n.date} {n.title}: {n.summary}".replace("  ", " ").strip() for n in data.story_notes]
        parts.append("Session log\n" + "\n".join(lines))
    if data.open_items:
        parts.append("Open items\n" + "\n".join(f"- {x}" for x in data.open_items))
    return "\n\n".join(parts)


def _unique(names: list[str], what: str) -> None:
    seen: set[str] = set()
    for n in names:
        if n.lower() in seen:
            raise HTTPException(422, f"Two {what} are named {n!r}; names must be unique in an import")
        seen.add(n.lower())


def _replay_ledger(db: Session, cid: int, ledger: list[LedgerEntry], creatures: dict[str, Any], fund, known) -> None:
    def ref(name: str, n: int) -> str:
        key = name.strip().lower()
        if key in ("", "world"):
            return "world"
        if key == "party fund":
            return f"container:{fund.id}"
        row = creatures.get(key)
        if row is None:
            raise HTTPException(
                422, f"ledger entry {n}: unknown holder {name!r} (a character, 'party fund' or 'world')"
            )
        return f"creature:{row.id}"

    for n, e in enumerate(ledger, start=1):
        unknown = sorted(set(e.coins) - known)
        if unknown:
            raise HTTPException(422, f"ledger entry {n}: unknown currencies {unknown}")
        src, dst = ref(e.from_, n), ref(e.to, n)
        try:
            rows = money.transfer_coins(db, cid, src, dst, e.coins, reason=e.reason, allow_change=False)
        except money.MoneyError as err:
            raise HTTPException(422, f"ledger entry {n} ({e.date}): {err}") from None
        when = _when(e.date)
        for t in rows:
            t.timestamp = when


def _import_calendar(db: Session, cid: int, setup: tk.CalendarSetup) -> None:
    from app.domain.calendar import CalendarError
    from app.models import CampaignAddon

    try:
        cfg = tk.from_setup(setup, datetime.now(UTC).year)
    except CalendarError as e:
        raise HTTPException(422, f"calendar: {e}") from None
    db.add(
        CampaignAddon(
            campaign_id=cid, key=tk.CALENDAR, enabled=True, visible_to_players=True, settings={"calendar": cfg}
        )
    )


def _link_packs(db: Session, cid: int, data: CampaignImport, user: User, written: list[str]) -> dict[str, str]:
    """Install the bundled packs this account lacks, and make the campaign run on them and on the named packs the
    account has. Pack files are written last, once everything else in the file has been checked."""
    from app.content import packs as content_packs
    from app.models import CampaignPack
    from app.services import packaccess

    # A pack switched off on the account is still the account's: don't overwrite it from the file.
    mine = packaccess.owned(db, user.id)
    keys: list[str] = []
    from app.srd import catalog

    resolved = {}
    remapped = {}
    pending = list(data.packs)
    while pending:
        pack = next(
            (
                p
                for p in pending
                if all(
                    content_packs.slug(n) in resolved or packaccess.owned_by_name(db, user.id, n) for n in p.includes
                )
            ),
            None,
        )
        if pack is None:
            raise HTTPException(422, "Included content packs need their dependencies installed")
        pending.remove(pack)
        requested = content_packs.document_key(pack)
        key = requested if requested in mine else None
        if key is None:
            before = set(catalog.packs().sources)
            row = packaccess.store(db, user, pack, commit=False, dependency_keys=resolved, match_name=False)
            key = row["key"]
            if key not in before:
                written.append(key)
        resolved[content_packs.slug(pack.name)] = key
        keys.append(key)
        if requested != key:
            actual = catalog.packs().sources[key][1]
            for sb in pack.statblocks:
                remapped[content_packs.statblock_key(pack, sb["key"])] = content_packs.statblock_key(actual, sb["key"])
            for entry in [*pack.spells, *pack.weapons, *pack.items, *pack.creatures]:
                slug = content_packs.slug(entry.name)
                remapped[f"{requested}_{slug}"] = f"{key}_{slug}"
    mine = packaccess.owned(db, user.id) | set(keys)
    for name in data.uses_packs:
        if name in mine:
            keys.append(name)
        else:
            choices = packaccess.owned_by_name(db, user.id, name)
            if choices:
                keys.append(choices[-1])
    # A pack built on other packs brings them too, when they are on the account or in the file.
    extra = [k for k in sorted(packaccess.with_includes(keys)) if k in mine and k not in keys]
    for key in dict.fromkeys(keys + extra):
        db.add(CampaignPack(campaign_id=cid, pack_key=key))
    return remapped


def _switch_on_addons(db: Session, cid: int, rows: list[ImportAddon]) -> None:
    from app.models import CampaignAddon
    from app.services import addons

    for row in rows:
        if row.key not in addons.KEYS or not addons.is_unlocked(db, cid, row.key):
            continue
        a = addons.get_addon(db, cid, row.key)
        if a is None:
            a = CampaignAddon(campaign_id=cid, key=row.key, settings={})
            db.add(a)
        a.enabled = True
        a.visible_to_players = row.visible_to_players
        db.flush()
        if row.key == "shard-tracker":
            addons.reconcile_shards(db, a)


def import_campaign(db: Session, data: CampaignImport, user: User, commit: bool = True) -> Campaign:
    """With commit=False the caller commits (several imports in one transaction)."""
    from app.api.dm import _creature_data, _log_item_arrival, create_campaign
    from app.services import roles, templates

    roles.require_can_create(user)
    _unique([x.name for x in data.locations], "locations")
    _unique([x.name for x in data.players] + [x.name for x in data.npcs], "characters")

    new_packs: list[str] = []
    try:
        campaign = create_campaign(db, S.CampaignIn(**{**data.campaign.model_dump(), "notes": _notes(data)}))
        campaign.imported_at = campaign.created_at
        cid = campaign.id
        db.add(Membership(campaign_id=cid, user_id=user.id, role="dm"))
        # Link packs before validating character stat blocks; rewrite references if an imported pack gets a new ID.
        remapped = _link_packs(db, cid, data, user, new_packs)
        db.flush()

        # Locations: create all, then link parents by name.
        locs: dict[str, Location] = {}
        for x in data.locations:
            dm_notes = "\n\n".join(p for p in (x.dm_notes, f"Source: {x.source}" if x.source else "") if p)
            loc = Location(
                campaign_id=cid,
                name=x.name,
                details=x.details,
                dm_notes=dm_notes,
                revealed=x.revealed,
                nicknames=x.nicknames,
                population=x.population,
                population_stats=x.population_stats,
            )
            db.add(loc)
            locs[x.name.lower()] = loc
        db.flush()
        for x in data.locations:
            if x.parent:
                parent = locs.get(x.parent.lower())
                if parent is None:
                    raise HTTPException(422, f"Location {x.name!r}: unknown parent {x.parent!r}")
                locs[x.name.lower()].parent_id = parent.id

        def loc_id(name: str | None, who: str) -> int | None:
            if not name:
                return None
            loc = locs.get(name.lower())
            if loc is None:
                raise HTTPException(422, f"{who}: unknown location {name!r}")
            return loc.id

        creatures: dict[str, Any] = {}
        known = {c.abbreviation for c in db.scalars(select(Currency).where(Currency.campaign_id == cid))}
        for cur in data.currencies:
            if cur.abbreviation not in known:
                db.add(Currency(campaign_id=cid, standard=False, **cur.model_dump(exclude={"rate", "rate_coin"})))
                known.add(cur.abbreviation)
        db.flush()
        if data.current_location:
            campaign.current_location_id = loc_id(data.current_location, "current_location")

        creatures: dict[str, Any] = {}
        coins: list[tuple[Any, dict[str, int]]] = []
        for p in data.players:
            player_data = p.model_dump(exclude={"location", "coins", "portrait", "note_entries"})
            for spell in player_data["spells"]:
                if spell["srd_key"] in remapped:
                    spell["srd_key"] = remapped[spell["srd_key"]]
            fields = _creature_data(db, cid, S.PlayerIn(**player_data))
            fields["location_id"] = loc_id(p.location, f"Player {p.name!r}") or fields.get("location_id")
            if data.format is None:
                # A hand-written file: a character's "notes" are the DM's notes on them and players never see them.
                # The player's own notes start empty.
                fields["dm_notes"] = "\n\n".join(
                    x for x in (fields.get("dm_notes") or "", fields.get("notes") or "") if x
                )
                fields["notes"] = ""
            row = Player(campaign_id=cid, **fields)
            db.add(row)
            db.flush()
            for entry in p.note_entries:
                created = entry.created_at
                if created is not None and created.tzinfo is not None:
                    created = created.astimezone(UTC)
                db.add(PlayerNoteEntry(
                    campaign_id=cid, player_id=row.id, kind=entry.kind, body=entry.body,
                    dm_only=entry.dm_only or entry.kind == "dm_note", created_at=created,
                ))
            creatures[p.name.lower()] = row
            coins.append((row, p.coins))
        for n in data.npcs:
            npc_data = n.model_dump(exclude={"location", "source", "coins"})
            if npc_data["statblock_key"] in remapped:
                npc_data["statblock_key"] = remapped[npc_data["statblock_key"]]
            body = S.NpcIn(**npc_data)
            fields = _creature_data(db, cid, body)
            fields["location_id"] = loc_id(n.location, f"NPC {n.name!r}") or fields.get("location_id")
            if n.source:
                fields["tags"] = [*fields.get("tags", []), f"source:{n.source}"]
            row = NPC(campaign_id=cid, **fields)
            db.add(row)
            creatures[n.name.lower()] = row
            coins.append((row, n.coins))
        db.flush()
        for row in creatures.values():
            money.inventory_container(db, row)

        fund = money.party_fund(db, cid)
        _replay_ledger(db, cid, data.ledger, creatures, fund, known)
        # Coins arrive from outside the party, like loot, so each balance gets a ledger entry (after any coin
        # history in the file, only the difference to the balance it ends on).
        for row, purse in [*coins, (fund, data.party_fund_coins)]:
            purse = {a: n for a, n in purse.items() if n}
            unknown = sorted(set(purse) - known)
            if unknown:
                raise HTTPException(422, f"{row.name}: unknown currencies {unknown}")
            ref = f"container:{row.id}" if row is fund else f"creature:{row.id}"
            have = money.balances(db, cid, ref)
            gain = {a: n - have.get(a, 0) for a, n in purse.items() if n > have.get(a, 0)}
            loss = {a: n - purse.get(a, 0) for a, n in have.items() if n > purse.get(a, 0)}
            if gain:
                money.transfer_coins(db, cid, "world", ref, gain, reason="Imported")
            if loss:
                money.transfer_coins(db, cid, ref, "world", loss, reason="Imported", allow_change=False)
        for x in data.locations:
            pile_coins = {a: n for a, n in x.loot_coins.items() if n}
            if unknown := sorted(set(pile_coins) - known):
                raise HTTPException(422, f"Location {x.name!r}: unknown currencies {unknown}")
            if pile_coins:
                pile = loot.coin_pile(db, locs[x.name.lower()].id, create=True)
                money.transfer_coins(db, cid, "world", f"container:{pile.id}", pile_coins, reason="Imported")
        for it in data.items:
            lying = it.location and it.owner is None and not it.in_vault
            drop = {"owner", "location", "in_vault", "found_at"} | (set() if lying else {"claimable"})
            found_id = loc_id(it.found_at, f"Item {it.name!r}")
            if it.in_vault:
                item = Item(
                    campaign_id=cid,
                    source="custom",
                    container_id=money.vault(db, cid).id,
                    found_location_id=found_id,
                    **it.model_dump(exclude=drop),
                )
                db.add(item)
                db.flush()
                _log_item_arrival(db, item, "Imported")
                continue
            if it.location and it.owner is None:
                item = Item(
                    campaign_id=cid,
                    source="custom",
                    location_id=loc_id(it.location, f"Item {it.name!r}"),
                    found_location_id=found_id,
                    **it.model_dump(exclude=drop),
                )
                db.add(item)
                db.flush()
                _log_item_arrival(db, item, "Imported")
                continue
            owner_name = it.owner
            if owner_name is None:
                m = _OWNER_HINT.search(it.description)
                owner_name = m.group(1) if m and m.group(1).lower() in creatures else None
            if owner_name is not None and owner_name.lower() not in creatures:
                raise HTTPException(422, f"Item {it.name!r}: unknown owner {owner_name!r}")
            container = money.inventory_container(db, creatures[owner_name.lower()]) if owner_name else fund
            item = Item(
                campaign_id=cid,
                source="custom",
                container_id=container.id,
                found_location_id=found_id,
                **it.model_dump(exclude=drop),
            )
            db.add(item)
            db.flush()
            _log_item_arrival(db, item, "Imported")
        for doc in data.lore:
            db.add(LoreDocument(campaign_id=cid, shared_with=[], **doc.model_dump()))
        if data.calendar is not None:
            _import_calendar(db, cid, data.calendar)
        db.flush()
        _switch_on_addons(db, cid, data.addons)
        db.flush()
        templates.settle_coins(db, cid)  # electrum, if its packs add it or someone holds some
        if commit:
            db.commit()
            packaccess.link_creature_packs(db)
        else:
            db.flush()
    except Exception:
        db.rollback()
        _forget_packs(new_packs)
        raise
    return campaign


def _forget_packs(keys: list[str]) -> None:
    """Delete pack files an import wrote before it failed (nobody has them: the transaction was rolled back)."""
    if not keys:
        return
    from app.content import packs as content_packs
    from app.srd import catalog

    for key in keys:
        entry = next((p for p in catalog.packs().packs if p["key"] == key), None)
        if entry is not None:
            content_packs.delete_file(entry["file"])
    catalog.reload_packs()
