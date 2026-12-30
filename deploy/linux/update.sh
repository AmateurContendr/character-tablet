#!/usr/bin/env bash
# Updates Dragon Tablet. Run as root on the server:
#   /opt/dragon-tablet/deploy/linux/update.sh
# Installed from a release (dragontablet.com's installer): moves to the newest release, or RELEASE=v... for one.
# Installed from a branch: pulls the newest code on that branch.
# It takes a backup first, then pulls, rebuilds and restarts. Settings and data are kept.
set -euo pipefail
APP_DIR=/opt/dragon-tablet
[ "$(id -u)" -eq 0 ] || { echo "Run this as root (or with sudo)."; exit 1; }
git_app() { runuser -u dragon -- env HOME=/var/lib/dragon-tablet git -C "$APP_DIR" "$@"; }
branch=$(git_app rev-parse --abbrev-ref HEAD)
before=$(git_app rev-parse --short HEAD)

echo "Backing up first..."
systemctl start dragon-tablet-backup

if [ "$branch" = HEAD ]; then
  # Release tags are named vYYYY.MM.DD (or vYYYY.MM.DD.N); the newest sorts last.
  release="${RELEASE:-$(git_app ls-remote --tags --refs origin 'v*' | sed 's#.*refs/tags/##' | sort -V | tail -1)}"
  [ -n "$release" ] || { echo "Couldn't find a release to update to."; exit 1; }
  echo "Release: $release"
  git_app fetch -q --depth 1 origin "refs/tags/$release:refs/tags/$release"
  git_app checkout -q --detach "refs/tags/$release"
else
  git_app fetch -q --depth 1 origin "$branch"
  git_app reset -q --hard FETCH_HEAD
fi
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
. "$APP_DIR/deploy/linux/lib.sh"
if [ -n "$(get_env CF_ACCESS_LIST_ID)" ] && [ -z "$(get_env CF_ACCESS_AUD)" ]; then
  echo "People sign in twice here: at Cloudflare's gate and in the app. To make it one sign-in, run:"
  echo "  $APP_DIR/deploy/linux/one-sign-in.sh"
fi
if [[ "$(get_env PUBLIC_URL)" == https://* ]] && [ -z "$(get_env FRONT_PAGE_SIGN_IN)" ]; then
  echo "New: you can make this server joinable through dragontablet.com. Run this and choose 4:"
  echo "  $APP_DIR/deploy/linux/go-online.sh"
elif [ "$(get_env FRONT_PAGE_SIGN_IN)" = true ] && [ -z "$(get_env FRONT_PAGE_NAME)" ]; then
  echo "New: pick a short name for players to type on dragontablet.com. Run this and choose 4:"
  echo "  $APP_DIR/deploy/linux/go-online.sh"
fi
echo "Updated and restarted. Log: journalctl -u dragon-tablet -f"
