"""The join page: where invite links land (/api/join/<token>).

Behind a Cloudflare Access gate this is the one path the gate lets through (docs/cloudflare-tunnel.md). The invited
person types their email; if the invite is real and unexpired, the app adds that email to the Access allow list
(app/services/cf_access.py) and sends them on through the gate to the invite page. Without the gate settings, the
page just forwards to the invite page.

A plain server-made page, so it works before the person can load the app. No scripts, nothing from other sites.
"""

from __future__ import annotations

import html
import re
import time
import urllib.parse
from collections import defaultdict, deque

from fastapi import APIRouter, Depends, Form, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from pydantic import EmailStr, TypeAdapter, ValidationError
from sqlalchemy.orm import Session

from app.api.social import _by_token
from app.auth import access, service
from app.auth.settings import env, flag
from app.config import APP_NAME
from app.db import get_session
from app.models import Campaign
from app.services import cf_access

router = APIRouter(prefix="/api/join", tags=["invites"])
DB = Depends(get_session)
_EMAIL = TypeAdapter(EmailStr)

# Tries per client address and per invite, so the page can't be used to fill the list.
WINDOW_SECONDS = 3600
MAX_PER_ADDRESS = 10
MAX_PER_INVITE = 5  # a group link is shared by several players, a one-person link needs one or two
_tries: dict[str, deque] = defaultdict(deque)


def _limited(key: str, limit: int) -> bool:
    now = time.monotonic()
    q = _tries[key]
    while q and now - q[0] > WINDOW_SECONDS:
        q.popleft()
    if len(q) >= limit:
        return True
    q.append(now)
    return False


def _page(title: str, body: str, status: int = 200) -> HTMLResponse:
    return HTMLResponse(
        f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>{html.escape(title)} · {APP_NAME}</title>
<style>
body{{margin:0;font-family:system-ui,sans-serif;background:#f7f4ef;color:#1f1b24}}
main{{max-width:28rem;margin:3rem auto;padding:0 1rem}}
.card{{background:#fff;border-radius:12px;padding:1.25rem;box-shadow:0 1px 3px rgba(0,0,0,.12)}}
h1{{font-size:1.4rem;margin:0 0 .75rem}} p{{line-height:1.5}}
label{{display:block;font-weight:600;margin:.75rem 0 .25rem}}
input{{width:100%;box-sizing:border-box;min-height:44px;padding:.5rem;font-size:1rem;
border:1px solid #888;border-radius:8px}}
.btn{{display:inline-flex;align-items:center;justify-content:center;width:100%;min-height:44px;margin-top:1rem;
border:0;border-radius:8px;background:#5b35c4;color:#fff;font-size:1rem;font-weight:600;text-decoration:none}}
.err{{color:#a1122a;font-weight:600}}
</style></head><body><main><div class="card"><h1>{html.escape(title)}</h1>{body}</div></main></body></html>""",
        status_code=status,
        headers={"Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer"},
    )


def _invite_url(base: str, token: str) -> str:
    return f"{base}/#/invite/{token}"


def _base(request: Request) -> str:
    base = service.link_base(request.headers.get("origin")) or service.link_base(str(request.base_url).rstrip("/"))
    if base is None:
        raise HTTPException(400, "This server doesn't know its own address. Set PUBLIC_URL.")
    return base


def _form(token: str, campaign: str, email: str = "", error: str = "") -> str:
    err = f'<p class="err" role="alert">{html.escape(error)}</p>' if error else ""
    return (
        f"<p>You're invited to <strong>{html.escape(campaign)}</strong>. This server is private, so first enter the "
        "email address you'll sign in with. It's added to the guest list, then you'll get a one-time code at that "
        f"address.</p>{err}"
        f'<form method="post" action="{html.escape(token)}">'
        '<label for="email">Your email address</label>'
        f'<input id="email" name="email" type="email" autocomplete="email" required value="{html.escape(email)}">'
        '<button class="btn" type="submit">Continue</button></form>'
    )


def _invalid() -> HTMLResponse:
    return _page(
        "This invite link doesn't work",
        "<p>It has expired, was already used, or was cancelled. Ask your DM for a new one.</p>",
        404,
    )


def front_page_name() -> str:
    """The short name players type on dragontablet.com, or "" when the host picked none (or a malformed one)."""
    name = env("FRONT_PAGE_NAME")
    return name if flag("FRONT_PAGE_SIGN_IN", False) and re.fullmatch(r"[a-z0-9-]{3,30}", name) else ""


@router.get("/hello")
def hello():
    """Says that this is a Dragon Tablet server and which short name its host picked, and nothing else. The Sign in box
    on dragontablet.com asks before it sends anyone here. It lives under /api/join because that's the one path the gate
    lets through, and any site may read it: the answer is the same for everyone.

    Each host chooses (owner's choice, 2026-12-28): it answers only with FRONT_PAGE_SIGN_IN=true, which go-online.sh
    asks about. dragontablet.com keeps its list of names by asking servers here (site/worker/index.js), so a name can't
    be pointed at a server that didn't pick it."""
    if not flag("FRONT_PAGE_SIGN_IN", False):
        raise HTTPException(404, "Not found")
    said = {"app": "dragon-tablet"}
    if name := front_page_name():
        said["name"] = name
    return JSONResponse(said, headers={"Access-Control-Allow-Origin": "*", "Cache-Control": "no-store"})


@router.get("/{token}")
def join_page(token: str, request: Request, db: Session = DB):
    if not cf_access.configured():
        return RedirectResponse(_invite_url(_base(request), token), status_code=303)
    try:
        inv = _by_token(db, token)
    except HTTPException:
        return _invalid()
    camp = db.get(Campaign, inv.campaign_id)
    return _page("Join the campaign", _form(token, camp.name if camp else "a campaign", inv.email or ""))


@router.post("/{token}")
def join_submit(token: str, request: Request, email: str = Form(default="", max_length=320), db: Session = DB):
    base = _base(request)
    if not cf_access.configured():
        return RedirectResponse(_invite_url(base, token), status_code=303)
    origin = request.headers.get("origin")
    if origin and origin != "null" and urllib.parse.urlsplit(origin).netloc != urllib.parse.urlsplit(base).netloc:
        raise HTTPException(403, "Wrong origin")
    client = request.client.host if request.client else "?"
    if _limited(f"ip:{client}", MAX_PER_ADDRESS) or _limited(f"inv:{service.hash_token(token)}", MAX_PER_INVITE):
        return _page("Too many tries", "<p>Wait an hour and open the invite link again.</p>", 429)
    try:
        inv = _by_token(db, token)
    except HTTPException:
        return _invalid()
    camp = db.get(Campaign, inv.campaign_id)
    name = camp.name if camp else "a campaign"
    try:
        address = service.normalize_email(_EMAIL.validate_python(email.strip()))
    except ValidationError:
        return _page("Join the campaign", _form(token, name, email, "That doesn't look like an email address."), 422)
    # A link sent to one person lets only that address through the gate (owner's choice, 2026-12-28). Links without an
    # address are shared with a group, so any address goes, within the limits above.
    if inv.email and address != service.normalize_email(inv.email):
        return _page(
            "Join the campaign",
            _form(token, name, address, "This invite was sent to another email address. Use that one, or ask your DM."),
            403,
        )
    try:
        cf_access.allow(db, address)
    except cf_access.AccessListError:
        db.rollback()
        return _page(
            "Couldn't add you yet",
            "<p>The server couldn't reach the guest list just now. Try again in a minute, or tell your DM.</p>",
            502,
        )
    db.commit()
    # Through a page of the server, not straight to the app: a browser that has the app saved would skip the gate.
    nxt = html.escape(f"{base}/api/auth/enter?to={urllib.parse.quote(f'/invite/{token}', safe='')}")
    then = "see the invite" if access.enabled() else "see the invite and can sign in or create your account"
    name = front_page_name()
    later = f"<p>Next time, go to dragontablet.com, press Sign in and type <strong>{name}</strong>.</p>" if name else ""
    return _page(
        "You're on the guest list",
        f"<p>Next, the private server's gate asks for your email. Use <strong>{html.escape(address)}</strong>; it "
        f"emails you a code to type in. Then you'll {then}.</p>"
        f'<a class="btn" href="{nxt}">Continue</a>{later}',
    )
