"""Magic-link sign-in.

1. POST /api/auth/request-link with an email. A random one-time token is created (only its SHA-256 hash is stored)
   and a link is emailed, or printed in the back-end window when no SMTP server is configured.
2. The link opens the app at #/auth/verify?token=..., which POSTs the token to /api/auth/verify. A valid, unused,
   unexpired token creates a session; the session token goes in an HttpOnly cookie.
"""

from __future__ import annotations

import hashlib
import ipaddress
import logging
import re
import secrets
import smtplib
import ssl
from datetime import UTC, datetime, timedelta
from email.message import EmailMessage
from urllib.parse import urlsplit

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth import settings as cfg
from app.config import APP_NAME
from app.models import AuthSession, Campaign, LoginToken, Membership, User

log = logging.getLogger("character_tablet.auth")


def now() -> datetime:
    return datetime.now(UTC)


def _aware(dt: datetime) -> datetime:
    # SQLite returns naive datetimes; they were stored in UTC.
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def normalize_email(email: str) -> str:
    return email.strip().lower()


# --- where links point ---------------------------------------------------------------------------------------


def _is_local_host(host: str) -> bool:
    if host in ("localhost",) or host.endswith(".localhost"):
        return True
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    return ip.is_loopback or ip.is_private or ip.is_link_local


def link_base(origin: str | None) -> str | None:
    """The app address a sign-in link should use.

    PUBLIC_URL wins. Otherwise the request's Origin is used only if it is this computer or a private network
    address, so nobody can make the app email a link that points at their own site.
    """
    public = cfg.env("PUBLIC_URL").rstrip("/")
    if public:
        return public
    if not origin:
        return None
    parts = urlsplit(origin)
    if parts.scheme in ("http", "https") and parts.hostname and _is_local_host(parts.hostname):
        return f"{parts.scheme}://{parts.netloc}"
    return None


def build_link(base: str, token: str) -> str:
    return f"{base}/#/auth/verify?token={token}"


# --- delivery ------------------------------------------------------------------------------------------------


def smtp_configured() -> bool:
    return bool(cfg.env("SMTP_HOST"))


def deliver(email: str, link: str, new_account: bool = False) -> str:
    """Send the link. Returns "email" or "console". A new account gets "create your account" wording."""
    what = "create-account" if new_account else "sign-in"
    if not smtp_configured():
        bar = "=" * 72
        print(
            f"\n{bar}\n{APP_NAME} {what} link for {email} "
            f"(valid {cfg.LOGIN_TOKEN_MINUTES} minutes):\n\n{link}\n{bar}\n",
            flush=True,
        )
        return "console"
    msg = EmailMessage()
    msg["Subject"] = f"Create your {APP_NAME} account" if new_account else f"Your {APP_NAME} sign-in link"
    msg["From"] = cfg.env("SMTP_FROM") or cfg.env("SMTP_USERNAME")
    msg["To"] = email
    msg.set_content(
        (
            f"Open this link to create your {APP_NAME} account. You'll choose a user name next:\n\n{link}\n\n"
            if new_account
            else f"Open this link to sign in to {APP_NAME}:\n\n{link}\n\n"
        )
        + f"It works once and expires in {cfg.LOGIN_TOKEN_MINUTES} minutes. "
        "If you didn't ask for it, ignore this email."
    )
    host, port = cfg.env("SMTP_HOST"), int(cfg.env("SMTP_PORT", "587"))
    security = cfg.env("SMTP_SECURITY", "starttls").lower()
    context = ssl.create_default_context()
    smtp_cls = smtplib.SMTP_SSL if security == "ssl" else smtplib.SMTP
    kwargs = {"context": context} if security == "ssl" else {}
    with smtp_cls(host, port, timeout=20, **kwargs) as smtp:
        if security == "starttls":
            smtp.starttls(context=context)
        if cfg.env("SMTP_USERNAME"):
            smtp.login(cfg.env("SMTP_USERNAME"), cfg.env("SMTP_PASSWORD"))
        smtp.send_message(msg)
    return "email"


# --- tokens and sessions -------------------------------------------------------------------------------------


class SignInRefused(Exception):
    pass


def may_sign_in(db: Session, email: str) -> bool:
    if cfg.flag("ALLOW_SIGNUPS", True):
        return True
    return db.scalar(select(User.id).where(User.email == email)) is not None


def get_or_create_user(db: Session, email: str) -> User:
    u = db.scalar(select(User).where(User.email == email))
    if u is None:
        u = User(email=email, display_name=email.split("@")[0])
        db.add(u)
        db.flush()
    return u


def issue_login_token(db: Session, email: str) -> str | None:
    """Create a one-time token for this email, or None if sign-in isn't allowed or the email is rate-limited."""
    email = normalize_email(email)
    if not may_sign_in(db, email):
        return None
    user = get_or_create_user(db, email)
    window = now() - timedelta(minutes=cfg.LOGIN_TOKEN_MINUTES)
    recent = db.scalar(
        select(func.count(LoginToken.id)).where(LoginToken.user_id == user.id, LoginToken.created_at > window)
    )
    if recent >= cfg.max_links_per_window():
        return None
    token = secrets.token_urlsafe(32)
    db.add(
        LoginToken(
            user_id=user.id,
            token_hash=hash_token(token),
            expires_at=now() + timedelta(minutes=cfg.LOGIN_TOKEN_MINUTES),
        )
    )
    db.flush()
    return token


def redeem_login_token(db: Session, token: str) -> tuple[User, str]:
    """Use a sign-in token once. Returns the user and a new session token."""
    lt = db.scalar(select(LoginToken).where(LoginToken.token_hash == hash_token(token)))
    if lt is None or lt.used_at is not None or _aware(lt.expires_at) < now():
        raise SignInRefused("This sign-in link is invalid, already used, or expired. Ask for a new one.")
    lt.used_at = now()
    user = db.get(User, lt.user_id)
    assert user is not None
    user.last_login_at = now()
    session_token = secrets.token_urlsafe(32)
    db.add(
        AuthSession(
            user_id=user.id,
            token_hash=hash_token(session_token),
            expires_at=now() + timedelta(days=cfg.SESSION_DAYS),
        )
    )
    claim_unowned_campaigns(db, user)
    db.flush()
    return user, session_token


def claim_unowned_campaigns(db: Session, user: User) -> list[int]:
    """Campaigns made before sign-in existed have no DM. The first person to sign in becomes their DM."""
    owned = select(Membership.campaign_id).where(Membership.role == "dm")
    ids = list(db.scalars(select(Campaign.id).where(Campaign.id.not_in(owned))))
    for cid in ids:
        existing = db.scalar(select(Membership).where(Membership.campaign_id == cid, Membership.user_id == user.id))
        if existing:
            existing.role, existing.player_id = "dm", None
        else:
            db.add(Membership(campaign_id=cid, user_id=user.id, role="dm"))
    return ids


def user_for_session(db: Session, token: str | None) -> User | None:
    if not token:
        return None
    s = db.scalar(select(AuthSession).where(AuthSession.token_hash == hash_token(token)))
    if s is None or _aware(s.expires_at) < now():
        return None
    if now() - _aware(s.last_seen_at) > timedelta(hours=1):
        s.last_seen_at = now()
        db.commit()
    return db.get(User, s.user_id)


def end_session(db: Session, token: str | None) -> None:
    if token:
        s = db.scalar(select(AuthSession).where(AuthSession.token_hash == hash_token(token)))
        if s is not None:
            db.delete(s)


# --- user names -------------------------------------------------------------------------------------------------

USERNAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{1,23}$")


class BadUsername(ValueError):
    pass


def username_key(name: str) -> str:
    return name.strip().lower()


def find_by_username(db: Session, name: str) -> User | None:
    return db.scalar(select(User).where(User.username_key == username_key(name)))


def has_account(user: User | None) -> bool:
    """An account exists once its owner has chosen a user name (invited addresses don't count until then)."""
    return bool(user and user.username)


def set_username(db: Session, user: User, name: str) -> None:
    name = name.strip()
    if not USERNAME_RE.match(name):
        raise BadUsername(
            "User names are 2 to 24 letters, digits, dots, dashes or underscores, starting with a letter or digit."
        )
    other = find_by_username(db, name)
    if other is not None and other.id != user.id:
        raise BadUsername(f"“{name}” is taken. Try another.")
    user.username, user.username_key = name, username_key(name)
    if not user.display_name or user.display_name == user.email.split("@")[0]:
        user.display_name = name
    db.flush()
