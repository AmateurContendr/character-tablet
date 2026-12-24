"""FastAPI application entry point: `uv run uvicorn app.main:app --reload`."""

from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.api import (
    account,
    addons,
    admin,
    auth,
    bastions,
    books,
    characters,
    compendium,
    dm,
    factions,
    homebrew,
    join,
    notifications,
    planning,
    player,
    random_encounters,
    relationships,
    scrolls,
    scrying,
    sending,
    shops,
    social,
    srd,
    tabletop,
    timekeeping,
)
from app.config import APP_NAME
from app.db import SessionLocal, init_db
from app.services import (
    account_delete,
    touch,  # noqa: F401  (registers the updated_at listener)
)

FRONTEND_DIST = Path(os.environ.get("FRONTEND_DIST", Path(__file__).resolve().parents[2] / "frontend" / "dist"))


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    _load_homebrew()
    _switch_on_battle_map()
    _switch_on_scrying()
    _switch_on_currency()
    _initialize_shards()
    _adopt_unowned_packs()
    _settle_coins()
    _purge_deleted_accounts()
    from app.db import DATABASE_URL
    from app.services import campaign_backups

    tasks = [asyncio.create_task(_purge_hourly())]
    if DATABASE_URL != "sqlite://" and ":memory:" not in DATABASE_URL:
        tasks.append(asyncio.create_task(campaign_backups.run()))
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


def _load_homebrew() -> None:
    """Merge the homebrew saved in the database into the Library."""
    from app.content import homebrew as content_homebrew

    with SessionLocal() as db:
        content_homebrew.refresh(db)


def _switch_on_battle_map() -> None:
    """Keep the tabletop on in campaigns that used it before it became the Battle map add-on."""
    from app.services import tabletop as tabletop_service

    with SessionLocal() as db:
        tabletop_service.switch_on_where_used(db)


def _switch_on_scrying() -> None:
    """Keep Scrying on (for the DM) in campaigns that existed before it became an add-on."""
    from app.services import scrying as scrying_service

    with SessionLocal() as db:
        scrying_service.switch_on_for_existing(db)


def _switch_on_currency() -> None:
    """Campaigns with custom currencies from before the Currency add-on keep managing them."""
    from app.services import addons

    with SessionLocal() as db:
        addons.switch_on_currency_where_used(db)


def _settle_coins() -> None:
    """Every campaign uses the four base coins, and electrum only with a pack that has it (owner, 2026-12-23), also
    campaigns from before that. After _adopt_unowned_packs, so each campaign's packs are known."""
    from app.services import templates

    with SessionLocal() as db:
        templates.settle_all_coins(db)


def _initialize_shards() -> None:
    from sqlalchemy import select

    from app.models import CampaignAddon
    from app.services import addons

    with SessionLocal() as db:
        rows = db.scalars(select(CampaignAddon).where(
            CampaignAddon.key == "shard-tracker", CampaignAddon.enabled.is_(True)
        ))
        for a in rows:
            if not (a.settings or {}).get("vault_initialized"):
                addons.reconcile_shards(db, a)
        db.commit()


def _adopt_unowned_packs() -> None:
    """Content packs from before packs belonged to accounts stay with everyone (app.services.packaccess)."""
    from app.services import packaccess

    with SessionLocal() as db:
        packaccess.adopt_unowned(db)
        packaccess.link_creature_packs(db)


def _purge_deleted_accounts() -> None:
    """Delete accounts whose 10 days after "Delete my account" are over."""
    try:
        with SessionLocal() as db:
            account_delete.purge_due(db)
    except Exception:  # never stop the server over this; it runs again later
        logging.getLogger(__name__).exception("Deleting accounts whose 10 days are over failed")


async def _purge_hourly() -> None:
    while True:
        await asyncio.sleep(3600)
        _purge_deleted_accounts()


app = FastAPI(title=f"{APP_NAME} API", version="0.1.0", lifespan=lifespan)
app.include_router(auth.router)
app.include_router(auth.members)
app.include_router(auth.recovery)
app.include_router(social.friends)
app.include_router(social.invites)
app.include_router(social.campaign_invites)
app.include_router(join.router)
app.include_router(srd.public)
app.include_router(srd.router)
app.include_router(compendium.router)
app.include_router(homebrew.router)
app.include_router(books.router)
app.include_router(characters.router)
app.include_router(notifications.router)
app.include_router(notifications.scrying)
app.include_router(account.router)
app.include_router(admin.router)
app.include_router(player.router)
app.include_router(scrying.player_router)
app.include_router(addons.player_router)
app.include_router(addons.dm_router)
app.include_router(scrolls.dm_router)
app.include_router(shops.player_router)
app.include_router(shops.dm_router)
app.include_router(tabletop.player_router)
app.include_router(planning.player_router)
app.include_router(planning.dm_router)
app.include_router(random_encounters.router)
app.include_router(timekeeping.player_router)
app.include_router(timekeeping.dm_router)
app.include_router(factions.player_router)
app.include_router(factions.dm_router)
app.include_router(relationships.player_router)
app.include_router(relationships.dm_router)
app.include_router(sending.player_router)
app.include_router(sending.dm_router)
app.include_router(bastions.player_router)
app.include_router(bastions.dm_router)
app.include_router(tabletop.dm_router)
app.include_router(dm.router)


@app.get("/api/health")
def health():
    return {"ok": True}


if FRONTEND_DIST.is_dir():
    # Optional: serve the built front end from the same origin (one process to run in production).
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        candidate = (FRONTEND_DIST / path).resolve()
        if path and candidate.is_file() and FRONTEND_DIST.resolve() in candidate.parents:
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")
