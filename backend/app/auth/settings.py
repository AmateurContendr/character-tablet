"""Sign-in settings, read from environment variables (or backend/.env, which git ignores).

Email delivery
    SMTP_HOST, SMTP_PORT (587), SMTP_USERNAME, SMTP_PASSWORD, SMTP_FROM, SMTP_SECURITY ("starttls", "ssl", "none").
    Without SMTP_HOST, sign-in links are printed in the back-end window instead of emailed. That is fine when the
    app is only used on the computer running it.
PUBLIC_URL
    The address people open the app at, e.g. "http://192.168.1.20:8000". Sign-in links point there. When unset,
    links use the address the request came from, if it is this computer or a private home-network address.
GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
    Turn on "Sign in with Google" (app/auth/google.py, docs/google-sign-in.md). Server-side only. The button shows
    only when the app's address is https on a domain name, or localhost.
CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD
    Behind a Cloudflare Access gate: use the gate's sign-in instead of the app's own (app/auth/access.py).
ALLOW_SIGNUPS
    "true" (default): any email address can sign in and create campaigns. "false": only addresses that were
    invited to a campaign (or already have an account) can sign in.
AUTH_MAX_LINKS
    Sign-in links one address may request per 15 minutes (default 5).
AUTH_EXPOSE_LINKS
    Testing only. "true" returns the sign-in link in the API response. Never set it on a shared server.
"""

from __future__ import annotations

import os

LOGIN_TOKEN_MINUTES = 15
SESSION_DAYS = 90  # with "Remember me"
SHORT_SESSION_HOURS = 24  # without it: the cookie goes when the browser closes, the session after this at the latest
COOKIE_NAME = "ct_session"
CSRF_HEADER = "X-Character-Tablet"


def env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


def flag(name: str, default: bool) -> bool:
    v = env(name)
    return default if not v else v.lower() in ("1", "true", "yes", "on")


def max_links_per_window() -> int:
    return int(env("AUTH_MAX_LINKS", "5") or 5)
