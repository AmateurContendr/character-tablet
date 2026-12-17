#!/usr/bin/env bash
# Builds the Python venv and the web pages in /opt/dungeon-tablet, as the 'dungeon' user.
# install.sh and update.sh call this; you don't need to run it yourself.
set -euo pipefail
APP_DIR=/opt/dungeon-tablet
as_app() { runuser -u dungeon -- env HOME=/var/lib/dungeon-tablet PATH="/opt/node/bin:/usr/local/bin:/usr/bin:/bin" \
  UV_CACHE_DIR=/var/lib/dungeon-tablet/.cache/uv npm_config_cache=/var/lib/dungeon-tablet/.cache/npm "$@"; }

printf '\n\033[1;35m==> %s\033[0m\n' "Building the back end (Python venv)"
cd "$APP_DIR/backend"
as_app uv sync --frozen --no-dev --compile-bytecode --python 3.12

printf '\n\033[1;35m==> %s\033[0m\n' "Building the web pages"
cd "$APP_DIR/frontend"
as_app npm ci --no-audit --no-fund
as_app npm run build
# The build tools aren't needed once the pages are built: free the disk space.
rm -rf "$APP_DIR/frontend/node_modules" /var/lib/dungeon-tablet/.cache/npm
