#!/usr/bin/env bash
# Updates Dungeon Tablet to the newest code on its branch. Run as root on the server:
#   /opt/dungeon-tablet/deploy/linux/update.sh
# It takes a backup first, then pulls, rebuilds and restarts. Settings and data are kept.
set -euo pipefail
APP_DIR=/opt/dungeon-tablet
[ "$(id -u)" -eq 0 ] || { echo "Run this as root (or with sudo)."; exit 1; }
git_app() { runuser -u dungeon -- env HOME=/var/lib/dungeon-tablet git -C "$APP_DIR" "$@"; }
branch=$(git_app rev-parse --abbrev-ref HEAD)
before=$(git_app rev-parse --short HEAD)

echo "Backing up first..."
systemctl start dungeon-tablet-backup

git_app fetch -q --depth 1 origin "$branch"
git_app reset -q --hard FETCH_HEAD
after=$(git_app rev-parse --short HEAD)
echo "Code: $before -> $after"

"$APP_DIR/deploy/linux/build.sh"
# Pick up any change to the service files themselves.
install -m 644 "$APP_DIR"/deploy/linux/dungeon-tablet{,-backup}.service "$APP_DIR"/deploy/linux/dungeon-tablet-backup.timer /etc/systemd/system/
systemctl daemon-reload
systemctl restart dungeon-tablet
echo "Updated and restarted. Log: journalctl -u dungeon-tablet -f"
