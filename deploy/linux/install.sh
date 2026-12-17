#!/usr/bin/env bash
# Installs (or reinstalls) Dungeon Tablet as a service on Ubuntu 24.04 / Debian 12, e.g. a Proxmox LXC container.
# Run as root on the server:
#   curl -fsSLO https://raw.githubusercontent.com/AmateurContendr/character-tablet/campaign-app/deploy/linux/install.sh
#   bash install.sh
# Safe to run again: it keeps your settings (/etc/dungeon-tablet/env) and data (/var/lib/dungeon-tablet).
#
# What goes where:
#   /opt/dungeon-tablet          the code (a git checkout) plus its Python venv and built web pages
#   /etc/dungeon-tablet/env      settings and the SMTP password (root and the app only)
#   /var/lib/dungeon-tablet      campaigns, uploads, content packs and nightly backups
#   /opt/node                    Node.js, used only to build the web pages
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/AmateurContendr/character-tablet.git}"
BRANCH="${BRANCH:-campaign-app}"
APP_DIR=/opt/dungeon-tablet
CONF_DIR=/etc/dungeon-tablet
DATA_ROOT=/var/lib/dungeon-tablet
NODE_MAJOR=22
APP_USER=dungeon

say() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }

[ "$(id -u)" -eq 0 ] || { echo "Run this as root (or with sudo)."; exit 1; }

say "Installing system packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q git curl ca-certificates xz-utils python3 sqlite3

say "Creating the '$APP_USER' service account"
id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --home-dir "$DATA_ROOT" --shell /usr/sbin/nologin "$APP_USER"
install -d -o "$APP_USER" -g "$APP_USER" -m 750 "$DATA_ROOT" "$DATA_ROOT/data" "$DATA_ROOT/backups"

say "Installing uv (Python package manager)"
if ! command -v uv >/dev/null 2>&1; then
  curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin UV_NO_MODIFY_PATH=1 sh
fi
uv --version

say "Installing Node.js $NODE_MAJOR (only used to build the web pages)"
need_node=1
if [ -x /opt/node/bin/node ] && /opt/node/bin/node -e "process.exit(+process.versions.node.split('.')[0] >= $NODE_MAJOR ? 0 : 1)"; then
  need_node=0
fi
if [ "$need_node" -eq 1 ]; then
  case "$(uname -m)" in
    x86_64) arch=x64 ;;
    aarch64) arch=arm64 ;;
    *) echo "Unsupported CPU: $(uname -m)"; exit 1 ;;
  esac
  tarball=$(curl -fsSL "https://nodejs.org/dist/latest-v$NODE_MAJOR.x/SHASUMS256.txt" | grep -o "node-v[0-9.]*-linux-$arch.tar.xz" | head -1)
  tmp=$(mktemp -d)
  curl -fsSL -o "$tmp/$tarball" "https://nodejs.org/dist/latest-v$NODE_MAJOR.x/$tarball"
  curl -fsSL "https://nodejs.org/dist/latest-v$NODE_MAJOR.x/SHASUMS256.txt" | grep " $tarball\$" > "$tmp/sum"
  (cd "$tmp" && sha256sum -c sum)
  rm -rf /opt/node && mkdir -p /opt/node
  tar -xJf "$tmp/$tarball" -C /opt/node --strip-components=1
  rm -rf "$tmp"
fi
/opt/node/bin/node --version

say "Getting the code ($BRANCH)"
if [ -d "$APP_DIR/.git" ]; then
  runuser -u "$APP_USER" -- env HOME="$DATA_ROOT" git -C "$APP_DIR" fetch --depth 1 origin "$BRANCH"
  runuser -u "$APP_USER" -- env HOME="$DATA_ROOT" git -C "$APP_DIR" checkout -q -B "$BRANCH" FETCH_HEAD
else
  install -d -o "$APP_USER" -g "$APP_USER" "$APP_DIR"
  runuser -u "$APP_USER" -- env HOME="$DATA_ROOT" git clone -q --depth 1 --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi

say "Settings"
install -d -m 750 -o root -g "$APP_USER" "$CONF_DIR"
if [ ! -f "$CONF_DIR/env" ]; then
  ip=$(hostname -I | awk '{print $1}')
  sed "s|SERVER_IP|${ip:-127.0.0.1}|" "$APP_DIR/deploy/linux/env.example" > "$CONF_DIR/env"
  echo "Wrote $CONF_DIR/env with PUBLIC_URL=http://${ip}:8000"
else
  echo "Keeping your existing $CONF_DIR/env"
fi
chown root:"$APP_USER" "$CONF_DIR/env"
chmod 640 "$CONF_DIR/env"

"$APP_DIR/deploy/linux/build.sh"

say "Installing the service and nightly backup"
install -m 644 "$APP_DIR/deploy/linux/dungeon-tablet.service" /etc/systemd/system/
install -m 644 "$APP_DIR/deploy/linux/dungeon-tablet-backup.service" /etc/systemd/system/
install -m 644 "$APP_DIR/deploy/linux/dungeon-tablet-backup.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now dungeon-tablet-backup.timer
systemctl enable dungeon-tablet
systemctl restart dungeon-tablet

say "Checking that it started"
# shellcheck disable=SC1091
port=$(. "$CONF_DIR/env"; echo "${PORT:-8000}")
for _ in $(seq 1 30); do
  if curl -fs -o /dev/null "http://127.0.0.1:$port/api/health"; then
    url=$(. "$CONF_DIR/env"; echo "$PUBLIC_URL")
    say "Dungeon Tablet is running. Open $url on a phone or computer on your home network."
    echo "Settings: nano $CONF_DIR/env, then: systemctl restart dungeon-tablet"
    echo "Log:      journalctl -u dungeon-tablet -f"
    exit 0
  fi
  sleep 1
done
echo "The service didn't answer within 30 seconds. Its log:"
journalctl -u dungeon-tablet -n 50 --no-pager
exit 1
