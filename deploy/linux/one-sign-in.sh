#!/usr/bin/env bash
# One sign-in: the code Cloudflare emails at the gate also signs people in to the app. Run as root on the server:
#   /opt/dragon-tablet/deploy/linux/one-sign-in.sh        turn it on
#   /opt/dragon-tablet/deploy/linux/one-sign-in.sh off    back to the app's own sign-in after the gate
# It asks Cloudflare which team and gate this server has, using the token go-online.sh saved, and writes both to
# /etc/dragon-tablet/env. Nothing changes in Cloudflare. How it works: backend/app/auth/access.py
set -euo pipefail
HERE=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
# shellcheck source=deploy/linux/lib.sh
. "$HERE/lib.sh"
[ "$(id -u)" -eq 0 ] || die "Run this as root (or with sudo)."
[ -f "$CONF_DIR/env" ] || die "Dragon Tablet isn't installed here (no $CONF_DIR/env). Run install.sh first."

if [ "${1:-}" = off ]; then
  set_env CF_ACCESS_TEAM_DOMAIN ""
  set_env CF_ACCESS_AUD ""
  systemctl restart dragon-tablet
  echo "Off. After Cloudflare's gate, people sign in to the app with an emailed link again."
  exit 0
fi

say "One sign-in"
domain=$(get_env PUBLIC_URL); domain="${domain#https://}"; domain="${domain%/}"
token=$(get_env CF_API_TOKEN)
account=$(get_env CF_ACCOUNT_ID)
is_domain "$domain" && [ -n "$token" ] && [ -n "$account" ] || die "This server has no Cloudflare gate yet. Run go-online.sh first."
found=$(CF_API_TOKEN="$token" python3 -I "$HERE/cloudflare_gate.py" --find "$account" "$domain") \
  || die "Nothing was changed."
team=$(sed -n 1p <<< "$found")
aud=$(sed -n 2p <<< "$found")
# Check the keys can be fetched before relying on them.
curl -fsS --max-time 15 -o /dev/null "https://$team/cdn-cgi/access/certs" || die "Couldn't reach https://$team, so nothing was changed."
set_env CF_ACCESS_TEAM_DOMAIN "$team"
set_env CF_ACCESS_AUD "$aud"
systemctl restart dragon-tablet
echo "On. The code Cloudflare emails is now the only sign-in at https://$domain"
echo "Your account opens when the email you give Cloudflare is the one your account uses."
echo "To undo this: $HERE/one-sign-in.sh off"
