"""Sign in with Google (OpenID Connect, authorization-code flow with PKCE), next to the sign-in links.

Turned on by GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (server-side only, never sent to a browser). No Google
script runs in the app: the button is a plain link to /api/auth/google/start, the server sends the browser to
Google, and Google sends it back to /api/auth/google/callback, where the server swaps the one-time code for the
person's verified email directly with Google.

Which account it signs in to:
1. The account already linked to that Google account (its permanent ID, "sub"), whatever either email is now.
2. Otherwise the account with the same email, which is then linked. Only Gmail addresses and Google Workspace
   addresses are trusted for this (Google's own advice: other addresses on a Google account were checked once,
   when the account was made, and may have changed hands since). Other addresses use the sign-in link instead.
3. Otherwise a new account, with the same sign-up rules as sign-in links (ALLOW_SIGNUPS, or an invite link).

Google only accepts return addresses that are https:// on a real domain name, or http://localhost. A plain-HTTP
private IP address (http://192.168.1.20:8000) is refused by Google, so the button stays hidden there. See
docs/google-sign-in.md.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from urllib.parse import urlsplit

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import service
from app.auth import settings as cfg
from app.models import User

log = logging.getLogger("character_tablet.auth.google")

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
ISSUERS = ("https://accounts.google.com", "accounts.google.com")
CALLBACK_PATH = "/api/auth/google/callback"
STATE_COOKIE = "ct_google"
STATE_MINUTES = 10
# Addresses whose owner Google vouches for now, not just when the Google account was made.
GMAIL_DOMAINS = ("gmail.com", "googlemail.com")


def client_id() -> str:
    return cfg.env("GOOGLE_CLIENT_ID")


def configured() -> bool:
    return bool(client_id() and cfg.env("GOOGLE_CLIENT_SECRET"))


def _google_accepts(base: str) -> bool:
    """Whether Google allows a return address on this base URL: https on a domain name, or http on localhost."""
    parts = urlsplit(base)
    host = (parts.hostname or "").lower()
    if host == "localhost" or host.endswith(".localhost") or host in ("127.0.0.1", "::1"):
        return parts.scheme in ("http", "https")
    if parts.scheme != "https" or "." not in host:
        return False
    try:
        import ipaddress

        ipaddress.ip_address(host)
        return False  # Google refuses raw IP addresses
    except ValueError:
        return True


def app_base(request_url: str) -> str | None:
    """The address the app is opened at: PUBLIC_URL, else (for testing on this computer) the request's own address
    when it is localhost or a private network address."""
    public = cfg.env("PUBLIC_URL").rstrip("/")
    if public:
        return public
    parts = urlsplit(request_url)
    if parts.scheme in ("http", "https") and parts.hostname and service._is_local_host(parts.hostname):
        return f"{parts.scheme}://{parts.netloc}"
    return None


def available(request_url: str) -> bool:
    """Show the Google button: set up, and the app's address is one Google will send people back to."""
    base = app_base(request_url)
    return configured() and base is not None and _google_accepts(base)


def setup_state(request_url: str) -> str:
    """For the sign-in page: "ready", "needs_https" (keys set, but this address is one Google refuses) or "off"."""
    if not configured():
        return "off"
    return "ready" if available(request_url) else "needs_https"


def redirect_uri(base: str) -> str:
    return base + CALLBACK_PATH


# --- the round trip -------------------------------------------------------------------------------------------


@dataclass
class Pending:
    """Kept in a short-lived HttpOnly cookie between /start and /callback."""

    state: str
    verifier: str
    nonce: str
    invite: str
    remember: bool = True

    def dump(self) -> str:
        return ".".join([self.state, self.verifier, self.nonce, self.invite, "1" if self.remember else "0"])

    @classmethod
    def load(cls, raw: str | None) -> Pending | None:
        parts = (raw or "").split(".")
        if len(parts) != 5 or not all(parts[:3]):
            return None
        return cls(*parts[:4], remember=parts[4] == "1")


def begin(base: str, invite: str | None, remember: bool = True) -> tuple[str, Pending]:
    """The Google address to send the browser to, and what to remember until it comes back."""
    invite_ok = invite if invite and invite.replace("-", "").replace("_", "").isalnum() else ""
    p = Pending(secrets.token_urlsafe(24), secrets.token_urlsafe(48), secrets.token_urlsafe(24), invite_ok, remember)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(p.verifier.encode()).digest()).rstrip(b"=").decode()
    query = {
        "client_id": client_id(),
        "redirect_uri": redirect_uri(base),
        "response_type": "code",
        "scope": "openid email",
        "state": p.state,
        "nonce": p.nonce,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "prompt": "select_account",
    }
    return f"{AUTH_URL}?{urllib.parse.urlencode(query)}", p


class GoogleRefused(Exception):
    """`code` is a short reason the sign-in page turns into a message."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def exchange_code(base: str, code: str, verifier: str) -> dict:
    """Swap the one-time code for an ID token, straight from Google over HTTPS (with the client secret)."""
    form = urllib.parse.urlencode(
        {
            "code": code,
            "client_id": client_id(),
            "client_secret": cfg.env("GOOGLE_CLIENT_SECRET"),
            "redirect_uri": redirect_uri(base),
            "grant_type": "authorization_code",
            "code_verifier": verifier,
        }
    ).encode()
    req = urllib.request.Request(TOKEN_URL, data=form, headers={"Content-Type": "application/x-www-form-urlencoded"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        log.warning("Google refused the sign-in code: %s %s", e.code, e.read()[:300])
        raise GoogleRefused("failed") from e
    except (OSError, ValueError) as e:
        log.warning("Couldn't reach Google: %s", e)
        raise GoogleRefused("unreachable") from e


def read_id_token(id_token: str, nonce: str) -> dict:
    """The ID token's claims, after checking who it is for and that it is fresh.

    It came straight from Google's token endpoint over HTTPS in answer to our client secret, so (as Google's
    OpenID Connect guide says) its signature needn't be checked again; its claims still are."""
    try:
        payload = id_token.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    except (IndexError, ValueError) as e:
        raise GoogleRefused("failed") from e
    if (
        claims.get("iss") not in ISSUERS
        or claims.get("aud") != client_id()
        or claims.get("nonce") != nonce
        or float(claims.get("exp", 0)) < time.time()
        or not claims.get("sub")
    ):
        raise GoogleRefused("failed")
    return claims


def trusted_email(claims: dict) -> str | None:
    """The Google account's email, if Google vouches for it being this person's now (see the module notes)."""
    email = service.normalize_email(str(claims.get("email") or ""))
    if not email or claims.get("email_verified") not in (True, "true"):
        return None
    domain = email.rsplit("@", 1)[-1]
    if domain in GMAIL_DOMAINS or (claims.get("hd") and str(claims["hd"]).lower() == domain):
        return email
    return None


def find_or_create_user(db: Session, claims: dict, invited: bool) -> User:
    sub = str(claims["sub"])
    user = db.scalar(select(User).where(User.google_sub == sub))
    if user is not None:
        return user
    email = trusted_email(claims)
    if email is None:
        raise GoogleRefused("unverified")
    user = service.email_owner(db, email)
    if user is not None:
        if user.google_sub and user.google_sub != sub:
            raise GoogleRefused("linked_other")
    else:
        if not invited and not service.may_sign_in(db, email):
            raise GoogleRefused("closed")
        user = service.get_or_create_user(db, email)
    user.google_sub = sub
    db.flush()
    return user
