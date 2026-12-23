#!/usr/bin/env bash
# Builds the Python venv and the web pages in /opt/dragon-tablet, as the 'dragon' user.
# install.sh and update.sh call this; you don't need to run it yourself.
set -euo pipefail
APP_DIR=/opt/dragon-tablet
if [ ! -d "$APP_DIR" ] && [ -d /opt/dungeon-tablet ]; then
  # Reached from the update.sh of a server installed before the rename.
  echo "Dungeon Tablet is now called Dragon Tablet. To finish this update and move the server to the new name, run:"
  echo "  bash /opt/dungeon-tablet/deploy/linux/install.sh"
  echo "Your settings and data are kept."
  exit 1
fi
as_app() { runuser -u dragon -- env HOME=/var/lib/dragon-tablet PATH="/opt/node/bin:/usr/local/bin:/usr/bin:/bin" \
  UV_CACHE_DIR=/var/lib/dragon-tablet/.cache/uv npm_config_cache=/var/lib/dragon-tablet/.cache/npm "$@"; }

printf '\n\033[1;35m==> %s\033[0m\n' "Building the back end (Python venv)"
cd "$APP_DIR/backend"
as_app uv sync --frozen --no-dev --compile-bytecode --python 3.12

printf '\n\033[1;35m==> %s\033[0m\n' "Building the web pages"
cd "$APP_DIR/frontend"
as_app npm ci --no-audit --no-fund
as_app npm run build
# The build tools aren't needed once the pages are built: free the disk space.
rm -rf "$APP_DIR/frontend/node_modules" /var/lib/dragon-tablet/.cache/npm
