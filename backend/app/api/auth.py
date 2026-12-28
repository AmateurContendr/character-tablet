"""Sign-in (magic links), the signed-in user, and campaign members."""

from __future__ import annotations

import re
import secrets
import smtplib

from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, RedirectResponse
from pydantic import BaseModel, EmailStr, Field, TypeAdapter, ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth import access, google, service
from app.auth import settings as cfg
from app.auth.deps import check_csrf, current_user, require_dm, signed_in_user
from app.config import APP_NAME
from app.db import get_session
from app.models import Campaign, CampaignRecoveryKey, Creature, Membership, PendingCampaign, Player, User
from app.services import account_delete, cf_access, demo, mappack, notify, roles, views

router = APIRouter(prefix="/api/auth", tags=["auth"])
members = APIRouter(prefix="/api/campaigns/{cid}/members", tags=["members"], dependencies=[Depends(require_dm)])
recovery = APIRouter(prefix="/api/campaigns/{cid}/recovery-key", tags=["members"], dependencies=[Depends(require_dm)])
DB = Depends(get_session)


class LinkRequest(BaseModel):
    """`identifier` is an email address or a user name. `email` is the older name for the same field."""

    identifier: str | None = Field(default=None, max_length=320)
    email: str | None = Field(default=None, max_length=320)
    # The token of a campaign invite link being accepted: lets a new account be made even when sign-ups are closed.
    invite: str | None = Field(default=None, max_length=200)
    # "Remember me": carried by the link, so it counts even when the link opens in another browser.
    remember: bool = True


class EmailIn(BaseModel):
    email: EmailStr


class KeyIn(BaseModel):
    key: str = Field(min_length=4, max_length=64)


class UsernameIn(BaseModel):
    username: str = Field(min_length=1, max_length=40)


class VerifyRequest(BaseModel):
    token: str = Field(min_length=10, max_length=200)


class MeIn(BaseModel):
    display_name: str = Field(min_length=1, max_length=120)


class MemberIn(BaseModel):
    email: str = Field(min_length=1, max_length=320)  # an email address, a user ID (#12) or an existing user name
    role: str = Field(pattern="^(dm|player)$")
    player_id: int | None = None


class AccessIn(BaseModel):
    invite: str | None = Field(default=None, max_length=200)  # as in LinkRequest


@router.get("/config")
def auth_config(request: Request, db: Session = DB):
    return {
        "gate": _gate_state(db, access.gate(request)),
        "delivery": "email" if service.smtp_configured() else "console",
        "signups": cfg.flag("ALLOW_SIGNUPS", True),
        "google": google.available(str(request.url)),
        "google_setup": google.setup_state(str(request.url)),
    }


# --- One sign-in, by the Cloudflare gate (app/auth/access.py) ---------------------------------------------------


def _gate_state(db: Session, g: access.Gate | None) -> dict | None:
    """For the sign-in page, which someone past the gate only sees when no account opens for them. None: no gate."""
    if g is None:
        return None
    user = service.email_owner(db, g.email) if not g.problem else None
    if g.problem:
        state = g.problem
    elif user is not None and user.delete_after is not None:
        state = "deleting"
    else:
        state = "open" if service.may_sign_in(db, g.email) else "closed"
    return {
        "email": g.email,
        "state": state,
        "delete_after": service._aware(user.delete_after).isoformat() if state == "deleting" else None,
    }


@router.post("/access")
def access_account(body: AccessIn, request: Request, db: Session = DB):
    """Someone past the gate makes an account for the email they proved there, or keeps one that was being deleted.
    Accounts in use need no call: the gate signs them in."""
    check_csrf(request)
    g = access.gate(request)
    if g is None:
        raise HTTPException(404, "This server doesn't sign people in through Cloudflare")
    if g.problem:
        raise HTTPException(503 if g.problem == access.UNREACHABLE else 401, "Couldn't check your Cloudflare sign-in")
    account_delete.purge_due(db)
    from app.api.social import valid_link_token  # social imports this module

    if not valid_link_token(db, body.invite) and not service.may_sign_in(db, g.email):
        raise HTTPException(403, "New accounts are closed on this server. Ask a DM for an invite link.")
    user = service.get_or_create_user(db, g.email)
    reactivated = account_delete.cancel(user)
    service.note_sign_in(db, user)
    db.commit()
    return {**me_out(db, user), "gate": True, "reactivated": reactivated}


@router.get("/enter")
def enter(to: str = "/"):
    """Into the app at one of its pages. The browser comes here when it has to pass the gate: the app itself opens
    from the device's saved copy, which never reaches the gate. `to` only ever lands after the #, so on this site."""
    if not re.fullmatch(r"/[\w/?=&.%~-]*", to, re.ASCII):
        to = "/"
    return RedirectResponse(f"/#{to}", status_code=303, headers={"Cache-Control": "no-store"})


# --- Sign in with Google (app/auth/google.py) -------------------------------------------------------------------


def _google_done(base: str, error: str | None = None) -> RedirectResponse:
    """Back to the app: its #/auth/google page finishes up (or shows why it didn't work)."""
    target = f"{base}/#/auth/google" + (f"?error={error}" if error else "")
    r = RedirectResponse(target, status_code=303)
    r.delete_cookie(google.STATE_COOKIE, path="/api/auth/google")
    return r


@router.get("/google/start")
def google_start(request: Request, invite: str | None = None, remember: bool = True):
    """The "Sign in with Google" button opens this. It sends the browser on to Google's account picker."""
    base = google.app_base(str(request.url))
    if base is None or not google.available(str(request.url)):
        raise HTTPException(404, "Google sign-in isn't set up on this server")
    url, pending = google.begin(base, invite, remember)
    r = RedirectResponse(url, status_code=303)
    r.set_cookie(
        google.STATE_COOKIE,
        pending.dump(),
        max_age=google.STATE_MINUTES * 60,
        httponly=True,
        samesite="lax",  # Google's return trip is a top-level navigation, which still carries a Lax cookie
        secure=base.startswith("https://"),
        path="/api/auth/google",
    )
    return r


@router.get("/google/callback")
def google_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    db: Session = DB,
):
    """Google sends the browser back here. Check it is the same browser that started, then sign in."""
    base = google.app_base(str(request.url))
    if base is None or not google.configured():
        raise HTTPException(404, "Google sign-in isn't set up on this server")
    pending = google.Pending.load(request.cookies.get(google.STATE_COOKIE))
    if error:
        return _google_done(base, "cancelled" if error == "access_denied" else "failed")
    if pending is None or not state or not code or not secrets.compare_digest(state, pending.state):
        return _google_done(base, "expired")
    from app.api.social import valid_link_token  # social imports this module

    try:
        tokens = google.exchange_code(base, code, pending.verifier)
        claims = google.read_id_token(tokens.get("id_token", ""), pending.nonce)
        account_delete.purge_due(db)
        user = google.find_or_create_user(db, claims, invited=valid_link_token(db, pending.invite or None))
    except google.GoogleRefused as e:
        db.rollback()
        return _google_done(base, e.code)
    reactivated = account_delete.cancel(user)
    session_token = service.start_session(db, user, pending.remember)
    db.commit()
    r = _google_done(base)
    if reactivated:
        r.headers["location"] += "?reactivated=1"
    _set_cookie(r, request, session_token, pending.remember)
    return r


@router.post("/request-link", status_code=202)
def request_link(body: LinkRequest, request: Request, db: Session = DB):
    check_csrf(request)
    if access.gate(request) is not None:
        raise HTTPException(409, "You don't need a sign-in link here: the code Cloudflare emails you signs you in.")
    account_delete.purge_due(db)  # accounts whose 10 days are over are gone before anyone signs in to them
    base = service.link_base(request.headers.get("origin"))
    if base is None:
        raise HTTPException(
            400, "This server doesn't know its own address for sign-in links. Set PUBLIC_URL in backend/.env."
        )
    email, new_account = _resolve_identifier(db, body.identifier or body.email or "")
    from app.api.social import valid_link_token  # social imports this module

    invited = valid_link_token(db, body.invite)
    if new_account and not invited and not service.may_sign_in(db, email):
        raise HTTPException(403, "New accounts are closed on this server. Ask a DM for an invite link.")
    token = service.issue_login_token(db, email, invited=invited, remember=body.remember)
    out: dict = {
        "sent": True,
        "delivery": "email" if service.smtp_configured() else "console",
        "new_account": new_account,
    }
    if token is not None:
        link = service.build_link(base, token)
        try:
            service.deliver(email, link, new_account=new_account)
        except (OSError, smtplib.SMTPException) as e:
            db.rollback()
            raise HTTPException(502, f"Couldn't send the email: {e}") from e
        if cfg.flag("AUTH_EXPOSE_LINKS", False):
            out["link"] = link
    db.commit()
    return out


_EMAIL = TypeAdapter(EmailStr)


def _resolve_identifier(db: Session, identifier: str) -> tuple[str, bool]:
    """Email address or user name -> (email to send the link to, whether this creates a new account).

    As the owner asked, the answer says whether an account exists: an unknown email gets "create account"
    wording, an unknown user name is refused."""
    identifier = identifier.strip()
    if not identifier:
        raise HTTPException(422, "Enter your email address or user name")
    if "@" in identifier:
        try:
            email = service.normalize_email(_EMAIL.validate_python(identifier))
        except ValidationError as e:
            raise HTTPException(422, "That doesn't look like an email address") from e
        user = db.scalar(select(User).where(User.email == email))
        return email, not service.has_account(user)
    user = service.find_by_username(db, identifier)
    if user is None:
        raise HTTPException(404, "No account has that user name. Enter your email address to create one.")
    return user.email, False


def _set_cookie(response: Response, request: Request, token: str, remember: bool) -> None:
    response.set_cookie(
        cfg.COOKIE_NAME,
        token,
        max_age=cfg.SESSION_DAYS * 86400 if remember else None,  # None: gone when the browser closes
        httponly=True,
        samesite="lax",
        secure=request.url.scheme == "https",
        path="/",
    )


@router.post("/verify")
def verify(body: VerifyRequest, request: Request, response: Response, db: Session = DB):
    check_csrf(request)
    gated = access.gate(request) is not None
    try:
        user, session_token, old_email, remember = service.redeem_login_token(db, body.token, gated)
    except service.SignInRefused as e:
        db.commit()
        raise HTTPException(400, str(e)) from e
    reactivated = account_delete.cancel(user)  # signing in during the 10 days keeps the account
    if old_email and cf_access.configured():
        try:
            cf_access.allow(db, user.email)  # or the gate would lock them out of their own account
        except cf_access.AccessListError as e:
            db.rollback()
            raise HTTPException(502, "Couldn't add the new address to the guest list. Open the link again.") from e
    db.commit()
    if session_token:
        _set_cookie(response, request, session_token, remember)
    if old_email:
        cf_access.revoke(db, [old_email])
        db.commit()
        # Tell the old address, so a change nobody asked for doesn't go unnoticed.
        try:
            service.send_message(
                old_email,
                f"Your {APP_NAME} email was changed",
                f"The {APP_NAME} account {user.username or ''} now uses {user.email} instead of this address. "
                "If you didn't do this, ask a DM or the person who runs the server for help.",
            )
        except (OSError, smtplib.SMTPException):
            pass
    return {**me_out(db, user), "gate": gated, "email_changed": bool(old_email), "reactivated": reactivated}


@router.post("/change-email", status_code=202)
def change_email(body: EmailIn, request: Request, user: User = Depends(current_user), db: Session = DB):
    """Send a confirmation link to the new address. The account moves to it only when that link is opened."""
    base = service.link_base(request.headers.get("origin"))
    if base is None:
        raise HTTPException(400, "This server doesn't know its own address for links. Set PUBLIC_URL in backend/.env.")
    new_email = service.normalize_email(body.email)
    if new_email == user.email:
        raise HTTPException(422, "That's already your email address")
    if service.has_account(service.email_owner(db, new_email)):
        raise HTTPException(409, "Another account already uses that email address")
    remember = service.session_remembered(db, request.cookies.get(cfg.COOKIE_NAME))  # the new session keeps the choice
    token = service.issue_login_token(db, user.email, user=user, new_email=new_email, remember=remember)
    if token is None:
        raise HTTPException(429, "Too many links in the last few minutes. Try again shortly.")
    link = service.build_link(base, token)
    try:
        delivery = service.send_message(
            new_email,
            f"Confirm your new {APP_NAME} email",
            f"Open this link to use this address for your {APP_NAME} account ({user.username}):\n\n{link}\n\n"
            f"It works once and expires in {cfg.LOGIN_TOKEN_MINUTES} minutes. If you didn't ask for this, ignore it.",
        )
    except (OSError, smtplib.SMTPException) as e:
        db.rollback()
        raise HTTPException(502, f"Couldn't send the email: {e}") from e
    db.commit()
    out: dict = {"sent": True, "delivery": delivery}
    if cfg.flag("AUTH_EXPOSE_LINKS", False):
        out["link"] = link
    return out


@router.post("/recover-campaign")
def recover_campaign(body: KeyIn, user: User = Depends(current_user), db: Session = DB):
    """Enter a campaign's DM recovery key to become its DM (for a DM locked out of their old account). The
    new account has to be able to create campaigns, or the key would be a way around the Admin. A refused key isn't
    used up."""
    roles.require_can_create(
        user, "Ask an Admin of this server to let this account create campaigns, then enter the key again."
    )
    campaign = service.redeem_recovery_key(db, user, body.key)
    if campaign is None or db.get(PendingCampaign, campaign.id):
        raise HTTPException(404, "That recovery key doesn't match any campaign (keys work once).")
    db.commit()
    return {"id": campaign.id, "name": campaign.name, "role": "dm", "player_id": None}


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, db: Session = DB):
    check_csrf(request)
    service.end_session(db, request.cookies.get(cfg.COOKIE_NAME))
    db.commit()
    response.delete_cookie(cfg.COOKIE_NAME, path="/")


def me_out(db: Session, user: User) -> dict:
    rows = db.execute(
        select(Membership, Campaign)
        .join(Campaign, Campaign.id == Membership.campaign_id)
        .where(Membership.user_id == user.id, Campaign.id.not_in(select(PendingCampaign.campaign_id)))
    ).all()
    campaigns = []
    for m, c in sorted(rows, key=lambda r: r[1].id):
        player = db.get(Player, m.player_id) if m.player_id else None
        campaigns.append(
            {
                "id": c.id,
                "name": c.name,
                "role": m.role,
                "co_dm": m.co_dm,
                "player_id": m.player_id,
                "player_name": player.name if player else None,
            }
        )
    return {
        "id": user.id,
        "email": user.email,
        "username": user.username,
        "needs_username": not service.has_account(user),
        "display_name": user.display_name,
        "is_admin": user.is_admin,
        "can_create": roles.can_create(user),  # may create and import campaigns
        # Changes whenever the picture does, so the app can bust its cache.
        "avatar": user.avatar_file.rsplit("_", 1)[-1].split(".")[0] if user.avatar_file else None,
        "campaigns": campaigns,
    }


@router.get("/me")
def me(request: Request, db: Session = DB):
    """The signed-in user, or null when signed out (200 either way, so the app can check quietly)."""
    user = access.request_user(db, request)
    # gate: Cloudflare signed them in, so signing out happens there too.
    return {**me_out(db, user), "gate": access.gate(request) is not None} if user else None


@router.post("/username")
def choose_username(body: UsernameIn, user: User = Depends(signed_in_user), db: Session = DB):
    """Finish creating the account (or rename it): the user name must be free. Sign in later with it or the email."""
    try:
        service.set_username(db, user, body.username)
    except service.BadUsername as e:
        raise HTTPException(409 if "taken" in str(e) else 422, str(e)) from e
    db.commit()
    return me_out(db, user)


@router.get("/username-available")
def username_available(name: str, user: User = Depends(signed_in_user), db: Session = DB):
    other = service.find_by_username(db, name)
    return {"available": bool(service.USERNAME_RE.match(name.strip())) and (other is None or other.id == user.id)}


@router.patch("/me")
def edit_me(body: MeIn, user: User = Depends(current_user), db: Session = DB):
    user.display_name = body.display_name
    db.commit()
    return me_out(db, user)


@router.post("/me/avatar")
async def upload_avatar(file: UploadFile = File(...), user: User = Depends(current_user), db: Session = DB):
    """Set your profile picture (PNG, JPEG, GIF or WebP). Replaces any earlier one."""
    img = mappack.check_image(await file.read(mappack.MAX_IMAGE_BYTES + 1), "Picture")
    old = mappack.image_path(user.avatar_file) if user.avatar_file else None
    user.avatar_file = mappack.store_user_upload(user.id, "avatar", img)
    db.commit()
    if old:
        old.unlink(missing_ok=True)
    return me_out(db, user)


@router.delete("/me/avatar")
def delete_avatar(user: User = Depends(current_user), db: Session = DB):
    old = mappack.image_path(user.avatar_file) if user.avatar_file else None
    user.avatar_file = None
    db.commit()
    if old:
        old.unlink(missing_ok=True)
    return me_out(db, user)


@router.get("/me/avatar")
def get_avatar(user: User = Depends(current_user)):
    path = mappack.image_path(user.avatar_file) if user.avatar_file else None
    if path is None:
        raise HTTPException(404, "No picture")
    media = mappack.IMAGE_MEDIA.get(path.suffix.lstrip("."), "application/octet-stream")
    headers = {"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=31536000, immutable"}
    return FileResponse(path, media_type=media, headers=headers)


def member_out(db: Session, m: Membership) -> dict:
    u = db.get(User, m.user_id)
    p = db.get(Creature, m.player_id) if m.player_id else None
    return {
        "id": m.id,
        "email": u.email if u else "",
        "username": u.username if u else None,
        "display_name": u.display_name if u else "",
        "user_id": m.user_id,
        "demo": demo.is_demo(u),
        "role": m.role,
        "co_dm": m.co_dm,
        "player_id": m.player_id,
        "player_name": p.name if p else None,
        "signed_in_before": bool(u and u.last_login_at),
    }


@members.get("")
def list_members(cid: int, db: Session = DB):
    ms = db.scalars(select(Membership).where(Membership.campaign_id == cid).order_by(Membership.id))
    return [member_out(db, m) for m in ms]


def _member_user(db: Session, who: str) -> User:
    """An email address (an account is made for it if needed), a user ID ("#12" or "12", shown in each person's
    profile menu) or an existing user name."""
    who = who.strip()
    digits = who.removeprefix("#").strip()
    if digits.isdigit() and (who.startswith("#") or service.find_by_username(db, who) is None):
        user = db.get(User, int(digits))
        if user is None or not service.has_account(user):
            raise HTTPException(404, f"No account has the user ID #{digits}. Check it, or use their email address.")
        return user
    if "@" in who:
        try:
            return service.get_or_create_user(db, service.normalize_email(_EMAIL.validate_python(who)))
        except ValidationError as e:
            raise HTTPException(422, "That doesn't look like an email address") from e
    user = service.find_by_username(db, who)
    if user is None:
        raise HTTPException(404, f"No account has the user name “{who}”. Use their email address instead.")
    return user


def grant_access(db: Session, cid: int, user: User, role: str, player_id: int | None) -> tuple[Membership, bool]:
    """Make `user` a Co-DM of the campaign, or the player of one of its characters. Returns the membership and whether
    anything changed. Used by "Give access" and by accepted invites."""
    if db.get(PendingCampaign, cid):
        raise HTTPException(409, "Campaign pending deletion")
    p = None
    if role == "player":
        p = db.get(Player, player_id) if player_id else None
        if p is None or p.campaign_id != cid:
            raise HTTPException(422, "Pick a player character from this campaign")
        taken = db.scalar(select(Membership).where(Membership.campaign_id == cid, Membership.player_id == player_id))
        if taken and taken.user_id != user.id:
            raise HTTPException(409, f"{p.name} already belongs to someone else. Remove that access first.")
    m = db.scalar(select(Membership).where(Membership.campaign_id == cid, Membership.user_id == user.id))
    if roles.is_main_dm(m):
        if role != "dm":
            raise HTTPException(409, "Every campaign has a DM, so the DM can't become a player")
        return m, False
    changed = m is None or m.role != role or (role == "player" and m.player_id != player_id)
    if m is None:
        m = Membership(campaign_id=cid, user_id=user.id, role=role)
        db.add(m)
    m.role, m.co_dm = role, role == "dm"
    m.player_id = player_id if role == "player" else None
    db.flush()
    return m, changed


def access_words(db: Session, role: str, player_id: int | None) -> str:
    if role == "dm":
        return "as a Co-DM"
    p = db.get(Player, player_id) if player_id else None
    return f"as the player of {p.name}" if p else "as a player"


def access_link(cid: int, m: Membership) -> str:
    if m.role == "player" and m.player_id is None:
        return "/campaigns"
    return f"/c/{cid}/dm" if m.role == "dm" else f"/c/{cid}/p/{m.player_id}/sheet"


@members.post("", status_code=201)
def add_member(cid: int, body: MemberIn, request: Request, db: Session = DB):
    """Give an email address access: as a Co-DM (only the DM can), or as the player of one player character.
    They then sign in with that address (no password)."""
    if body.role == "player":
        p = db.get(Player, body.player_id) if body.player_id else None
        if p is None or p.campaign_id != cid:
            raise HTTPException(422, "Pick a player character from this campaign")
    user = _member_user(db, body.email)
    now = db.scalar(select(Membership.role).where(Membership.campaign_id == cid, Membership.user_id == user.id))
    if "dm" in (body.role, now):
        roles.require_main_dm(db, cid, request.state.user, "add or remove Co-DMs")
    m, changed = grant_access(db, cid, user, body.role, body.player_id)
    if changed:
        camp = db.get(Campaign, cid)
        what = access_words(db, body.role, body.player_id)
        notify.to_users(
            db,
            [user.id],
            cid,
            "invited",
            f"You were added to {camp.name if camp else 'a campaign'} {what}.",
            access_link(cid, m),
        )
    db.commit()
    return member_out(db, m)


class MemberUpdate(BaseModel):
    dm: bool
    player_id: int | None = None


@members.patch("/{mid}")
def update_member(cid: int, mid: int, body: MemberUpdate, request: Request, db: Session = DB):
    m = db.get(Membership, mid)
    if not m or m.campaign_id != cid:
        raise HTTPException(404, "Member not found")
    if m.user_id == request.state.user.id or demo.is_demo(db.get(User, m.user_id)):
        raise HTTPException(409, "Choose another non-demo member.")
    if body.dm != (m.role == "dm"):
        roles.require_main_dm(db, cid, request.state.user, "add or remove Co-DMs")
    if body.player_id is not None:
        p = db.get(Player, body.player_id)
        if not p or p.campaign_id != cid:
            raise HTTPException(422, "Choose a character in this campaign.")
        taken = select(Membership.id).where(
            Membership.campaign_id == cid, Membership.player_id == p.id, Membership.id != mid
        )
        if db.scalar(taken):
            raise HTTPException(409, "That character already has a player.")
    if body.dm != (m.role == "dm"):
        m.role, m.co_dm = "dm" if body.dm else "player", body.dm
    m.player_id = body.player_id
    db.commit()
    return member_out(db, m)


@members.post("/demo", status_code=201)
def add_demo_members(cid: int, db: Session = DB):
    """Demo players (fake accounts at demo.invalid) for up to five characters nobody plays yet."""
    made = demo.add_demo_players(db, cid)
    if not made:
        raise HTTPException(409, "Every character already has a player. Add a character first, or remove someone.")
    db.commit()
    return [member_out(db, m) for m in made]


@members.delete("/demo", status_code=204)
def remove_demo_members(cid: int, db: Session = DB):
    demo.remove_demo_players(db, cid)
    db.commit()


@members.delete("/{mid}", status_code=204)
def remove_member(cid: int, mid: int, request: Request, db: Session = DB):
    m = db.get(Membership, mid)
    if m is None or m.campaign_id != cid:
        raise HTTPException(404, "Not found")
    if roles.is_main_dm(m):
        raise HTTPException(409, "Every campaign has a DM, so the DM can't be removed")
    if m.role == "dm" and m.user_id != request.state.user.id:  # a Co-DM may leave by themselves
        roles.require_main_dm(db, cid, request.state.user, "add or remove Co-DMs")
    user = db.get(User, m.user_id)
    db.delete(m)
    db.flush()
    cf_access.revoke_if_unused(db, user)  # off the Cloudflare gate's list once they're in no campaign
    db.commit()


# Used by dm.py when the DM lists or creates campaigns.
def campaigns_for(db: Session, user: User) -> list[dict]:
    rows = db.execute(
        select(Campaign, Membership)
        .join(Membership, Membership.campaign_id == Campaign.id)
        .where(Membership.user_id == user.id, Campaign.id.not_in(select(PendingCampaign.campaign_id)))
        .order_by(Campaign.id)
    ).all()
    counts = dict(
        db.execute(
            select(Membership.campaign_id, func.count(Membership.id))
            .where(Membership.campaign_id.in_([c.id for c, _ in rows]))
            .group_by(Membership.campaign_id)
        ).all()
    )
    return [
        {
            **(views.columns(c) if m.role == "dm" else {
                "id": c.id, "name": c.name, "description": c.description, "created_at": c.created_at,
            }),
            "role": m.role,
            "co_dm": m.co_dm,
            "player_id": m.player_id,
            # People with access: DMs and players.
            "member_count": counts.get(c.id, 0),
            "last_updated": c.updated_at or c.created_at,
        }
        for c, m in rows
    ]


@recovery.get("")
def recovery_key_status(cid: int, db: Session = DB):
    row = db.get(CampaignRecoveryKey, cid)
    return {"exists": row is not None, "created_at": row.created_at if row else None}


@recovery.post("", status_code=201)
def make_recovery_key(cid: int, request: Request, db: Session = DB):
    """A new DM recovery key (any older one stops working). Shown once: only its hash is stored."""
    roles.require_main_dm(db, cid, request.state.user, "make its recovery key")  # the key makes someone the DM
    key = service.new_recovery_key(db, cid)
    db.commit()
    return {"key": key}
