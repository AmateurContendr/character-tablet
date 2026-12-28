"""Request guards: who is signed in, and what they may open.

- Every API route except /api/health, /api/auth/*, /api/join/* and /api/srd/meta needs a signed-in user.
- DM routes need a DM membership in the campaign the URL points at (found from `cid`, or from the object `id`).
- Player routes (/api/campaigns/{cid}/as-player/{pid}) need that player's membership, or DM of the campaign
  (so the DM can preview what a player sees).
- Requests that change data must carry the X-Character-Tablet header. Browsers won't send a custom header
  cross-site without CORS permission (which the app never grants; other sites may only read /api/join/hello), so
  other sites can't submit forms here.
"""

from __future__ import annotations

from typing import Any

from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import access, service
from app.auth import settings as cfg
from app.db import get_session
from app.models import (
    Container,
    Creature,
    Currency,
    Encounter,
    Item,
    Location,
    LootLogEntry,
    Map,
    Membership,
    Participant,
    PendingCampaign,
    Pin,
    Scene,
    Token,
    Transaction,
    User,
)

UNSAFE = {"POST", "PUT", "PATCH", "DELETE"}


def check_csrf(request: Request) -> None:
    if request.method in UNSAFE and request.headers.get(cfg.CSRF_HEADER) != "1":
        raise HTTPException(403, f"Missing {cfg.CSRF_HEADER} header")


def signed_in_user(request: Request, db: Session = Depends(get_session)) -> User:
    """Anyone signed in, including someone who still has to choose a user name."""
    check_csrf(request)
    user = access.request_user(db, request)
    if user is None:
        raise HTTPException(401, "Sign in first")
    request.state.user = user
    return user


def current_user(user: User = Depends(signed_in_user)) -> User:
    """A signed-in user whose account is created (user name chosen). Until then only /api/auth/* works."""
    if not service.has_account(user):
        raise HTTPException(403, "Choose a user name to finish creating your account")
    return user


def membership(db: Session, user: User, cid: int) -> Membership | None:
    return db.scalar(select(Membership).where(Membership.campaign_id == cid, Membership.user_id == user.id))


# First URL segment after /api/ -> how to find the campaign of the object named by {id}.
_OWNER: dict[str, Any] = {
    "containers": Container,
    "creatures": Creature,
    "npcs": Creature,
    "players": Creature,
    "currencies": Currency,
    "encounters": Encounter,
    "items": Item,
    "locations": Location,
    "loot-log": LootLogEntry,
    "maps": Map,
    "transactions": Transaction,
    "pins": lambda db, i: (lambda p: p and db.get(Map, p.map_id))(db.get(Pin, i)),
    "scenes": Scene,
    "tokens": lambda db, i: (lambda t: t and db.get(Scene, t.scene_id))(db.get(Token, i)),
    "participants": lambda db, i: (lambda p: p and db.get(Encounter, p.encounter_id))(db.get(Participant, i)),
}


def campaign_of_request(request: Request, db: Session) -> int | None:
    params = request.path_params
    if "cid" in params:
        return int(params["cid"])
    if "id" in params:
        segment = request.url.path.removeprefix("/api/").split("/")[0]
        owner = _OWNER.get(segment)
        if owner is None:
            raise HTTPException(500, f"No permission rule for /api/{segment}")
        oid = int(params["id"])
        obj = db.get(owner, oid) if isinstance(owner, type) else owner(db, oid)
        if obj is None:
            raise HTTPException(404, "Not found")
        return obj.campaign_id
    return None


def require_dm(request: Request, user: User = Depends(current_user), db: Session = Depends(get_session)) -> None:
    cid = campaign_of_request(request, db)
    if cid is None:
        return  # campaign list/create and the NPC generator: any signed-in user (list is filtered per user)
    m = membership(db, user, cid)
    if m is None:
        raise HTTPException(404, "Not found")
    if "pending_token" not in request.path_params and db.get(PendingCampaign, cid):
        raise HTTPException(404, "Campaign unavailable")
    if m.role != "dm":
        raise HTTPException(403, "Only the DM can do that")


def require_player_view(
    cid: int, pid: int, user: User = Depends(current_user), db: Session = Depends(get_session)
) -> None:
    m = membership(db, user, cid)
    if m is None:
        raise HTTPException(404, "Not found")
    if db.get(PendingCampaign, cid):
        raise HTTPException(404, "Campaign unavailable")
    if m.role == "dm":
        return
    if m.player_id != pid:
        raise HTTPException(403, "You can only open your own character")
