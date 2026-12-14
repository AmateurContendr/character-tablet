"""Sign-in settings, read from environment variables (or backend/.env, which git ignores).

Email delivery
    SMTP_HOST, SMTP_PORT (587), SMTP_USERNAME, SMTP_PASSWORD, SMTP_FROM, SMTP_SECURITY ("starttls", "ssl", "none").
    Without SMTP_HOST, sign-in links are printed in the back-end window instead of emailed. That is fine when the
    app is only used on the computer running it.
PUBLIC_URL
    The address people open the app at, e.g. "http://192.168.1.20:8000". Sign-in links point there. When unset,
    links use the address the request came from, if it is this computer or a private home-network address.
ALLOW_SIGNUPS
    "true" (default): any email address can sign in and create campaigns. "false": only addresses that were
    invited to a campaign (or already have an account) can sign in.
AUTH_EXPOSE_LINKS
    Testing only. "true" returns the sign-in link in the API response. Never set it on a shared server.
"""

from __future__ import annotations

import os

LOGIN_TOKEN_MINUTES = 15
SESSION_DAYS = 30
MAX_LINKS_PER_EMAIL_PER_WINDOW = 5
COOKIE_NAME = "ct_session"
CSRF_HEADER = "X-Character-Tablet"


def env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


def flag(name: str, default: bool) -> bool:
    v = env(name)
    return default if not v else v.lower() in ("1", "true", "yes", "on")
