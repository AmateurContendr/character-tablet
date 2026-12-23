# shellcheck shell=bash
# Helpers shared by tunnel.sh and go-online.sh. Not run by itself.
CONF_DIR=/etc/dragon-tablet
APP_DIR=/opt/dragon-tablet
DATA_DIR=/var/lib/dragon-tablet/data

say() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }
die() { echo "$*" >&2; exit 1; }

is_domain() { [[ "$1" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]]; }

# Read or change one line of the settings file. It isn't run as a shell script: values may hold spaces or < >.
get_env() { sed -n "s/^$1=//p" "$CONF_DIR/env" | tail -n 1; }
set_env() {
  local tmp
  tmp=$(mktemp)
  KEY="$1" VALUE="$2" awk '
    BEGIN { k = ENVIRON["KEY"]; v = ENVIRON["VALUE"] }
    index($0, k "=") == 1 { if (!done) print k "=" v; done = 1; next }
    { print }
    END { if (!done) print k "=" v }' "$CONF_DIR/env" > "$tmp"
  cat "$tmp" > "$CONF_DIR/env"   # keeps the file's owner and permissions
  rm -f "$tmp"
}

install_cloudflared() {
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
}
