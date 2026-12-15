""" "Export my data" and importing such an export: only ever the signed-in user's own data."""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, File, Response, UploadFile
from sqlalchemy.orm import Session

from app.auth.deps import current_user
from app.db import get_session
from app.models import User
from app.services import account_data, mappack, views

router = APIRouter(prefix="/api/account", tags=["account"], dependencies=[Depends(current_user)])


@router.get("/export")
def export_my_data(user: User = Depends(current_user), db: Session = Depends(get_session)):
    """One ZIP: the campaigns you run (with every map as a map pack) and your characters in other campaigns."""
    data = account_data.build_export(db, user)
    name = f"character-tablet-export-{datetime.now(UTC):%Y-%m-%d}.zip"
    return Response(
        data, media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{name}"'}
    )


@router.post("/import", status_code=201)
async def import_my_data(
    file: UploadFile = File(...), user: User = Depends(current_user), db: Session = Depends(get_session)
):
    """Restore an "Export my data" ZIP: every campaign and character comes back as a new campaign you run."""
    data = await file.read(mappack.MAX_ZIP_BYTES + 1)
    created = account_data.import_export(db, data, user)
    return [{**views.columns(c), "role": "dm", "player_id": None} for c in created]
