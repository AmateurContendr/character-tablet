#!/usr/bin/env bash
# Manages the accounts on this server: who is an Admin, and deleting accounts. Run as root on the server:
#   /opt/dragon-tablet/deploy/linux/accounts.sh                             list them, then pick one to change
#   /opt/dragon-tablet/deploy/linux/accounts.sh admin you@example.com       make that account an Admin
#   /opt/dragon-tablet/deploy/linux/accounts.sh remove-admin you@example.com
# Admins choose which accounts can create campaigns, in the app under Account settings > Admin.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/lib.sh"
[ "$(id -u)" -eq 0 ] || die "Run this as root (or with sudo)."
[ -f "$CONF_DIR/env" ] || die "Dragon Tablet isn't installed here (no $CONF_DIR/env). Run install.sh first."
cd "$APP_DIR/backend"
exec runuser -u dragon -- env DRAGON_TABLET_SKIP_DOTENV=1 PUBLIC_URL="$(get_env PUBLIC_URL)" \
  CAMPAIGN_DATA_DIR="$(get_env CAMPAIGN_DATA_DIR)" .venv/bin/python -m app.accounts "$@"
