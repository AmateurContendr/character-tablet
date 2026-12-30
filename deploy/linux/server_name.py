#!/usr/bin/env python3
"""This server's short name on dragontablet.com. go-online.sh and update.sh run this.

    python3 server_name.py clean "Grik & Friends"    prints grik-friends, or fails when it can't be a name
    python3 server_name.py free grik tablet.x.com    is the name free for that address?
    python3 server_name.py register tablet.x.com     ask dragontablet.com to look at this server and note its name

The list only repeats what this server says at /api/join/hello, so there's no password to keep (site/worker/index.js).
Exit codes: 0 yes/done, 1 no (the reason is printed), 2 couldn't find out.
"""

from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

LIST = os.environ.get("DRAGON_TABLET_LIST", "https://dragontablet.com") + "/api/names"
WAIT = float(os.environ.get("DRAGON_TABLET_WAIT", "10"))
WHY = {
    "taken": "Another server already has that name.",
    "blocked": "That name can't be used.",
    "too-many": "Too many tries for now. Try again in an hour.",
    "bad-address": "dragontablet.com can't use this server's address.",
    "not-joinable": "This server says it isn't joinable. Has it been updated?",
}


def clean(typed: str) -> str:
    """The same rule as cleanName in site/worker/rules.js."""
    name = re.sub(r"[^a-z0-9]+", "-", re.sub(r"['’]", "", typed.lower())).strip("-")
    return name if re.fullmatch(r"[a-z0-9-]{3,30}", name) else ""


def call(path: str = "", body: dict | None = None) -> tuple[int, dict]:
    req = urllib.request.Request(
        LIST + path,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"User-Agent": "dragon-tablet-setup", "Content-Type": "application/json"},
    )
    try:
        r = urllib.request.urlopen(req, timeout=30)
    except urllib.error.HTTPError as e:
        r = e
    except (OSError, ValueError):
        return 0, {}
    with r:
        try:
            said = json.loads(r.read(10_000))
        except (OSError, ValueError):
            said = {}
        return r.status, said if isinstance(said, dict) else {}


def free(name: str, address: str) -> int:
    _, said = call(f"/{name}")
    if said.get("address"):
        if said["address"] == address:
            return 0
        print(WHY["taken"])
        return 1
    if said.get("error") == "blocked":
        print(WHY["blocked"])
        return 1
    return 0 if said.get("error") == "unknown" else 2


def register(address: str, tries: int = 6) -> int:
    for left in range(tries - 1, -1, -1):
        status, said = call(body={"address": address})
        error = said.get("error")
        if status == 200:
            return 0
        if error in WHY:
            print(WHY[error])
            return 1
        if left:  # a new address, or an app that is still starting, can need a moment
            time.sleep(WAIT)
    return 2


def main(argv: list[str]) -> int:
    match argv:
        case ["clean", typed]:
            name = clean(typed)
            print(name)
            return 0 if name else 1
        case ["free", name, address]:
            return free(name, address)
        case ["register", address]:
            return register(address)
        case ["register", address, tries]:
            return register(address, int(tries))
    print(__doc__)
    return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
