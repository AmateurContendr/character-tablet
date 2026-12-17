#!/usr/bin/env bash
# Shows the sign-in links the app wrote to its log in the last 20 minutes (only used when no email is set up).
# Run on the server:  /opt/dungeon-tablet/deploy/linux/sign-in-links.sh
# Links work once and expire after 15 minutes.
set -euo pipefail
journalctl -u dungeon-tablet --since "-${1:-20}min" --no-pager -o cat \
  | grep -E "(sign-in|create-account) link for|/#/auth/verify\?token=" \
  || echo "No sign-in links in the last ${1:-20} minutes."
