#!/usr/bin/env python3
"""Give a Cloudflare tunnel a new secret, so its old token stops working. go-online.sh runs this.

    CF_LOGIN=<token from the tunnel login> TUNNEL_SECRET=<32 random bytes, base64> rotate_tunnel.py <account id> <name>
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # python -I leaves this folder out
from cloudflare_gate import Cloudflare, Failed, Refused, note  # noqa: E402


def main(argv: list[str]) -> int:
    cf = Cloudflare(argv[0], os.environ["CF_LOGIN"])
    try:
        tunnels = cf.call("GET", f"/cfd_tunnel?name={argv[1]}&is_deleted=false").get("result") or []
        if not tunnels:
            note(f"Cloudflare has no tunnel named {argv[1]}. Run the initial setup to make one.")
            return 1
        cf.call("PATCH", f"/cfd_tunnel/{tunnels[0]['id']}", {"tunnel_secret": os.environ["TUNNEL_SECRET"]})
    except (Refused, Failed) as e:
        note(f"Cloudflare didn't replace the token ({e}).")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
