""" "Export my data", importing such an export, and "Delete my account": only ever the signed-in user's own data."""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.auth import service
from app.auth import settings as cfg
from app.auth.deps import current_user
from app.db import get_session
from app.models import User
from app.services import account_data, account_delete, mappack, tabletfiles, views

router = APIRouter(prefix="/api/account", tags=["account"], dependencies=[Depends(current_user)])


@router.get("/export")
def export_my_data(user: User = Depends(current_user), db: Session = Depends(get_session)):
    """One ZIP: the campaigns you run (with every map as a map pack) and your characters in other campaigns."""
    data = account_data.build_export(db, user)
    name = f"dungeon-tablet-{datetime.now(UTC):%Y-%m-%d}{tabletfiles.BACKUP_EXT}"
    return Response(
        data, media_type=tabletfiles.MEDIA_TYPE, headers={"Content-Disposition": f'attachment; filename="{name}"'}
    )


@router.post("/import-file", status_code=201)
async def import_any_file(
    file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_session)
):
    """The one Import: a .tablet campaign, a .tabletbackup (Export my data) or a .tabletpack content pack, found
    from what is inside the file (older .json and .zip exports work too)."""
    return tabletfiles.import_any(db, await file.read(mappack.MAX_ZIP_BYTES + 1), user)


@router.post("/import-campaign", status_code=201)
async def import_campaign_file(
    file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_session)
):
    """Only a campaign file (.tablet, or an older campaign JSON): the New campaign page's import."""
    c = tabletfiles.import_campaign_bytes(db, await file.read(mappack.MAX_ZIP_BYTES + 1), user)
    return {**views.columns(c), "role": "dm", "player_id": None}


@router.post("/import", status_code=201)
async def import_my_data(
    file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_session)
):
    """Restore an "Export my data" ZIP: every campaign and character comes back as a new campaign you run."""
    data = await file.read(mappack.MAX_ZIP_BYTES + 1)
    created = account_data.import_export(db, data, user)
    return [{**views.columns(c), "role": "dm", "player_id": None} for c in created]


class DeleteAccountIn(BaseModel):
    confirm: str = Field(max_length=320)  # the account's user name, typed to confirm


@router.get("/delete-plan")
def delete_plan(user: User = Depends(current_user), db: Session = Depends(get_session)):
    """What "Delete my account" would remove and what it would leave with other DMs."""
    return {**account_delete.plan(db, user), "grace_days": account_delete.GRACE_DAYS}


@router.post("/delete")
def delete_my_account(
    body: DeleteAccountIn, response: Response, user: User = Depends(current_user), db: Session = Depends(get_session)
):
    """Schedule the signed-in account for deletion in 10 days and sign it out everywhere. Signing in again before
    then keeps it. The user name must be typed to confirm."""
    if not user.username_key or service.username_key(body.confirm) != user.username_key:
        raise HTTPException(422, "Type your user name exactly to confirm")
    plan = account_delete.plan(db, user)
    when = account_delete.schedule(db, user)
    response.delete_cookie(cfg.COOKIE_NAME, path="/")
    return {**plan, "delete_after": when.isoformat(), "grace_days": account_delete.GRACE_DAYS}
