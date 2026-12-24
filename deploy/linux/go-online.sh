#!/usr/bin/env bash
# Setup wizard: puts Dragon Tablet on the internet at your own domain, start to finish. Run as root on the server, after install.sh:
#   /opt/dragon-tablet/deploy/linux/go-online.sh tablet.yourdomain.com
# install.sh runs it for you when you give it a domain. Safe to run again: it picks up whatever is already done.
#
# You need a domain on Cloudflare (the free plan is enough). It asks you to:
#   1. type your email
#   2. open a Cloudflare link and pick your domain (this lets the script make the tunnel and its DNS record)
#   3. open a second link, press Create Token and paste the token (for the gate that lets in only invited people)
#   4. add a Gmail address for sign-in emails, if you like
# and does what docs/cloudflare-tunnel.md describes by hand: tunnel, gate, join page, DNS and app settings.
#
# Everything is made in YOUR Cloudflare account and stays between this server and Cloudflare. The Dragon Tablet project
# never receives your tokens, your traffic or your players' data (owner's decision, 2026-12-23).
#
# What stays on the server: the tunnel's own token (/etc/dragon-tablet/tunnel.env, root only) and the token from
# step 3 (/etc/dragon-tablet/env), which can change Zero Trust settings but not your DNS. The permission from step 2
# is deleted when the wizard finishes. If it stops halfway, that permission waits in /etc/dragon-tablet/setup (root only)
# so you don't have to open the first link again, and is deleted after a day at the latest the next time this runs.
set -euo pipefail

# shellcheck source=deploy/linux/lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"
HERE="$APP_DIR/deploy/linux"
# Cloudflare's pre-filled token page: access = Access apps and policies, access_acct = organization and sign-in
# methods, teams = Zero Trust lists. (developers.cloudflare.com/fundamentals/api/how-to/account-owned-token-template)
TOKEN_URL='https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22access%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22access_acct%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22teams%22%2C%22type%22%3A%22edit%22%7D%5D&accountId=*&zoneId=all&name=Dragon%20Tablet'

[ "$(id -u)" -eq 0 ] || die "Run this as root (or with sudo)."
[ -f "$CONF_DIR/env" ] || die "Run install.sh first ($CONF_DIR/env is missing)."
[ -t 0 ] || die "This asks a few questions, so run it in a terminal."
DOMAIN="${1:-}"
[ -n "$DOMAIN" ] || read -r -p "Your server's address (for example tablet.yourdomain.com): " DOMAIN
DOMAIN=$(printf '%s' "$DOMAIN" | tr '[:upper:]' '[:lower:]'); DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN%/}"
is_domain "$DOMAIN" || die "That doesn't look like a domain name. Usage: $0 tablet.yourdomain.com"

# --- Never stop without saying why ---------------------------------------------------------------------------------
# In a server console Ctrl+C is easy to press by mistake when copying a link, and it used to end the wizard without a
# word. The first press now only explains; a second one at the same question stops the wizard.
work="$CONF_DIR/setup"
presses=0
login_pid=""
explained=""
stop() { explained=1; echo; echo "$*" >&2; exit 1; }
die() { stop "$@"; }
on_ctrl_c() {
  presses=$((presses + 1))
  if [ "$presses" -ge 2 ]; then
    stop "Stopped. What's done so far is kept: run $HERE/go-online.sh $DOMAIN to carry on."
  fi
  echo
  echo "(Ctrl+C stops the wizard; it doesn't copy. Copy with Ctrl+Shift+C or a right-click, and paste with Ctrl+Shift+V."
  echo " Still waiting for you. To stop, press Ctrl+C again.)"
}
on_exit() {
  local code=$?
  [ -z "$login_pid" ] || kill "$login_pid" 2>/dev/null || true
  if [ "$code" -ne 0 ] && [ -z "$explained" ]; then
    echo
    echo "The wizard stopped at line ${failed_line:-?} (error $code). The message above may say why." >&2
    echo "What's done so far is kept: run $HERE/go-online.sh $DOMAIN to try again." >&2
  fi
}
trap on_ctrl_c INT
trap 'failed_line=$LINENO' ERR
trap on_exit EXIT

# ask VARIABLE "question"          reads one line
# ask_secret VARIABLE "question"   the same, without showing it
ask() { presses=0; read -r -p "$2" "$1" || stop "Couldn't read your answer (the terminal's input closed). Run this again."; }
ask_secret() {
  presses=0
  read -r -s -p "$2" "$1" || stop "Couldn't read your answer (the terminal's input closed). Run this again."
  echo
  # Spaces, line breaks and the odd invisible character a console adds when pasting are never part of a token.
  printf -v "$1" '%s' "$(printf '%s' "${!1}" | tr -cd '[:graph:]')"
}

token_file="$CONF_DIR/tunnel.env"
if [ -s "$token_file" ] && ! grep -q '^# go-online' "$token_file"; then
  die "This server already has a tunnel that was set up by hand, so nothing was changed.
To replace it with a new one, delete $token_file and run this again."
fi

say "Dragon Tablet setup wizard: https://$DOMAIN"
echo "Four short steps. You'll use your own Cloudflare account; the tokens go only to Cloudflare and this server,"
echo "never to the Dragon Tablet project. To stop, press Ctrl+C twice. Run this again to carry on."

say "Step 1 of 4: who runs this server?"
echo "Use the email you'll sign in with. It's let through the gate, and gets the first sign-in link."
while :; do
  ask OWNER "Your email: "
  OWNER=$(printf '%s' "$OWNER" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')
  [[ "$OWNER" =~ ^[^@]+@[^@]+\.[^@]+$ ]] && break
  echo "That doesn't look like an email address."
done

install_cloudflared

# --- 1. The tunnel -------------------------------------------------------------------------------------------------
find "$work" -maxdepth 0 -mmin +1440 -exec rm -rf {} + 2>/dev/null || true   # a login left from another day
install -d -m 700 "$work"
rm -rf /root/.dragon-tablet-setup.*   # where earlier versions kept it
cfd() { HOME="$work" cloudflared "$@"; }

say "Step 2 of 4: let this server use your domain"
cert="$work/.cloudflared/cert.pem"
if [ -s "$cert" ] && cfd tunnel list --output json >/dev/null 2>&1; then
  echo "Already done: using the Cloudflare login from last time."
else
  rm -rf "$work/.cloudflared"
  echo "Open the link below on any computer or phone, sign in to Cloudflare, pick your domain and press Authorize."
  echo "To copy it from here, select it and press Ctrl+Shift+C."
  # In the background, so Ctrl+C reaches on_ctrl_c instead of ending the login.
  presses=0
  ( trap '' INT; HOME="$work" exec cloudflared tunnel login < /dev/null ) &
  login_pid=$!
  while kill -0 "$login_pid" 2>/dev/null; do wait "$login_pid" || true; done
  login_pid=""
fi
[ -s "$cert" ] || die "Cloudflare didn't confirm the login in time. Run this again to retry."
account=$(python3 -I - "$cert" <<'PY'
import base64, json, re, sys
text = open(sys.argv[1]).read()
block = re.search(r"-----BEGIN ARGO TUNNEL TOKEN-----(.*?)-----END", text, re.S)
print(json.loads(base64.b64decode(block.group(1)))["accountID"])
PY
) || die "Couldn't read Cloudflare's answer. Run this again to retry."

name="dragon-tablet-${DOMAIN//./-}"
tunnel_exists() {
  cfd tunnel list --name "$name" --output json | python3 -I -c 'import json, sys; sys.exit(0 if json.load(sys.stdin) else 1)'
}
if tunnel_exists; then
  echo "Using the tunnel made last time ($name)."
else
  cfd tunnel create "$name"
fi
tunnel_token=$(cfd tunnel token "$name")
[ ${#tunnel_token} -gt 50 ] || die "Cloudflare didn't give a tunnel token."

# --- 2. The gate, before the address goes live ---------------------------------------------------------------------
say "Step 3 of 4: the gate that lets in only people you invite"
api_token=$(get_env CF_API_TOKEN)
while :; do
  if [ -z "$api_token" ]; then
    echo "Open this link, press Continue to summary, then Create Token, and copy the token:"
    printf '\n%s\n\n' "$TOKEN_URL"
    ask_secret api_token "Paste it here with Ctrl+Shift+V, then press Enter (it won't be shown): "
    if [ -z "$api_token" ]; then
      echo "Nothing arrived. Try pasting with a right-click."
      continue
    fi
    echo "Got ${#api_token} characters. Checking with Cloudflare..."
  fi
  code=0
  list_id=$(CF_API_TOKEN="$api_token" python3 -I "$HERE/cloudflare_gate.py" "$account" "$DOMAIN" "$OWNER") || code=$?
  # Keep a token Cloudflare accepted, so running this again doesn't ask for it.
  [ "$code" -eq 2 ] || set_env CF_API_TOKEN "$api_token"
  case "$code" in
    0) break ;;
    2) echo "Make a new token with the link, and choose the Cloudflare account that has your domain."
       api_token=""; set_env CF_API_TOKEN "" ;;
    3) echo "Open https://one.dash.cloudflare.com, pick a team name and the Free plan, then come back here."
       ask _done "Press Enter when that's done: " ;;
    *) die "The gate isn't ready, so the server was not put online. Fix the problem above and run this again." ;;
  esac
done
set_env CF_ACCOUNT_ID "$account"
set_env CF_ACCESS_LIST_ID "$list_id"
unset api_token

# --- 3. Connect ----------------------------------------------------------------------------------------------------
port=$(get_env PORT); port="${port:-8000}"
( umask 077; printf '# go-online.sh made this for %s\nTUNNEL_TOKEN=%s\nTUNNEL_URL=http://localhost:%s\n' \
    "$DOMAIN" "$tunnel_token" "$port" > "$token_file" )
unset tunnel_token
GUIDED=1 "$HERE/tunnel.sh" "$DOMAIN"

say "Pointing $DOMAIN at this server"
route() { cfd tunnel route dns "$@" "$name" "$DOMAIN" > "$work/route" 2>&1; }
if ! route; then
  cat "$work/route"
  grep -qi "already exists" "$work/route" || die "Couldn't make the DNS record. Run this again to retry."
  ask yes "$DOMAIN already points somewhere else. Replace that DNS record? [y/N] "
  [[ "$yes" =~ ^[Yy] ]] || die "Kept the old record. $DOMAIN won't reach this server until it's replaced."
  route --overwrite-dns || { cat "$work/route"; die "Couldn't replace the DNS record."; }
fi
# When the domain picked in step 2 isn't the one typed, cloudflared makes tablet.typed.com.picked.com instead.
grep -Eq "(^|[[:space:]])${DOMAIN//./\\.}([[:space:]]|$)" "$work/route" || {
  cat "$work/route"
  die "The domain you picked in Cloudflare doesn't match $DOMAIN. Delete the DNS record named above in Cloudflare, run
this again and pick the right domain."
}

# --- 4. Email ------------------------------------------------------------------------------------------------------
say "Step 4 of 4: sign-in emails (optional)"
if [ -n "$(get_env SMTP_HOST)" ]; then
  echo "Already set up."
else
  echo "Players sign in with a link sent by email. To send them from a Gmail account, make an app password at"
  echo "https://myaccount.google.com/apppasswords. Press Enter to skip; you can add email or Google sign-in later."
  ask gmail "Gmail address: "
  gmail=$(printf '%s' "$gmail" | tr -d '[:space:]')
  if [ -n "$gmail" ]; then
    ask_secret app_password "App password (it won't be shown): "
    set_env SMTP_USERNAME "$gmail"
    set_env SMTP_FROM "$gmail"
    set_env SMTP_PASSWORD "$app_password"
    set_env SMTP_PORT 587
    set_env SMTP_SECURITY starttls
    set_env SMTP_HOST smtp.gmail.com
    unset app_password
    systemctl restart dragon-tablet
  fi
fi

# --- 5. The owner's first sign-in ----------------------------------------------------------------------------------
link=$(cd "$APP_DIR/backend" && runuser -u dragon -- env DRAGON_TABLET_SKIP_DOTENV=1 PUBLIC_URL="https://$DOMAIN" \
  CAMPAIGN_DATA_DIR="$(get_env CAMPAIGN_DATA_DIR)" .venv/bin/python -m app.accounts link "$OWNER") || die "$link"
"$HERE/accounts.sh" admin "$OWNER"   # whoever sets up the server decides who may be a DM on it
rm -rf "$work"   # the permission from step 2 isn't needed any more

say "Done. Your server is at https://$DOMAIN"
echo "Open this link to sign in (it works once, for 15 minutes). Cloudflare first emails you a code:"
printf '\n%s\n\n' "$link"
echo "If you land on the sign-in page after entering the code, open the link once more."
echo "A new address can take a few minutes to start working. If the link expires, ask for a new one on the sign-in page."
[ -n "$(get_env SMTP_HOST)" ] || echo "Until email is set up, that one shows with: $HERE/sign-in-links.sh"
echo "Then invite your players from the app: Campaign settings > Players."
[ -n "$(get_env SMTP_HOST)" ] || echo "Before you invite anyone, set up email or Google sign-in: docs/home-server-linux.md, section 3."
