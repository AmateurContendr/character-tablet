#!/usr/bin/env bash
# Installs (or reinstalls) Dragon Tablet as a service on Ubuntu 24.04 / Debian 12, e.g. a Proxmox LXC container.
# Run as root on the server:
#   apt-get update && apt-get install -y curl     # a fresh Ubuntu container has no curl
#   curl -fsSLO https://raw.githubusercontent.com/AmateurContendr/character-tablet/campaign-app/deploy/linux/install.sh
#   bash install.sh
# Safe to run again: it keeps your settings (/etc/dragon-tablet/env) and data (/var/lib/dragon-tablet).
#
# What goes where:
#   /opt/dragon-tablet          the code (a git checkout) plus its Python venv and built web pages
#   /etc/dragon-tablet/env      settings and the SMTP password (root and the app only)
#   /var/lib/dragon-tablet      campaigns, uploads, content packs and nightly backups
#   /opt/node                    Node.js, used only to build the web pages
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/AmateurContendr/character-tablet.git}"
BRANCH="${BRANCH:-campaign-app}"
APP_DIR=/opt/dragon-tablet
CONF_DIR=/etc/dragon-tablet
DATA_ROOT=/var/lib/dragon-tablet
NODE_MAJOR=22
APP_USER=dragon

say() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }

[ "$(id -u)" -eq 0 ] || { echo "Run this as root (or with sudo)."; exit 1; }

# The app was called Dungeon Tablet until 2026-12-23. Moves a server installed under that name to the new names,
# keeping its settings and data. Does nothing on a new server, or when it was already moved.
move_from_old_name() {
  local old=dungeon-tablet new=dragon-tablet d f
  [ -e "/opt/$old" ] || [ -e "/etc/$old" ] || [ -e "/var/lib/$old" ] || return 0
  for d in /opt /etc /var/lib; do
    if [ -e "$d/$old" ] && [ -e "$d/$new" ]; then
      echo "Both $d/$old and $d/$new exist. Move one of them away, then run this again."; exit 1
    fi
  done
  say "Moving Dungeon Tablet to its new name, Dragon Tablet"
  if [ -f "/etc/systemd/system/$old-backup.service" ]; then
    echo "Backing up first..."
    systemctl start "$old-backup"
  fi
  for f in "$old-backup.timer" "$old-backup.service" "$old.service"; do
    if [ -f "/etc/systemd/system/$f" ]; then
      systemctl disable --now "$f"
      rm -f "/etc/systemd/system/$f"
    fi
  done
  systemctl daemon-reload
  if id -u dungeon >/dev/null 2>&1 && ! id -u "$APP_USER" >/dev/null 2>&1; then
    usermod --login "$APP_USER" --home "$DATA_ROOT" dungeon
    groupmod --new-name "$APP_USER" dungeon
  fi
  for d in /opt /etc /var/lib; do
    if [ -e "$d/$old" ]; then mv "$d/$old" "$d/$new"; fi
  done
  rm -rf "$APP_DIR/backend/.venv"   # it holds the old path; build.sh makes a new one
  # Paths written in the settings, the certificate renewal (https.sh) and the Nginx site.
  if [ -f "$CONF_DIR/env" ]; then
    sed -i -E -e "s#/(opt|etc|var/lib)/$old#/\\1/$new#g" -e "/^#/s/$old/$new/g" -e 's/Dungeon Tablet/Dragon Tablet/g' \
      "$CONF_DIR/env"
  fi
  for f in /etc/letsencrypt/renewal/*.conf; do
    if [ -f "$f" ]; then sed -i "s#/etc/$old/#/etc/$new/#g" "$f"; fi
  done
  if [ -f "/etc/nginx/sites-available/$old" ]; then
    mv "/etc/nginx/sites-available/$old" "/etc/nginx/sites-available/$new"
    rm -f "/etc/nginx/sites-enabled/$old"
    ln -sf "/etc/nginx/sites-available/$new" "/etc/nginx/sites-enabled/$new"
  fi
}
move_from_old_name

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
  runuser -u "$APP_USER" -- env HOME="$DATA_ROOT" git -C "$APP_DIR" remote set-url origin "$REPO_URL"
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
install -m 644 "$APP_DIR/deploy/linux/dragon-tablet.service" /etc/systemd/system/
install -m 644 "$APP_DIR/deploy/linux/dragon-tablet-backup.service" /etc/systemd/system/
install -m 644 "$APP_DIR/deploy/linux/dragon-tablet-backup.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now dragon-tablet-backup.timer
systemctl enable dragon-tablet
systemctl restart dragon-tablet

say "Checking that it started"
# shellcheck disable=SC1091
port=$(. "$CONF_DIR/env"; echo "${PORT:-8000}")
for _ in $(seq 1 30); do
  if curl -fs -o /dev/null "http://127.0.0.1:$port/api/health"; then
    url=$(. "$CONF_DIR/env"; echo "$PUBLIC_URL")
    say "Dragon Tablet is running. Open $url on a phone or computer on your home network."
    echo "Settings: nano $CONF_DIR/env, then: systemctl restart dragon-tablet"
    echo "Log:      journalctl -u dragon-tablet -f"
    exit 0
  fi
  sleep 1
done
echo "The service didn't answer within 30 seconds. Its log:"
journalctl -u dragon-tablet -n 50 --no-pager
exit 1
