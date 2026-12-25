"""Friends and campaign invites.

Friends: send a request by user name, email address or user ID; the other person accepts or declines it from their
Friends page (they get a notification). Accounts waiting to be deleted, demo accounts and accounts without a user
name never show up and can't be asked.

Campaign invites include single-use links, friend invitations and reusable player-only group links.
Group links never assign characters or DM privileges. Only a token hash is stored.
"""

from __future__ import annotations

import secrets
import smtplib
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field, TypeAdapter, ValidationError
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.api.auth import access_link, access_words, grant_access
from app.auth import service
from app.auth.deps import current_user, require_dm
from app.config import APP_NAME
from app.db import get_session
from app.models import Campaign, CampaignInvite, Friendship, Membership, PendingCampaign, Player, User
from app.services import demo, notify, roles

DB = Depends(get_session)
INVITE_DAYS = 14
FRIENDS_PAGE = "/account/friends"  # the Friends tab of Account settings

friends = APIRouter(prefix="/api/friends", tags=["friends"])
invites = APIRouter(prefix="/api/invites", tags=["invites"])
campaign_invites = APIRouter(
    prefix="/api/campaigns/{cid}/invites", tags=["invites"], dependencies=[Depends(require_dm)]
)

_EMAIL = TypeAdapter(EmailStr)


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(t: datetime) -> datetime:
    return t if t.tzinfo else t.replace(tzinfo=UTC)  # SQLite hands back naive datetimes


def visible(user: User | None) -> bool:
    """Someone who can be a friend: a finished account, not a demo, not waiting to be deleted."""
    return bool(user and service.has_account(user) and not demo.is_demo(user) and user.delete_after is None)


def person_out(u: User) -> dict:
    return {"user_id": u.id, "username": u.username, "display_name": u.display_name}


def _name(u: User | None) -> str:
    return (u.username or u.display_name or "Someone") if u else "Someone"


# --- friends -------------------------------------------------------------------------------------------------


class FriendIn(BaseModel):
    who: str = Field(min_length=1, max_length=320)  # user name, email address or user ID (#12)


def _find_person(db: Session, who: str) -> User:
    """An existing account by user ID ("#12"), email address or user name. Never creates one."""
    who = who.strip()
    digits = who.removeprefix("#").strip()
    user: User | None = None
    if digits.isdigit() and (who.startswith("#") or service.find_by_username(db, who) is None):
        user = db.get(User, int(digits))
    elif "@" in who:
        try:
            email = service.normalize_email(_EMAIL.validate_python(who))
        except ValidationError as e:
            raise HTTPException(422, "That doesn't look like an email address") from e
        user = db.scalar(select(User).where(User.email == email))
    else:
        user = service.find_by_username(db, who)
    if not visible(user):
        raise HTTPException(404, f"No account matches “{who}”. Check the user name, email or user ID (like #12).")
    return user


def _pair(db: Session, a: int, b: int) -> Friendship | None:
    return db.scalar(
        select(Friendship).where(
            or_(
                (Friendship.requester_id == a) & (Friendship.addressee_id == b),
                (Friendship.requester_id == b) & (Friendship.addressee_id == a),
            )
        )
    )


def friend_ids(db: Session, user_id: int) -> set[int]:
    rows = db.scalars(
        select(Friendship).where(
            Friendship.status == "accepted",
            or_(Friendship.requester_id == user_id, Friendship.addressee_id == user_id),
        )
    )
    return {f.addressee_id if f.requester_id == user_id else f.requester_id for f in rows}


@friends.get("")
def list_friends(user: User = Depends(current_user), db: Session = DB):
    """Your friends, requests waiting for you, and requests you sent."""
    rows = db.scalars(
        select(Friendship)
        .where(or_(Friendship.requester_id == user.id, Friendship.addressee_id == user.id))
        .order_by(Friendship.id)
    )
    out: dict[str, list] = {"friends": [], "incoming": [], "outgoing": []}
    for f in rows:
        other = db.get(User, f.addressee_id if f.requester_id == user.id else f.requester_id)
        if not visible(other):
            continue
        row = {"id": f.id, **person_out(other), "since": f.accepted_at or f.created_at}
        if f.status == "accepted":
            out["friends"].append(row)
        elif f.addressee_id == user.id:
            out["incoming"].append(row)
        else:
            out["outgoing"].append(row)
    out["friends"].sort(key=lambda r: (r["username"] or "").lower())
    return out


@friends.post("", status_code=201)
def send_request(body: FriendIn, user: User = Depends(current_user), db: Session = DB):
    other = _find_person(db, body.who)
    if other.id == user.id:
        raise HTTPException(422, "That's you. Add someone else.")
    f = _pair(db, user.id, other.id)
    if f is not None and f.status == "accepted":
        raise HTTPException(409, f"You and {_name(other)} are already friends.")
    if f is not None and f.requester_id == user.id:
        raise HTTPException(409, f"You already sent {_name(other)} a friend request.")
    if f is not None:  # they asked you first: sending one back accepts theirs
        return _accept(db, f, user)
    f = Friendship(requester_id=user.id, addressee_id=other.id)
    db.add(f)
    notify.to_users(db, [other.id], None, "friend", f"{_name(user)} sent you a friend request.", FRIENDS_PAGE)
    db.commit()
    return {"id": f.id, "status": "pending", **person_out(other)}


def _accept(db: Session, f: Friendship, user: User) -> dict:
    f.status = "accepted"
    f.accepted_at = _now()
    notify.to_users(db, [f.requester_id], None, "friend", f"{_name(user)} accepted your friend request.", FRIENDS_PAGE)
    db.commit()
    return {"id": f.id, "status": "accepted", **person_out(db.get(User, f.requester_id))}


@friends.post("/{fid}/accept")
def accept_request(fid: int, user: User = Depends(current_user), db: Session = DB):
    f = db.get(Friendship, fid)
    if f is None or f.addressee_id != user.id or f.status != "pending":
        raise HTTPException(404, "That friend request is gone")
    return _accept(db, f, user)


@friends.delete("/{fid}", status_code=204)
def remove_friend(fid: int, user: User = Depends(current_user), db: Session = DB):
    """Decline a request, cancel one you sent, or stop being friends. Nobody is told."""
    f = db.get(Friendship, fid)
    if f is None or user.id not in (f.requester_id, f.addressee_id):
        raise HTTPException(404, "Not found")
    db.delete(f)
    db.commit()


# --- campaign invites: the DM's side ---------------------------------------------------------------------------


class InviteAccess(BaseModel):
    assign_later: bool = False
    role: str = Field(pattern="^(dm|player)$")
    player_id: int | None = None  # a player with no character picks a free one when accepting


class LinkInviteIn(InviteAccess):
    reusable: bool = False
    email: str | None = Field(default=None, max_length=320)


class FriendInviteIn(InviteAccess):
    user_id: int


def _check_access(db: Session, cid: int, role: str, player_id: int | None) -> None:
    if role != "player" or player_id is None:
        return
    p = db.get(Player, player_id)
    if p is None or p.campaign_id != cid:
        raise HTTPException(422, "Pick a player character from this campaign")
    if db.scalar(select(Membership.id).where(Membership.campaign_id == cid, Membership.player_id == player_id)):
        raise HTTPException(409, f"{p.name} already has a player. Remove that access first.")


def _purge_expired(db: Session, cid: int | None = None) -> None:
    q = select(CampaignInvite)
    if cid is not None:
        q = q.where(CampaignInvite.campaign_id == cid)
    for inv in db.scalars(q):
        if _aware(inv.expires_at) < _now():
            db.delete(inv)
    db.flush()


def invite_out(db: Session, inv: CampaignInvite) -> dict:
    p = db.get(Player, inv.player_id) if inv.player_id else None
    invitee = db.get(User, inv.invitee_id) if inv.invitee_id else None
    return {
        "id": inv.id,
        "kind": "friend" if inv.invitee_id else "link",
        "reusable": inv.reusable,
        "role": inv.role,
        "player_id": inv.player_id,
        "player_name": p.name if p else None,
        "access": access_words(db, inv.role, inv.player_id),
        "email": inv.email,
        "invitee": person_out(invitee) if invitee else None,
        "created_at": inv.created_at,
        "expires_at": inv.expires_at,
    }


@campaign_invites.get("")
def list_invites(cid: int, db: Session = DB):
    _purge_expired(db, cid)
    rows = db.scalars(select(CampaignInvite).where(CampaignInvite.campaign_id == cid).order_by(CampaignInvite.id))
    out = [invite_out(db, i) for i in rows if not i.invitee_id or visible(db.get(User, i.invitee_id))]
    db.commit()
    return out


def invite_link(base: str, token: str) -> str:
    """Links go through the join page (app/api/join.py): with a Cloudflare Access gate it puts the invited person's
    email on the gate's allow list first; without one it forwards straight to the app's #/invite page."""
    return f"{base}/api/join/{token}"


@campaign_invites.post("/link", status_code=201)
def create_link(cid: int, body: LinkInviteIn, request: Request, db: Session = DB):
    """A new invite link. The link is shown once (only a hash is kept); with an email address it is also emailed."""
    _check_access(db, cid, body.role, body.player_id)
    if body.role == "dm":
        roles.require_main_dm(db, cid, request.state.user, "add or remove Co-DMs")
    base = service.link_base(request.headers.get("origin"))
    if base is None:
        raise HTTPException(
            400, "This server doesn't know its own address for invite links. Set PUBLIC_URL in backend/.env."
        )
    email = None
    if body.email and body.email.strip():
        try:
            email = service.normalize_email(_EMAIL.validate_python(body.email.strip()))
        except ValidationError as e:
            raise HTTPException(422, "That doesn't look like an email address") from e
    if body.reusable:
        if body.role != "player" or email or body.player_id is not None:
            raise HTTPException(422, "Group links only grant unassigned player access.")
        for old in db.scalars(select(CampaignInvite).where(CampaignInvite.campaign_id == cid, CampaignInvite.reusable)):
            db.delete(old)
    token = secrets.token_urlsafe(24)
    inv = CampaignInvite(
        reusable=body.reusable,
        assign_later=body.reusable or (body.assign_later and body.role == "player" and body.player_id is None),
        campaign_id=cid,
        invited_by=request.state.user.id,
        role=body.role,
        player_id=body.player_id if body.role == "player" else None,
        token_hash=service.hash_token(token),
        email=email,
        expires_at=_now() + timedelta(days=INVITE_DAYS),
    )
    db.add(inv)
    db.flush()
    link = invite_link(base, token)
    delivery = None
    if email:
        camp = db.get(Campaign, cid)
        inviter = request.state.user
        try:
            delivery = service.send_message(
                email,
                f"{_name(inviter)} invited you to {camp.name} on {APP_NAME}",
                f"{_name(inviter)} invited you to join the campaign {camp.name} "
                f"{access_words(db, inv.role, inv.player_id)} on {APP_NAME}.\n\n"
                f"Open this link to join. You'll sign in, or create an account if you don't have one:\n\n{link}\n\n"
                f"It works once and expires in {INVITE_DAYS} days. If you weren't expecting it, ignore this email.",
            )
        except (OSError, smtplib.SMTPException) as e:
            db.rollback()
            raise HTTPException(502, f"Couldn't send the email: {e}") from e
    db.commit()
    return {**invite_out(db, inv), "link": link, "delivery": delivery}


@campaign_invites.post("/friend", status_code=201)
def invite_friend(cid: int, body: FriendInviteIn, request: Request, db: Session = DB):
    me: User = request.state.user
    friend = db.get(User, body.user_id)
    if not visible(friend) or body.user_id not in friend_ids(db, me.id):
        raise HTTPException(404, "You can only invite people on your friends list")
    if db.scalar(select(Membership.id).where(Membership.campaign_id == cid, Membership.user_id == friend.id)):
        raise HTTPException(409, f"{_name(friend)} is already in this campaign")
    _check_access(db, cid, body.role, body.player_id)
    old = db.scalars(
        select(CampaignInvite).where(CampaignInvite.campaign_id == cid, CampaignInvite.invitee_id == friend.id)
    ).all()
    if body.role == "dm" or any(o.role == "dm" for o in old):
        roles.require_main_dm(db, cid, me, "add or remove Co-DMs")
    for o in old:  # a new invite replaces an older one to the same friend
        db.delete(o)
    inv = CampaignInvite(
        campaign_id=cid,
        invited_by=me.id,
        role=body.role,
        player_id=body.player_id if body.role == "player" else None,
        invitee_id=friend.id,
        assign_later=body.assign_later and body.role == "player" and body.player_id is None,
        expires_at=_now() + timedelta(days=INVITE_DAYS),
    )
    db.add(inv)
    camp = db.get(Campaign, cid)
    notify.to_users(
        db,
        [friend.id],
        cid,
        "invited",
        f"{_name(me)} invited you to join {camp.name} {access_words(db, inv.role, inv.player_id)}.",
        FRIENDS_PAGE,
    )
    db.commit()
    return invite_out(db, inv)


@campaign_invites.delete("/{iid}", status_code=204)
def cancel_invite(cid: int, iid: int, request: Request, db: Session = DB):
    inv = db.get(CampaignInvite, iid)
    if inv is None or inv.campaign_id != cid:
        raise HTTPException(404, "Not found")
    if inv.role == "dm":
        roles.require_main_dm(db, cid, request.state.user, "add or remove Co-DMs")
    db.delete(inv)
    db.commit()


# --- campaign invites: the invited person's side ---------------------------------------------------------------


class AcceptIn(BaseModel):
    player_id: int | None = None  # the character picked, when the invite lets them choose


def free_characters(db: Session, cid: int) -> list[dict]:
    played = set(
        db.scalars(select(Membership.player_id).where(Membership.campaign_id == cid, Membership.player_id.is_not(None)))
    )
    rows = db.scalars(select(Player).where(Player.campaign_id == cid).order_by(Player.name))
    return [{"id": p.id, "name": p.name} for p in rows if p.id not in played]


def _preview(db: Session, inv: CampaignInvite) -> dict:
    camp = db.get(Campaign, inv.campaign_id)
    choose = inv.role == "player" and inv.player_id is None and not inv.assign_later
    p = db.get(Player, inv.player_id) if inv.player_id else None
    return {
        "id": inv.id,
        "campaign_id": inv.campaign_id,
        "campaign_name": camp.name if camp else "",
        "invited_by": _name(db.get(User, inv.invited_by)) if inv.invited_by else "A DM",
        "role": inv.role,
        "player_id": inv.player_id,
        "player_name": p.name if p else None,
        "access": access_words(db, inv.role, inv.player_id),
        "choose_character": choose,
        "free_characters": free_characters(db, inv.campaign_id) if choose else [],
        "created_at": inv.created_at,
        "expires_at": inv.expires_at,
    }


def _by_token(db: Session, token: str) -> CampaignInvite:
    inv = db.scalar(select(CampaignInvite).where(CampaignInvite.token_hash == service.hash_token(token)))
    if inv is None or _aware(inv.expires_at) < _now() or db.get(PendingCampaign, inv.campaign_id):
        raise HTTPException(
            404, "This invite link has expired, was already used, or was cancelled. Ask the DM for a new one."
        )
    return inv


def valid_link_token(db: Session, token: str | None) -> bool:
    """Used by sign-in: a valid invite link lets a new account be created even when sign-ups are closed."""
    if not token:
        return False
    try:
        _by_token(db, token)
    except HTTPException:
        return False
    return True


def _accept_invite(db: Session, inv: CampaignInvite, user: User, body: AcceptIn) -> dict:
    cid = inv.campaign_id
    existing = db.scalar(select(Membership).where(Membership.campaign_id == cid, Membership.user_id == user.id))
    if existing is not None and existing.role == "dm" and inv.role == "dm":
        db.delete(inv)
        db.commit()
        return {"campaign_id": cid, "link": access_link(cid, existing), "already": True}
    if existing is not None:
        raise HTTPException(409, "You're already in this campaign. Ask the DM to change your access.")
    if inv.role == "dm":  # checked again here: the campaign may have another DM since
        dm = roles.main_dm(db, cid)
        if dm is None or dm.user_id != inv.invited_by:
            raise HTTPException(403, "This Co-DM invite isn't from the campaign's DM. Ask the DM for a new one.")
    player_id = inv.player_id
    if inv.role == "player" and player_id is None and not inv.assign_later:
        if body.player_id is None or body.player_id not in {c["id"] for c in free_characters(db, cid)}:
            raise HTTPException(422, "Pick one of the characters nobody plays yet")
        player_id = body.player_id
    if inv.assign_later:
        if db.get(PendingCampaign, cid):
            raise HTTPException(409, "Campaign pending deletion")
        m = Membership(campaign_id=cid, user_id=user.id, role="player")
        db.add(m)
        db.flush()
    else:
        m, _ = grant_access(db, cid, user, inv.role, player_id)
    camp = db.get(Campaign, cid)
    dms = db.scalars(select(Membership.user_id).where(Membership.campaign_id == cid, Membership.role == "dm"))
    notify.to_users(
        db,
        [u for u in dms if u != user.id],
        cid,
        "invited",
        f"{_name(user)} accepted your invite and joined {camp.name} {access_words(db, inv.role, player_id)}.",
        f"/c/{cid}/dm/settings",
    )
    if not inv.reusable:
        db.delete(inv)
    db.commit()
    return {"campaign_id": cid, "link": access_link(cid, m), "already": False}


@invites.get("")
def my_invites(user: User = Depends(current_user), db: Session = DB):
    """Campaign invites friends sent you."""
    _purge_expired(db)
    rows = db.scalars(select(CampaignInvite).where(CampaignInvite.invitee_id == user.id).order_by(CampaignInvite.id))
    out = [_preview(db, i) for i in rows]
    db.commit()
    return out


@invites.post("/{iid}/accept")
def accept_friend_invite(iid: int, body: AcceptIn, user: User = Depends(current_user), db: Session = DB):
    inv = db.get(CampaignInvite, iid)
    if inv is None or inv.invitee_id != user.id or _aware(inv.expires_at) < _now():
        raise HTTPException(404, "That invite is gone")
    return _accept_invite(db, inv, user, body)


@invites.delete("/{iid}", status_code=204)
def decline_friend_invite(iid: int, user: User = Depends(current_user), db: Session = DB):
    inv = db.get(CampaignInvite, iid)
    if inv is None or inv.invitee_id != user.id:
        raise HTTPException(404, "Not found")
    db.delete(inv)
    db.commit()


@invites.get("/link/{token}")
def preview_link(token: str, db: Session = DB):
    """What an invite link is for. Anyone holding the link may see this, signed in or not."""
    return _preview(db, _by_token(db, token))


@invites.post("/link/{token}/accept")
def accept_link(token: str, body: AcceptIn, user: User = Depends(current_user), db: Session = DB):
    return _accept_invite(db, _by_token(db, token), user, body)
