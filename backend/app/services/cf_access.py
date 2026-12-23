"""Keep the Cloudflare Access allow list in step with who is invited (owner's choice, 2026-12-23).

When the app runs behind a Cloudflare Tunnel with an Access gate (docs/cloudflare-tunnel.md), only emails on a Zero
Trust list get past the gate. Invite links point at /api/join/<token>, the one path the gate lets through: the
invited person types their email there, and the app adds it to that list. When an account is deleted, or loses its
last campaign, the app takes its email off again, but only emails the app added itself (AccessGrant rows).

Settings (server-side only, /etc/dragon-tablet/env):
    CF_ACCOUNT_ID       the Cloudflare account ID
    CF_ACCESS_LIST_ID   the Zero Trust list (type Emails) the Access policy allows
    CF_API_TOKEN        an API token with only "Zero Trust: Edit" on that account
Without all three, nothing here does anything and join links go straight to the invite page.

API: PATCH /accounts/{account_id}/gateway/lists/{list_id} with {"append": [{"value": ...}], "remove": [...]}.
"""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import settings as cfg
from app.models import AccessGrant, Membership, User

log = logging.getLogger("character_tablet.cf_access")
API = "https://api.cloudflare.com/client/v4"


class AccessListError(Exception):
    pass


def configured() -> bool:
    return all(cfg.env(k) for k in ("CF_ACCOUNT_ID", "CF_ACCESS_LIST_ID", "CF_API_TOKEN"))


def _call(method: str, path: str, body: dict | None = None) -> dict:
    url = f"{API}/accounts/{cfg.env('CF_ACCOUNT_ID')}/gateway/lists/{cfg.env('CF_ACCESS_LIST_ID')}{path}"
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={"Authorization": f"Bearer {cfg.env('CF_API_TOKEN')}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        detail = e.read()[:300]
        log.warning("Cloudflare list %s %s failed: %s %s", method, path or "/", e.code, detail)
        raise AccessListError(f"Cloudflare answered {e.code}") from e
    except (OSError, ValueError) as e:
        log.warning("Couldn't reach Cloudflare: %s", e)
        raise AccessListError("Couldn't reach Cloudflare") from e


def _on_list(email: str) -> bool:
    items = _call("GET", "/items").get("result") or []
    return any(str(i.get("value", "")).lower() == email for i in items)


def allow(db: Session, email: str) -> None:
    """Put the email on the allow list (no-op if the app already did). Raises AccessListError."""
    if db.scalar(select(AccessGrant.id).where(AccessGrant.email == email)) is None:
        try:
            _call("PATCH", "", {"append": [{"value": email, "description": "Added by Dragon Tablet invite"}]})
        except AccessListError:
            if not _on_list(email):  # e.g. already listed by hand: fine
                raise
        db.add(AccessGrant(email=email))
        db.flush()


def revoke(db: Session, emails: list[str]) -> None:
    """Take emails the app added off the allow list. Never raises: a failure is logged, the grant row kept."""
    if not configured():
        return
    grants = list(db.scalars(select(AccessGrant).where(AccessGrant.email.in_(emails))))
    if not grants:
        return
    try:
        _call("PATCH", "", {"remove": [g.email for g in grants]})
    except AccessListError:
        return
    for g in grants:
        db.delete(g)
    db.flush()


def revoke_if_unused(db: Session, user: User | None) -> None:
    """After someone is removed from a campaign: if they're in none now, take their email off the list."""
    if user is None:
        return
    if db.scalar(select(Membership.id).where(Membership.user_id == user.id).limit(1)) is None:
        revoke(db, [user.email])
