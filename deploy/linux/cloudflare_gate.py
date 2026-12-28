#!/usr/bin/env python3
"""Set up the Cloudflare Access gate for a Dragon Tablet server. go-online.sh runs this; it needs only Python 3.

    CF_API_TOKEN=... python3 cloudflare_gate.py <account id> <domain> <owner's email>
    CF_API_TOKEN=... python3 cloudflare_gate.py --find <account id> <domain>

It makes what docs/cloudflare-tunnel.md section 3 describes, skipping whatever already exists:
  - the email list "Dragon Tablet players", with the owner on it
  - the gate: an Access application for the domain that lets in the people on that list (one-time PIN by email)
  - the join page's door: api/join outside the gate, so an invited person can add their own email
Prints the list's ID on standard output, and everything else on standard error.
--find changes nothing. It prints what the app needs to recognise the gate's signed notes, on two lines: the team
domain and the gate's audience tag (one-sign-in.sh uses it).
Exit codes: 0 done, 2 the token was refused, 3 Zero Trust isn't switched on yet, 1 anything else.
"""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

API = os.environ.get("CF_API_BASE", "https://api.cloudflare.com/client/v4")
LIST_NAME = "Dragon Tablet players"
NOT_ENABLED = "access.api.error.not_enabled"  # a 403 like a missing permission, but it means Zero Trust is off
SESSION = "730h"  # one month between checks at the gate


class Refused(Exception):
    pass


class Failed(Exception):
    def __init__(self, why: str, status: int = 0):
        super().__init__(why)
        self.status = status


def reason(raw: bytes) -> str:
    """Why Cloudflare said no: its own error messages, or the start of whatever else it answered."""
    text = raw.decode(errors="replace")
    try:
        errors = json.loads(text).get("errors") or []
        why = "; ".join(f"{x.get('message')} (code {x.get('code')})" if isinstance(x, dict) else str(x) for x in errors)
    except (ValueError, AttributeError):
        why = ""
    return why or " ".join(re.sub(r"<[^>]*>", " ", text).split())[:200] or "an empty answer"


def note(text: str) -> None:
    print(text, file=sys.stderr)


class Cloudflare:
    def __init__(self, account: str, token: str):
        self.base = f"{API}/accounts/{account}"
        self.token = token

    def call(self, method: str, path: str, body: dict | None = None):
        req = urllib.request.Request(
            self.base + path,
            method=method,
            data=json.dumps(body).encode() if body is not None else None,
            headers={"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            why = f"{method} {path.split('?')[0]}: {e.code} {reason(e.read())}"
            if e.code in (401, 403) and NOT_ENABLED not in why:
                raise Refused(why) from e
            raise Failed(why, e.code) from e
        except (OSError, ValueError) as e:
            raise Failed(f"Couldn't reach Cloudflare: {e}") from e

    def all(self, path: str) -> list[dict]:
        out: list[dict] = []
        page = 1
        while True:
            got = self.call("GET", f"{path}?page={page}&per_page=50")
            rows = got.get("result") or []
            out += rows
            info = got.get("result_info") or {}
            total = info.get("total_count")
            if not rows or total is None or len(out) >= total:
                return out
            page += 1


def ensure_zero_trust(cf: Cloudflare) -> bool:
    """Access needs a Zero Trust organization (the free plan has one). True if there is one now."""
    try:
        if cf.call("GET", "/access/organizations").get("result"):
            return True
    except Failed as e:
        if e.status == 400:  # nothing in this question can be wrong except the token it's sent with
            raise Refused(str(e)) from e
        if e.status != 404 and NOT_ENABLED not in str(e):
            raise
    try:
        cf.call("POST", "/access/organizations", {"name": "Dragon Tablet"})
        note("Switched on Cloudflare Zero Trust.")
        return True
    except Failed as e:
        note(f"Zero Trust isn't switched on ({e}).")
        return False


def ensure_pin(cf: Cloudflare) -> None:
    if not any(p.get("type") == "onetimepin" for p in cf.all("/access/identity_providers")):
        cf.call("POST", "/access/identity_providers", {"type": "onetimepin", "name": "One-time PIN", "config": {}})
        note("Turned on sign-in codes by email.")


def ensure_list(cf: Cloudflare, owner: str) -> str:
    found = next(
        (x for x in cf.all("/gateway/lists") if x.get("name") == LIST_NAME and x.get("type") == "EMAIL"), None
    )
    item = {"value": owner, "description": "Runs this server"}
    if found is None:
        made = cf.call("POST", "/gateway/lists", {"name": LIST_NAME, "type": "EMAIL", "items": [item]})["result"]
        note(f"Made the email list “{LIST_NAME}”.")
        return made["id"]
    path = f"/gateway/lists/{found['id']}"
    if not any(str(i.get("value", "")).lower() == owner for i in cf.all(path + "/items")):
        cf.call("PATCH", path, {"append": [item]})
    return found["id"]


def ensure_policy(cf: Cloudflare, name: str, decision: str, rule: dict) -> str:
    for p in cf.all("/access/policies"):
        if p.get("name") == name and p.get("decision") == decision and p.get("include") == [rule]:
            return p["id"]
    return cf.call("POST", "/access/policies", {"name": name, "decision": decision, "include": [rule]})["result"]["id"]


def ensure_app(cf: Cloudflare, apps: list[dict], name: str, domain: str, policy: str) -> None:
    found = next((a for a in apps if a.get("domain") == domain), None)
    if found is not None:
        if any(p.get("id") == policy for p in found.get("policies") or []):
            note(f"The Access application for {domain} is already there.")
            return
        raise Failed(
            f"Cloudflare already has an Access application for {domain} (“{found.get('name')}”) with other rules. "
            "Delete it under Zero Trust › Access controls › Applications, or keep it and use docs/cloudflare-tunnel.md"
        )
    cf.call(
        "POST",
        "/access/apps",
        {
            "type": "self_hosted",
            "name": name,
            "domain": domain,
            "session_duration": SESSION,
            "app_launcher_visible": False,
            "policies": [{"id": policy, "precedence": 1}],
        },
    )
    note(f"Made the Access application for {domain}.")


def find(cf: Cloudflare, domain: str) -> tuple[str, str]:
    """The team domain and the audience tag of the domain's gate."""
    team = (cf.call("GET", "/access/organizations").get("result") or {}).get("auth_domain")
    app = next((a for a in cf.all("/access/apps") if a.get("domain") == domain), None)
    if app is None:
        raise Failed(f"Cloudflare has no Access application for {domain}. Run go-online.sh's initial setup first.")
    if not team or not app.get("aud"):
        raise Failed("Cloudflare didn't say which team or audience tag the gate has.")
    return team, app["aud"]


def main(argv: list[str]) -> int:
    token = os.environ.get("CF_API_TOKEN", "")
    if len(argv) != 3 or not token:
        note(__doc__ or "")
        return 1
    if argv[0] == "--find":
        try:
            print("\n".join(find(Cloudflare(urllib.parse.quote(argv[1], safe=""), token), argv[2])))
        except Refused as e:
            note(f"Cloudflare refused the token ({e}).")
            return 2
        except Failed as e:
            note(str(e))
            return 1
        return 0
    account, domain, owner = argv[0], argv[1], argv[2].strip().lower()
    cf = Cloudflare(urllib.parse.quote(account, safe=""), token)
    try:
        if not ensure_zero_trust(cf):
            return 3
        ensure_pin(cf)
        list_id = ensure_list(cf, owner)
        allow = ensure_policy(cf, LIST_NAME, "allow", {"email_list": {"id": list_id}})
        everyone = ensure_policy(cf, "Dragon Tablet join page", "bypass", {"everyone": {}})
        apps = cf.all("/access/apps")
        ensure_app(cf, apps, "Dragon Tablet", domain, allow)
        ensure_app(cf, apps, "Dragon Tablet join page", f"{domain}/api/join", everyone)
    except Refused as e:
        note(f"Cloudflare refused the token ({e}).")
        return 2
    except Failed as e:
        note(str(e))
        return 1
    print(list_id)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
