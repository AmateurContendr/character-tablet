#!/usr/bin/env bash
# Updates Dragon Tablet to the newest code on its branch. Run as root on the server:
#   /opt/dragon-tablet/deploy/linux/update.sh
# It takes a backup first, then pulls, rebuilds and restarts. Settings and data are kept.
set -euo pipefail
APP_DIR=/opt/dragon-tablet
[ "$(id -u)" -eq 0 ] || { echo "Run this as root (or with sudo)."; exit 1; }
git_app() { runuser -u dragon -- env HOME=/var/lib/dragon-tablet git -C "$APP_DIR" "$@"; }
branch=$(git_app rev-parse --abbrev-ref HEAD)
before=$(git_app rev-parse --short HEAD)

echo "Backing up first..."
systemctl start dragon-tablet-backup

git_app fetch -q --depth 1 origin "$branch"
git_app reset -q --hard FETCH_HEAD
after=$(git_app rev-parse --short HEAD)
echo "Code: $before -> $after"

"$APP_DIR/deploy/linux/build.sh"
# Pick up any change to the service files themselves.
install -m 644 "$APP_DIR"/deploy/linux/dragon-tablet{,-backup}.service "$APP_DIR"/deploy/linux/dragon-tablet-backup.timer /etc/systemd/system/
systemctl daemon-reload
systemctl restart dragon-tablet
if ! "$APP_DIR/deploy/linux/accounts.sh" list | grep -F "[Admin]" >/dev/null; then
  echo "No account is an Admin yet, so nobody can let accounts create campaigns. To make yourself one:"
  echo "  $APP_DIR/deploy/linux/accounts.sh admin you@example.com"
fi
echo "Updated and restarted. Log: journalctl -u dragon-tablet -f"
