#!/usr/bin/env bash
# Puts Dungeon Tablet on HTTPS at your own domain name, while the server stays on your home network only.
# Run as root on the server, after install.sh, once your domain's DNS has an A record pointing at this server's
# home-network IP address (see docs/https-own-domain.md):
#   /opt/dungeon-tablet/deploy/linux/https.sh tablet.yourdomain.com
# Safe to run again (for example to change the domain).
#
# What it does:
#   - installs Nginx and certbot from Ubuntu's own packages
#   - gets a Let's Encrypt certificate with a DNS challenge: certbot proves you own the domain by adding a temporary
#     TXT record through your DNS provider's API, so nothing has to reach this server from the internet.
#     certbot renews it by itself (certbot.timer) and reloads Nginx afterwards.
#   - Nginx answers on https:// (port 443) and passes requests to the app, which then listens on this machine only
#   - sets PUBLIC_URL=https://<domain> in /etc/dungeon-tablet/env
#
# DNS provider: Cloudflare (the API token is kept in /etc/dungeon-tablet/cloudflare.ini, readable by root only).
set -euo pipefail

DOMAIN="${1:-}"
DNS_PROVIDER="${DNS_PROVIDER:-cloudflare}"
CONF_DIR=/etc/dungeon-tablet
APP_DIR=/opt/dungeon-tablet

say() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }
die() { echo "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Run this as root (or with sudo)."
[ -f "$CONF_DIR/env" ] || die "Run install.sh first ($CONF_DIR/env is missing)."
[[ "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] ||
  die "Usage: $0 tablet.yourdomain.com   (lower-case domain name, no https://, no slash)"

# Set KEY=VALUE in the env file, replacing an existing line or adding one.
set_env() {
  if grep -q "^$1=" "$CONF_DIR/env"; then sed -i "s|^$1=.*|$1=$2|" "$CONF_DIR/env"; else echo "$1=$2" >> "$CONF_DIR/env"; fi
}

say "Checking that $DOMAIN points at this server"
my_ips=$(hostname -I)
dns_ip=$(getent ahostsv4 "$DOMAIN" | awk 'NR==1 {print $1}' || true)
if [ -z "$dns_ip" ]; then
  echo "Warning: $DOMAIN doesn't resolve here yet. Add its A record (this server: ${my_ips%% *})."
  echo "If the record exists, your router may block public names that point at home addresses (DNS rebinding"
  echo "protection): see docs/https-own-domain.md. Carrying on; the certificate doesn't need it."
elif [[ " $my_ips " != *" $dns_ip "* ]]; then
  echo "Warning: $DOMAIN points at $dns_ip, but this server is ${my_ips%% *}. Fix the A record."
else
  echo "OK: $DOMAIN -> $dns_ip"
fi

say "Installing Nginx and certbot"
export DEBIAN_FRONTEND=noninteractive
case "$DNS_PROVIDER" in
  cloudflare) plugin_pkg=python3-certbot-dns-cloudflare ;;
  *) die "DNS_PROVIDER=$DNS_PROVIDER isn't supported yet (supported: cloudflare)." ;;
esac
apt-get update -q
apt-get install -y -q nginx certbot "$plugin_pkg"

say "DNS provider credentials ($DNS_PROVIDER)"
creds="$CONF_DIR/$DNS_PROVIDER.ini"
if [ ! -s "$creds" ]; then
  echo "Paste a Cloudflare API token that can edit DNS for this domain's zone"
  echo "(Cloudflare > My Profile > API Tokens > Create Token > 'Edit zone DNS'). It won't be shown."
  read -r -s -p "Token: " token; echo
  [ -n "$token" ] || die "No token given."
  ( umask 077; printf 'dns_cloudflare_api_token = %s\n' "$token" > "$creds" )
  unset token
fi
chown root:root "$creds"
chmod 600 "$creds"
echo "Kept in $creds (root only)."

say "Getting the HTTPS certificate from Let's Encrypt"
echo "certbot may ask for an email (for expiry warnings) and for you to accept Let's Encrypt's terms."
certbot certonly --keep-until-expiring \
  --dns-cloudflare --dns-cloudflare-credentials "$creds" --dns-cloudflare-propagation-seconds 30 \
  -d "$DOMAIN" --deploy-hook "systemctl reload nginx"
systemctl enable --now certbot.timer 2>/dev/null || true

say "Setting up Nginx for https://$DOMAIN"
# shellcheck disable=SC1091
port=$(. "$CONF_DIR/env"; echo "${PORT:-8000}")
sed -e "s|__DOMAIN__|$DOMAIN|g" -e "s|__PORT__|$port|g" "$APP_DIR/deploy/linux/nginx-https.conf" \
  > /etc/nginx/sites-available/dungeon-tablet
ln -sf /etc/nginx/sites-available/dungeon-tablet /etc/nginx/sites-enabled/dungeon-tablet
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable nginx
systemctl reload-or-restart nginx

say "Pointing the app at https://$DOMAIN"
set_env PUBLIC_URL "https://$DOMAIN"
set_env HOST 127.0.0.1             # only Nginx (on this machine) talks to the app now
set_env FORWARDED_ALLOW_IPS 127.0.0.1
systemctl restart dungeon-tablet

for _ in $(seq 1 30); do
  if curl -fs -o /dev/null --noproxy "*" --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/api/health"; then
    say "Done. Open https://$DOMAIN on your home network."
    echo "Sign-in links now point there. For Google sign-in, use this redirect URI in Google Cloud:"
    echo "  https://$DOMAIN/api/auth/google/callback"
    echo "Old http:// addresses forward to https://$DOMAIN."
    exit 0
  fi
  sleep 1
done
echo "https://$DOMAIN didn't answer within 30 seconds. Logs:"
journalctl -u dungeon-tablet -n 30 --no-pager
journalctl -u nginx -n 20 --no-pager
exit 1
