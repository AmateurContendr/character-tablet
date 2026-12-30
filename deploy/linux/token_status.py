#!/usr/bin/env python3
"""Check whether this server's saved tokens work, by using each one. go-online.sh runs this as root.

    python3 token_status.py                 # check everything
    python3 token_status.py cloudflare      # one of: cloudflare, signin, tunnel, gmail, google, address, button

It asks the service itself (Cloudflare, the mail server, Google) and never prints a token. Settings come from
/etc/dragon-tablet/env. A variable named NEW_<setting> replaces a saved one, so go-online.sh can try a new token before
saving it. Exit code: 0 nothing is broken, 1 something is, 2 something couldn't be checked.
"""

from __future__ import annotations

import json
import os
import re
import smtplib
import ssl
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

CONF = Path(os.environ.get("DRAGON_TABLET_CONF", "/etc/dragon-tablet"))
API = os.environ.get("CF_API_BASE", "https://api.cloudflare.com/client/v4")
LIST = os.environ.get("DRAGON_TABLET_LIST", "https://dragontablet.com") + "/api/names"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
METRICS_PORTS = range(20241, 20246)  # where cloudflared reports its state, first free one wins

OK, BAD, OFF, UNSURE = "Working", "NOT WORKING", "Not set up", "Can't tell"
COLORS = {OK: "32", BAD: "31", OFF: "2", UNSURE: "33"}
Result = tuple[str, str]


class Unreachable(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def settings() -> dict[str, str]:
    out: dict[str, str] = {}
    try:
        lines = (CONF / "env").read_text().split("\n")
    except OSError:
        lines = []
    for line in lines:
        key, eq, value = line.partition("=")
        if eq and not key.startswith("#"):
            out[key.strip()] = value.strip()
    out.update({k[4:]: v for k, v in os.environ.items() if k.startswith("NEW_")})
    return out


def fetch(url: str, headers: dict | None = None, form: dict | None = None) -> tuple[int, dict, str]:
    """Status, JSON body (or {}) and Location. Doesn't follow redirects."""
    data = urllib.parse.urlencode(form).encode() if form is not None else None
    req = urllib.request.Request(url, data=data, headers={"User-Agent": "dragon-tablet-setup", **(headers or {})})
    try:
        r = urllib.request.build_opener(NoRedirect).open(req, timeout=15)
    except urllib.error.HTTPError as e:
        r = e
    except (OSError, ValueError) as e:
        raise Unreachable(str(getattr(e, "reason", e))) from e
    with r:
        try:
            body = json.loads(r.read(200_000) or b"{}")
        except (OSError, ValueError):
            body = {}
        return r.status, body if isinstance(body, dict) else {}, r.headers.get("Location") or ""


def check_cloudflare(env: dict[str, str]) -> Result:
    token, account = env.get("CF_API_TOKEN", ""), env.get("CF_ACCOUNT_ID", "")
    if not token:
        return OFF, "Invites can't add players to the gate until there is one."
    if not re.fullmatch(r"[\w.-]+", token, re.ASCII):
        return BAD, "It was saved with extra, maybe invisible, characters. Run the initial setup to repair it."
    auth = {"Authorization": f"Bearer {token}"}
    paths = ["/user/tokens/verify"] + ([f"/accounts/{account}/tokens/verify"] if account else [])
    found: dict = {}
    for path in paths:  # a token belongs to a person or to an account
        status, body, _ = fetch(API + path, auth)
        if status >= 500 or status == 429:
            return UNSURE, f"Cloudflare answered with error {status}. Try again in a few minutes."
        if status == 200:
            found = body.get("result") or {}
            break
    if not found:
        return BAD, "Cloudflare doesn't accept it. It was deleted, replaced (rolled) or copied incompletely."
    if found.get("status") != "active":
        return BAD, f"Cloudflare says it is {found.get('status')}."
    until = f" Expires {found['expires_on'][:10]}." if found.get("expires_on") else " It doesn't expire."
    if not account:
        return OK, "Cloudflare accepts it. Its permissions are checked when the initial setup runs." + until
    missing = []
    for path, name in (("/gateway/lists", "Zero Trust"), ("/access/apps", "Access: Apps and Policies")):
        status, body, _ = fetch(f"{API}/accounts/{account}{path}", auth)
        if "access.api.error.not_enabled" in str(body.get("errors")):
            return BAD, "Cloudflare accepts it, but Zero Trust is switched off. Run the initial setup."
        if status in (401, 403):
            missing.append(name)
        elif status != 200:
            return UNSURE, f"Cloudflare accepts it, but checking its permissions gave error {status}."
    if missing:
        return BAD, f"It can't use {' or '.join(missing)} in the Cloudflare account this server uses."
    if env.get("CF_ACCESS_LIST_ID"):
        status, _, _ = fetch(f"{API}/accounts/{account}/gateway/lists/{env['CF_ACCESS_LIST_ID']}", auth)
        if status == 404:
            return BAD, "The token is fine, but the invite list was deleted. Run the initial setup again."
    return OK, "Cloudflare accepts it and it can read the gate's settings." + until


def check_sign_in(env: dict[str, str]) -> Result:
    team, aud = env.get("CF_ACCESS_TEAM_DOMAIN", ""), env.get("CF_ACCESS_AUD", "")
    if not (team and aud):
        return OFF, "People sign in at the app itself. Behind a gate that's a second sign-in; one-sign-in.sh ends it."
    status, body, _ = fetch(f"https://{team}/cdn-cgi/access/certs")
    if status != 200 or not body.get("keys"):
        return BAD, f"{team} doesn't give the keys to check sign-ins with. Run one-sign-in.sh again."
    token, account = env.get("CF_API_TOKEN", ""), env.get("CF_ACCOUNT_ID", "")
    if token and account:
        url = f"{API}/accounts/{account}/access/apps?per_page=100"
        status, body, _ = fetch(url, {"Authorization": f"Bearer {token}"})
        if status == 200 and not any(a.get("aud") == aud for a in body.get("result") or []):
            return BAD, "The gate was made again since this was set up. Run one-sign-in.sh again."
    return OK, "Cloudflare's emailed code signs people in to the app too."


def service_active() -> bool:
    return subprocess.run(["systemctl", "is-active", "-q", "dragon-tablet-tunnel"], check=False).returncode == 0


def check_tunnel(env: dict[str, str]) -> Result:
    file = CONF / "tunnel.env"
    if not file.exists() or not file.stat().st_size:
        return OFF, "This server isn't connected to Cloudflare."
    if not service_active():
        return BAD, "The tunnel isn't running. See why: journalctl -u dragon-tablet-tunnel -n 30"
    local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for port in METRICS_PORTS:
        try:
            with local.open(f"http://127.0.0.1:{port}/ready", timeout=3) as r:
                n = json.loads(r.read()).get("readyConnections", 0)
        except urllib.error.HTTPError:
            return BAD, "It's running, but Cloudflare isn't accepting the connection. The token may have been replaced."
        except (OSError, ValueError):
            continue
        return OK, f"Connected to Cloudflare ({n} connection{'' if n == 1 else 's'})."
    return UNSURE, "It's running, but didn't say whether it's connected."


def check_address(env: dict[str, str]) -> Result:
    base = env.get("PUBLIC_URL", "")
    if not base.startswith("https://"):
        return OFF, f"Home network only: {base}"
    try:
        status, _, where = fetch(f"{base}/api/health")
    except Unreachable as e:
        return UNSURE, f"{base} didn't answer ({e}). A new address can take a few minutes."
    host = urllib.parse.urlsplit(where).hostname or ""
    if host.endswith(".cloudflareaccess.com"):
        return OK, f"{base} answers, and the gate is in front of it."
    if status == 200:
        return UNSURE, f"{base} answers, but without a Cloudflare gate. Only the app's own sign-in protects it."
    return BAD, f"{base} answers with error {status}."


def check_gmail(env: dict[str, str]) -> Result:
    host = env.get("SMTP_HOST", "")
    if not host:
        return OFF, "Emails (invites, email changes, sign-in links) go to the server's log instead."
    security, user = env.get("SMTP_SECURITY", "starttls").lower(), env.get("SMTP_USERNAME", "")
    if user and not env.get("SMTP_PASSWORD"):
        return BAD, f"No password is saved for {user}."
    context = ssl.create_default_context()
    try:
        port = int(env.get("SMTP_PORT") or 587)
        if security == "ssl":
            smtp = smtplib.SMTP_SSL(host, port, timeout=15, context=context)
        else:
            smtp = smtplib.SMTP(host, port, timeout=15)
        with smtp:
            if security == "starttls":
                smtp.starttls(context=context)
            if user:
                smtp.login(user, env.get("SMTP_PASSWORD", ""))
    except smtplib.SMTPAuthenticationError:
        return BAD, f"{host} refused the password for {user}. With Gmail it has to be an app password."
    except (OSError, ValueError, smtplib.SMTPException) as e:
        return UNSURE, f"Couldn't finish signing in to {host}: {e}"
    return OK, f"{host} accepts the password for {user or 'this server'}. (No email was sent.)"


def check_google(env: dict[str, str]) -> Result:
    client, secret = env.get("GOOGLE_CLIENT_ID", ""), env.get("GOOGLE_CLIENT_SECRET", "")
    if not client and not secret:
        return OFF, "The sign-in page has no Google button."
    if not (client and secret):
        return BAD, "Only one of the client ID and the client secret is saved."
    # Google has no way to just check a secret. Trading in a made-up code does it: a wrong ID or secret is refused as
    # invalid_client, and with the right ones only the code is refused.
    form = {
        "code": "check",
        "client_id": client,
        "client_secret": secret,
        "grant_type": "authorization_code",
        "redirect_uri": env.get("PUBLIC_URL", "").rstrip("/") + "/api/auth/google/callback",
    }
    _, body, _ = fetch(GOOGLE_TOKEN_URL, form=form)
    error = body.get("error")
    if error in ("invalid_client", "unauthorized_client"):
        return BAD, "Google doesn't accept this client ID and secret."
    if error == "redirect_uri_mismatch":
        return BAD, f"In Google Cloud, add this redirect URI: {form['redirect_uri']}"
    if error == "invalid_grant":
        return OK, "Google accepts the client ID and secret."
    return UNSURE, f"Google gave an answer this check doesn't know ({error or 'empty'})."


def check_button(env: dict[str, str]) -> Result:
    if env.get("FRONT_PAGE_SIGN_IN", "").lower() != "true":
        return OFF, "Not joinable through dragontablet.com. Players open the address directly."
    base = env.get("PUBLIC_URL", "")
    if not base.startswith("https://"):
        return BAD, "It needs an https address, and this server has none."
    status, body, _ = fetch(f"{base}/api/join/hello")
    if status == 200 and body.get("app") == "dragon-tablet":
        address, name = base.removeprefix("https://").rstrip("/"), env.get("FRONT_PAGE_NAME", "")
        if not name:
            return OK, f"Joinable through dragontablet.com, by typing {address} there."
        status, listed, _ = fetch(f"{LIST}/{name}")
        if status == 200 and listed.get("address") == address:
            return OK, f"Joinable through dragontablet.com, by typing {name} there."
        if status in (200, 404):
            return BAD, f"The name {name} isn't registered for this server. Pick it again under Sign-in options."
        return UNSURE, f"Joinable by typing {address}, but the name {name} couldn't be checked."
    if status in (301, 302, 303, 307):
        return BAD, "The gate stops the question. Run the initial setup to repair the join page's door."
    return BAD, f"{base} didn't say it's a Dragon Tablet server (answer {status})."


CHECKS = {
    "cloudflare": ("Cloudflare gate token", check_cloudflare),
    "signin": ("One sign-in", check_sign_in),
    "tunnel": ("Cloudflare tunnel token", check_tunnel),
    "gmail": ("Email password", check_gmail),
    "google": ("Google sign-in keys", check_google),
    "address": ("Public address", check_address),
    "button": ("dragontablet.com", check_button),
}


def main(argv: list[str]) -> int:
    if any(a not in CHECKS for a in argv):
        print(__doc__)
        return 1
    env = settings()
    states = []
    for key in argv or CHECKS:
        label, check = CHECKS[key]
        try:
            state, text = check(env)
        except Unreachable as e:
            state, text = UNSURE, f"Couldn't reach the service: {e}"
        states.append(state)
        shown = f"\033[{COLORS[state]}m{state:<12}\033[0m" if sys.stdout.isatty() else f"{state:<12}"
        print(f"  {label:<24}{shown} {text}", flush=True)
    return 1 if BAD in states else 2 if UNSURE in states else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
