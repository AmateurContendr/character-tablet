#!/usr/bin/env bash
# Puts Dragon Tablet on the internet through a Cloudflare Tunnel. Run as root on the server, after install.sh:
#   /opt/dragon-tablet/deploy/linux/tunnel.sh tablet.yourdomain.com
# Before running it, create the tunnel in the Cloudflare dashboard and copy its token (docs/cloudflare-tunnel.md).
# Safe to run again (for example with a new token: delete /etc/dragon-tablet/tunnel.env first).
#
# What it does:
#   - installs cloudflared from Cloudflare's own package repository (pkg.cloudflare.com)
#   - runs it as the dragon-tablet-tunnel service. It connects OUT to Cloudflare, so no router port is opened and
#     your home IP address isn't published. Cloudflare sends visitors of https://<domain> through it to the app.
#   - the app then listens on this machine only, PUBLIC_URL=https://<domain>, and only invited people can make
#     accounts (ALLOW_SIGNUPS=false), because anyone on the internet can now open the sign-in page.
set -euo pipefail

DOMAIN="${1:-}"
CONF_DIR=/etc/dragon-tablet
APP_DIR=/opt/dragon-tablet
DATA_DIR=/var/lib/dragon-tablet/data

say() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }
die() { echo "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Run this as root (or with sudo)."
[ -f "$CONF_DIR/env" ] || die "Run install.sh first ($CONF_DIR/env is missing)."
[[ "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] ||
  die "Usage: $0 tablet.yourdomain.com   (lower-case domain name, no https://, no slash)"

set_env() {
  if grep -q "^$1=" "$CONF_DIR/env"; then sed -i "s|^$1=.*|$1=$2|" "$CONF_DIR/env"; else echo "$1=$2" >> "$CONF_DIR/env"; fi
}

say "Installing cloudflared from Cloudflare's package repository"
export DEBIAN_FRONTEND=noninteractive
apt-get install -y -q curl ca-certificates gnupg >/dev/null
install -d -m 755 /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" \
  > /etc/apt/sources.list.d/cloudflared.list
apt-get update -q
apt-get install -y -q cloudflared
cloudflared --version

say "Tunnel token"
token_file="$CONF_DIR/tunnel.env"
if [ ! -s "$token_file" ]; then
  echo "Paste the tunnel token from Cloudflare (Networking > Tunnels > your tunnel; it's the long text after"
  echo "'service install' in the install command). It won't be shown."
  read -r -s -p "Token: " token; echo
  token="${token##* }"   # accept the whole 'sudo cloudflared service install <token>' line too
  [ ${#token} -gt 50 ] || die "That doesn't look like a tunnel token."
  ( umask 077; printf 'TUNNEL_TOKEN=%s\n' "$token" > "$token_file" )
  unset token
fi
chown root:root "$token_file"
chmod 600 "$token_file"
echo "Kept in $token_file (root only)."

say "Starting the tunnel"
# A tunnel installed the dashboard's way ("cloudflared service install") would run a second copy.
if systemctl list-unit-files cloudflared.service >/dev/null 2>&1 && systemctl is-enabled -q cloudflared 2>/dev/null; then
  echo "Turning off the separate 'cloudflared' service; dragon-tablet-tunnel replaces it."
  systemctl disable --now cloudflared || true
fi
install -m 644 "$APP_DIR/deploy/linux/dragon-tablet-tunnel.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable dragon-tablet-tunnel
systemctl restart dragon-tablet-tunnel

say "Pointing the app at https://$DOMAIN"
set_env PUBLIC_URL "https://$DOMAIN"
set_env HOST 127.0.0.1             # only the tunnel (and Nginx, if https.sh was run) talks to the app
set_env FORWARDED_ALLOW_IPS 127.0.0.1
set_env ALLOW_SIGNUPS false
systemctl restart dragon-tablet

accounts=$(sqlite3 "file:$DATA_DIR/campaign.db?mode=ro" "SELECT count(*) FROM users WHERE username IS NOT NULL" 2>/dev/null || echo "?")
if [ "$accounts" = "0" ]; then
  echo
  echo "No accounts exist yet, and new accounts are now invite-only. Make yours first: set ALLOW_SIGNUPS=true in"
  echo "$CONF_DIR/env, systemctl restart dragon-tablet, sign in, then set it back to false and restart."
fi

say "Checking"
# shellcheck disable=SC1091
port=$(. "$CONF_DIR/env"; echo "${PORT:-8000}")
for _ in $(seq 1 30); do
  if curl -fs -o /dev/null --noproxy "*" "http://127.0.0.1:$port/api/health"; then
    break
  fi
  sleep 1
done
sleep 3
if systemctl is-active -q dragon-tablet-tunnel; then
  say "Tunnel running. Set up Cloudflare Access first (docs/cloudflare-tunnel.md step 3), then add the route $DOMAIN -> http://localhost:$port"
  echo "(Networking > Tunnels > your tunnel > Routes > Add route > Published application), then open"
  echo "https://$DOMAIN from anywhere. Status: systemctl status dragon-tablet-tunnel"
  echo "Google sign-in redirect URI: https://$DOMAIN/api/auth/google/callback"
else
  echo "The tunnel didn't start. Its log:"
  journalctl -u dragon-tablet-tunnel -n 30 --no-pager
  exit 1
fi
