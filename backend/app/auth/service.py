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
from app.models import AuthSession, Campaign, CampaignRecoveryKey, LoginToken, Membership, User

log = logging.getLogger("dragon_tablet.auth")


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


def send_message(email: str, subject: str, body: str) -> str:
    """Send a plain email (or print it to the console without SMTP). Returns "email" or "console"."""
    if not smtp_configured():
        bar = "=" * 72
        print(f"\n{bar}\nTo {email}: {subject}\n\n{body}\n{bar}\n", flush=True)
        return "console"
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = cfg.env("SMTP_FROM") or cfg.env("SMTP_USERNAME")
    msg["To"] = email
    msg.set_content(body)
    _smtp_send(msg)
    return "email"


def _smtp_send(msg: EmailMessage) -> None:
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
    _smtp_send(msg)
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


def issue_login_token(
    db: Session, email: str, user: User | None = None, new_email: str | None = None, invited: bool = False,
    remember: bool = True,
) -> str | None:
    """Create a one-time token for this email, or None if sign-in isn't allowed or the email is rate-limited.
    With user and new_email: an email-change link for that user, to be sent to new_email."""
    if user is None:
        email = normalize_email(email)
        if not invited and not may_sign_in(db, email):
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
            new_email=new_email,
            remember=remember,
        )
    )
    db.flush()
    return token


def redeem_login_token(db: Session, token: str, gated: bool = False) -> tuple[User, str | None, str | None, bool]:
    """Use a sign-in token once. Returns the user, a new session token, the old email if this link changed the
    account's email, and whether to remember this browser. Behind the Cloudflare gate (app/auth/access.py) only
    email changes work, and no session is made."""
    lt = db.scalar(select(LoginToken).where(LoginToken.token_hash == hash_token(token)))
    if lt is None or lt.used_at is not None or _aware(lt.expires_at) < now():
        raise SignInRefused("This sign-in link is invalid, already used, or expired. Ask for a new one.")
    if gated and not lt.new_email:
        raise SignInRefused("You don't need a sign-in link here: the code Cloudflare emails you signs you in.")
    lt.used_at = now()
    user = db.get(User, lt.user_id)
    assert user is not None
    old_email = None
    if lt.new_email:
        old_email = user.email
        move_email(db, user, lt.new_email)
    return user, None if gated else start_session(db, user, lt.remember), old_email, lt.remember


def note_sign_in(db: Session, user: User) -> None:
    user.last_login_at = now()
    if user.is_admin or user.can_create:
        claim_unowned_campaigns(db, user)


def start_session(db: Session, user: User, remember: bool = True) -> str:
    """Sign the user in: a new session (its token goes in the cookie). Used by sign-in links and Google sign-in."""
    lasts = timedelta(days=cfg.SESSION_DAYS) if remember else timedelta(hours=cfg.SHORT_SESSION_HOURS)
    session_token = secrets.token_urlsafe(32)
    db.add(
        AuthSession(
            user_id=user.id,
            token_hash=hash_token(session_token),
            expires_at=now() + lasts,
            remember=remember,
        )
    )
    note_sign_in(db, user)
    db.flush()
    return session_token


def claim_unowned_campaigns(db: Session, user: User) -> list[int]:
    """Campaigns made before sign-in existed have no DM. The first Admin or DM to sign in becomes their DM
    (or whoever the server tool makes an Admin, app/accounts.py)."""
    owned = select(Membership.campaign_id).where(Membership.role == "dm")
    ids = list(db.scalars(select(Campaign.id).where(Campaign.id.not_in(owned))))
    for cid in ids:
        existing = db.scalar(select(Membership).where(Membership.campaign_id == cid, Membership.user_id == user.id))
        if existing:
            existing.role, existing.player_id, existing.co_dm = "dm", None, False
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


def session_remembered(db: Session, token: str | None) -> bool:
    """Whether this browser signed in with "Remember me"."""
    s = db.scalar(select(AuthSession).where(AuthSession.token_hash == hash_token(token or "")))
    return s is not None and s.remember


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


# --- changing email -------------------------------------------------------------------------------------------


def email_owner(db: Session, email: str) -> User | None:
    return db.scalar(select(User).where(User.email == normalize_email(email)))


def move_email(db: Session, user: User, new_email: str) -> None:
    """Give the account a new email. An invitation waiting on that address (a user row with no account yet) is
    merged in: its campaign access moves over, unless the account already has access to that campaign."""
    new_email = normalize_email(new_email)
    other = email_owner(db, new_email)
    if other is not None and other.id != user.id:
        if has_account(other):
            raise SignInRefused("That email now belongs to another account, so the change was cancelled.")
        from app.services import roles

        mine = set(db.scalars(select(Membership.campaign_id).where(Membership.user_id == user.id)))
        for m in db.scalars(select(Membership).where(Membership.user_id == other.id)).all():
            if m.campaign_id in mine:
                db.delete(m)
                db.flush()
                roles.promote_if_needed(db, m.campaign_id)
            else:
                m.user_id = user.id
        # Roles given to that address before it had an account.
        user.is_admin, user.can_create = user.is_admin or other.is_admin, user.can_create or other.can_create
        db.flush()
        db.delete(other)
        db.flush()
    user.email = new_email


# --- DM recovery keys ------------------------------------------------------------------------------------------


def new_recovery_key(db: Session, campaign_id: int) -> str:
    """Make (or replace) a campaign's DM recovery key. The key is returned once and only its hash is kept."""
    raw = secrets.token_hex(12).upper()
    key = "-".join(raw[i : i + 4] for i in range(0, len(raw), 4))
    row = db.get(CampaignRecoveryKey, campaign_id)
    if row is None:
        row = CampaignRecoveryKey(campaign_id=campaign_id, key_hash="")
        db.add(row)
    row.key_hash, row.created_at = hash_token(_norm_key(key)), now()
    db.flush()
    return key


def _norm_key(key: str) -> str:
    return re.sub(r"[^0-9A-Z]", "", key.upper())


def redeem_recovery_key(db: Session, user: User, key: str) -> Campaign | None:
    """Make the user the DM of the campaign the key belongs to (the old DM becomes a Co-DM). The key is used up."""
    row = db.scalar(select(CampaignRecoveryKey).where(CampaignRecoveryKey.key_hash == hash_token(_norm_key(key))))
    if row is None:
        return None
    from app.services import roles

    roles.make_main_dm(db, row.campaign_id, user)
    campaign = db.get(Campaign, row.campaign_id)
    db.delete(row)
    db.flush()
    return campaign
