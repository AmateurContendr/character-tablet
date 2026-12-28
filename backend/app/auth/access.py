"""One sign-in: let the Cloudflare Access gate say who someone is (owner's choice, 2026-12-28).

Behind the gate (docs/cloudflare-tunnel.md) Cloudflare has already emailed the visitor a code, so it knows their email.
It adds a signed note (a JWT) to every request it lets through, in the Cf-Access-Jwt-Assertion header. With both
settings below, the app checks that note on every request and uses the account with that email. There is no second
sign-in and no session of our own: Cloudflare decides how long someone stays signed in.

A note counts only if all of this holds, so nobody can write their own:
- it is signed with one of the team's keys, fetched from https://<team domain>/cdn-cgi/access/certs
- it was made for this app (audience) by this team (issuer), and hasn't expired
- it is about a person with an email address (a service token has none)

Settings (deploy/linux/one-sign-in.sh fills them in):
    CF_ACCESS_TEAM_DOMAIN   e.g. "your-team.cloudflareaccess.com"
    CF_ACCESS_AUD           the Access application's audience tag
Without both, or for a request that didn't come through the gate, the app's own sign-in works as always.
"""

from __future__ import annotations

import json
import logging
import threading
import time
import urllib.request
from dataclasses import dataclass
from datetime import UTC, datetime

import jwt
from fastapi import Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import service
from app.auth import settings as cfg
from app.models import User

log = logging.getLogger("dragon_tablet.access")
HEADER = "Cf-Access-Jwt-Assertion"
KEYS_FRESH_SECONDS = 3600  # Cloudflare changes its keys every few weeks and keeps the old one valid for days
RETRY_SECONDS = 15  # how often to ask again after a failure or for a key we don't know
LEEWAY_SECONDS = 30  # clocks differ a little

INVALID, UNREACHABLE = "invalid", "unreachable"


@dataclass(frozen=True)
class Gate:
    """What the gate says about a request: an email, or why its note can't be used."""

    email: str = ""
    problem: str | None = None
    signed_in_at: datetime | None = None


def _team() -> str:
    return cfg.env("CF_ACCESS_TEAM_DOMAIN").removeprefix("https://").rstrip("/").lower()


def enabled() -> bool:
    return bool(_team() and cfg.env("CF_ACCESS_AUD"))


# --- Cloudflare's public keys -----------------------------------------------------------------------------------

_lock = threading.Lock()
_keys: dict[str, jwt.PyJWK] = {}
_fetched_at = _tried_at = float("-inf")


def _fetch_keys() -> dict[str, jwt.PyJWK]:
    req = urllib.request.Request(f"https://{_team()}/cdn-cgi/access/certs", headers={"User-Agent": "dragon-tablet"})
    with urllib.request.urlopen(req, timeout=5) as r:
        return {k.key_id: k for k in jwt.PyJWKSet.from_dict(json.loads(r.read())).keys if k.key_id}


def _key(kid: str) -> jwt.PyJWK | None:
    """The key with this ID. Keys already known keep working while Cloudflare can't be reached."""
    global _keys, _fetched_at, _tried_at
    with _lock:
        now = time.monotonic()
        stale = kid not in _keys or now - _fetched_at > KEYS_FRESH_SECONDS
        if stale and now - _tried_at > RETRY_SECONDS:
            _tried_at = now
            try:
                _keys, _fetched_at = _fetch_keys(), now
            except (OSError, ValueError, AttributeError, jwt.PyJWTError) as e:
                log.warning("Couldn't get Cloudflare Access keys from %s: %s", _team(), e)
        return _keys.get(kid)


# --- Reading the note -------------------------------------------------------------------------------------------


def _read(token: str) -> Gate:
    try:
        key = _key(str(jwt.get_unverified_header(token).get("kid")))
        if key is None:
            return Gate(problem=INVALID if _keys else UNREACHABLE)
        claims = jwt.decode(
            token,
            key.key,
            algorithms=["RS256"],
            audience=cfg.env("CF_ACCESS_AUD"),
            issuer=f"https://{_team()}",
            leeway=LEEWAY_SECONDS,
            options={"require": ["exp", "iat", "aud", "iss"]},
        )
    except jwt.PyJWTError as e:
        log.warning("Refused a Cloudflare Access token: %s", e)
        return Gate(problem=INVALID)
    email = claims.get("email")
    if claims.get("type") != "app" or not isinstance(email, str) or "@" not in email:
        return Gate(problem=INVALID)
    return Gate(service.normalize_email(email), signed_in_at=datetime.fromtimestamp(claims["iat"], UTC))


def gate(request: Request) -> Gate | None:
    """None when this request didn't come through the gate (or one sign-in is off): the app's own sign-in applies."""
    token = request.headers.get(HEADER)
    if not token or not enabled():
        return None
    if not hasattr(request.state, "gate"):
        request.state.gate = _read(token)
    return request.state.gate


def user_for_gate(db: Session, g: Gate) -> User | None:
    """The account with the gate's email. An account waiting to be deleted stays signed out until its owner says to
    keep it (POST /api/auth/access)."""
    if g.problem:
        return None
    user = db.scalar(select(User).where(User.email == g.email))
    if user is None or user.delete_after is not None:
        return None
    if user.last_login_at is None or service._aware(user.last_login_at) < g.signed_in_at:
        service.note_sign_in(db, user)
        db.commit()
    return user


def request_user(db: Session, request: Request) -> User | None:
    """Who is signed in. Through the gate only the gate decides, never a leftover session cookie."""
    g = gate(request)
    if g is None:
        return service.user_for_session(db, request.cookies.get(cfg.COOKIE_NAME))
    return user_for_gate(db, g)
