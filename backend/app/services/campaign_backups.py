"""Two automatic .tablet versions per campaign, keyed by its last saved change."""

import asyncio
import json
import logging
from datetime import UTC, datetime, timedelta
from io import BytesIO
from zipfile import ZipFile

from sqlalchemy import delete, func, select

from app.db import SessionLocal
from app.models import Campaign, CampaignBackup, now
from app.services import tabletfiles

log = logging.getLogger(__name__)
activity = func.coalesce(Campaign.updated_at, Campaign.created_at)


def save_due(at: datetime | None = None) -> None:
    cutoff = (at or now()) - timedelta(hours=1)
    saved = (
        select(CampaignBackup.id)
        .where(CampaignBackup.campaign_id == Campaign.id, CampaignBackup.activity_at == activity)
        .exists()
    )
    due = select(Campaign.id).where(activity <= cutoff, ~saved)
    with SessionLocal() as db:
        ids = list(db.scalars(due))
    for cid in ids:
        try:
            with SessionLocal.begin() as db:
                campaign = db.get(Campaign, cid)
                if campaign is None:
                    continue
                stamp = campaign.updated_at or campaign.created_at
                data = tabletfiles.campaign_file(db, campaign)
                with ZipFile(BytesIO(data)) as archive:
                    if archive.testzip() or not json.loads(archive.read("campaign.json")).get("campaign"):
                        raise ValueError("Invalid campaign archive")
                # Discard a stale export if someone saved while the archive was being built.
                if db.scalar(due.where(Campaign.id == cid, activity == stamp).with_for_update()) is None:
                    continue
                db.add(CampaignBackup(campaign_id=cid, activity_at=stamp, archive=data, saved_at=at or now()))
                db.flush()
                keep = (
                    select(CampaignBackup.id)
                    .where(CampaignBackup.campaign_id == cid)
                    .order_by(CampaignBackup.id.desc())
                    .limit(2)
                )
                db.execute(
                    delete(CampaignBackup)
                    .where(CampaignBackup.campaign_id == cid, CampaignBackup.id.not_in(keep))
                    .execution_options(synchronize_session=False)
                )
        except Exception:
            log.exception("Campaign %s backup failed, will retry", cid)


async def run() -> None:
    while True:
        try:
            await asyncio.to_thread(save_due)
        except Exception:
            log.exception("Campaign backup check failed, will retry")
        await asyncio.sleep(60)


def utc(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)
