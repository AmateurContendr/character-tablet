""" "Export my data" and restoring such an export, for the signed-in user (not tied to one campaign)."""

from __future__ import annotations

import os
import tempfile
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from starlette.background import BackgroundTask

from app.auth.deps import current_user
from app.db import get_session
from app.services import userdata
from app.services.mappack import MapPackError

router = APIRouter(prefix="/api/account", tags=["account"], dependencies=[Depends(current_user)])
DB = Depends(get_session)


@router.get("/export")
def export_my_data(request: Request, db: Session = DB):
    """One ZIP with the user's campaigns (as DM), their characters elsewhere, notes, and every map as a map pack."""
    fd, path = tempfile.mkstemp(suffix=".zip", prefix="ct-export-")
    try:
        with os.fdopen(fd, "wb") as out:
            userdata.export_user(db, request.state.user, out)
    except Exception:
        os.unlink(path)
        raise
    name = f"character-tablet-export-{datetime.now(UTC):%Y-%m-%d}.zip"
    return FileResponse(
        path,
        media_type="application/zip",
        filename=name,
        headers={"Cache-Control": "no-store"},
        background=BackgroundTask(os.unlink, path),
    )


@router.post("/import", status_code=201)
async def import_my_data(request: Request, file: UploadFile = File(...), db: Session = DB):
    """Restore a ZIP made by Export my data: each campaign comes back as a new campaign you run, with its maps."""
    with tempfile.TemporaryFile() as tmp:
        size = 0
        while chunk := await file.read(1024 * 1024):
            size += len(chunk)
            if size > userdata.MAX_EXPORT_UPLOAD_BYTES:
                raise HTTPException(413, "That file is too large (500 MB max)")
            tmp.write(chunk)
        tmp.seek(0)
        try:
            return userdata.import_user(db, request.state.user, tmp)
        except MapPackError as e:
            raise HTTPException(422, str(e)) from None
