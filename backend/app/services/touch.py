"""Keep Campaign.updated_at current: any saved change to a campaign's objects counts as an update."""

from __future__ import annotations

from sqlalchemy import event
from sqlalchemy.orm import Session

from app.models import Campaign, CampaignBackup, Notification, PendingCampaign, now


def _campaign_id(obj: object) -> int | None:
    if isinstance(obj, Campaign):
        return obj.id
    if isinstance(obj, (Notification, CampaignBackup, PendingCampaign)):  # No campaign edit
        return None
    cid = getattr(obj, "campaign_id", None)
    if cid is None:
        for parent in ("map", "encounter"):  # pins and encounter rows carry no campaign_id of their own
            cid = getattr(getattr(obj, parent, None), "campaign_id", None)
            if cid is not None:
                break
    return cid if isinstance(cid, int) else None


@event.listens_for(Session, "before_flush")
def _touch(session: Session, _ctx, _instances) -> None:
    changed = [*session.new, *session.deleted, *(o for o in session.dirty if session.is_modified(o))]
    ids = {_campaign_id(o) for o in changed}
    ids.discard(None)
    if not ids:
        return
    stamp = now()
    with session.no_autoflush:
        for cid in ids:
            c = session.get(Campaign, cid)
            if c is not None and c not in session.deleted:
                c.updated_at = stamp
