"""Campaign templates and pack places (owner's spec, 2026-12-16).

A content pack can offer campaign templates (content.packs.PackTemplate). Create New Campaign lists the templates of
the packs on the DM's account. Choosing one makes the campaign run on that pack and the packs it includes, switches
the template's add-ons on, picks its calendar, sets the coins the campaign uses and adds the pack's locations.

Coins: every campaign uses BASE_COINS (owner's choice, 2026-12-23; it was gold only before). A pack can add standard
coins for its campaigns (content.packs.PackFile.coins), and so can a template. Electrum is never built in: it comes
from a pack (owner, 2026-12-23).
"""

from __future__ import annotations

from datetime import date
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.content import packs
from app.models import Campaign, CampaignAddon, CoinBalance, Currency, Location
from app.services import addons, money, packaccess

# The standard coins every campaign uses. Change this list to change them everywhere.
BASE_COINS = ["pp", "gp", "sp", "cp"]


def find(key: str) -> tuple[str, packs.PackTemplate]:
    """A template by its key ("<pack key>:<index>"): (its pack's key, the template)."""
    from app.srd import catalog

    pack_key, _, raw = key.rpartition(":")
    src = catalog.packs().sources.get(pack_key)
    if src is None or not raw.isdigit() or int(raw) >= len(src[1].templates):
        raise HTTPException(404, "That campaign template isn't in your content packs")
    return pack_key, src[1].templates[int(raw)]


def use_coins(db: Session, cid: int, coins: list[str]) -> None:
    """Make BASE_COINS and these standard coins the ones the campaign uses (custom currencies are left as they are)."""
    for abbr, c in money.currencies(db, cid).items():
        if c.standard:
            c.active = abbr in BASE_COINS or abbr in coins


def default_coins(db: Session, cid: int) -> list[str]:
    return packaccess.campaign_coins(db, cid) or BASE_COINS


def settle_coins(db: Session, cid: int) -> bool:
    """Set the standard coins a campaign uses: BASE_COINS, the ones its content packs (or their templates) add, and any
    it still holds, so nobody's coins disappear. Electrum therefore comes only with a pack that has it, such as a
    setting's. Custom currencies are left alone. Does nothing once the Currency add-on is back: then the DM's choice
    stands. Returns whether anything changed."""
    from app.srd import catalog

    if "currency" not in addons.COMING_SOON:
        return False
    want = set(BASE_COINS) | set(packaccess.campaign_coins(db, cid))
    sources = catalog.packs().sources
    for key in packaccess.of_campaign(db, cid) & set(sources):
        for t in sources[key][1].templates:
            want |= set(t.coins)
    held = set(
        db.scalars(
            select(Currency.abbreviation)
            .join(CoinBalance, CoinBalance.currency_id == Currency.id)
            .where(Currency.campaign_id == cid, CoinBalance.amount > 0)
        )
    )
    changed = False
    for abbr, c in money.currencies(db, cid).items():
        if c.standard and money.is_active(c) != (abbr in want | held):
            c.active = abbr in want | held
            changed = True
    return changed


def settle_all_coins(db: Session) -> int:
    """At startup: bring every campaign's coins in line (see settle_coins). Returns how many campaigns changed."""
    n = sum(settle_coins(db, cid) for cid in db.scalars(select(Campaign.id)).all())
    if n:
        db.commit()
    return n


def add_pack_locations(db: Session, cid: int, pack_key: str) -> int:
    """Add a pack's locations to a campaign, skipping names the campaign already has. Returns how many it added."""
    from app.srd import catalog

    src = catalog.packs().sources.get(pack_key)
    if src is None:
        raise HTTPException(404, "That content pack isn't loaded")
    have = {loc.name: loc for loc in db.scalars(select(Location).where(Location.campaign_id == cid))}
    added = 0
    for p in src[1].locations:
        if p.name in have:
            continue
        loc = Location(
            campaign_id=cid,
            name=p.name,
            details=p.details,
            dm_notes=p.dm_notes,
            nicknames=list(p.nicknames),
            population=p.population,
            revealed=p.revealed,
        )
        db.add(loc)
        have[p.name] = loc
        added += 1
    db.flush()
    for p in src[1].locations:
        if p.parent and have[p.name].parent_id is None and p.parent in have:
            have[p.name].parent_id = have[p.parent].id
    return added


def _calendar_key(pack_key: str, name: str) -> str | None:
    from app.srd import catalog

    keys = packaccess.with_includes([pack_key])
    by_source = {p["key"]: p["name"] for p in catalog.packs().packs if p["key"] in keys}
    for c in catalog.packs().calendars:
        if c["name"] == name and c["source"] in by_source.values():
            return c["key"]
    return None


def apply(db: Session, cid: int, key: str) -> dict[str, Any]:
    """Set a new campaign up from a template (the campaign already runs on the template's pack)."""
    from app.services import timekeeping as tk

    pack_key, t = find(key)
    for spec in t.addons:
        if spec.key == "combat":  # Legacy templates; Combat is always available now.
            continue
        a = addons.get_addon(db, cid, spec.key)
        if a is None:
            a = CampaignAddon(campaign_id=cid, key=spec.key, settings={})
            db.add(a)
            db.flush()  # the session doesn't autoflush: the calendar lookup below must see it
        a.enabled = True
        a.visible_to_players = spec.visible_to_players
        if spec.key == "shard-tracker":
            addons.reconcile_shards(db, a)
    if t.calendar:
        ck = _calendar_key(pack_key, t.calendar)
        if ck is None:
            raise HTTPException(422, f"The template's calendar {t.calendar!r} isn't in its content packs")
        cal = addons.get_addon(db, cid, "calendar")
        if cal is None:
            cal = CampaignAddon(campaign_id=cid, key="calendar", enabled=True, visible_to_players=False, settings={})
            db.add(cal)
        cal.enabled = True
        cfg = tk.choose(tk.CalendarChoice(kind="pack", pack_key=ck, year=t.calendar_year), date.today().year)
        addons.set_settings(cal, calendar=cfg)
    use_coins(db, cid, t.coins or default_coins(db, cid))
    added = add_pack_locations(db, cid, pack_key) if t.locations else 0
    return {"template": t.name, "locations": added}
