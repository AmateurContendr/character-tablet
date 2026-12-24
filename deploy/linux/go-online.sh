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
# is deleted when the script ends.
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

token_file="$CONF_DIR/tunnel.env"
if [ -s "$token_file" ] && ! grep -q '^# go-online' "$token_file"; then
  die "This server already has a tunnel that was set up by hand, so nothing was changed.
To replace it with a new one, delete $token_file and run this again."
fi

say "Dragon Tablet setup wizard: https://$DOMAIN"
echo "Four short steps. You'll use your own Cloudflare account; the tokens go only to Cloudflare and this server,"
echo "never to the Dragon Tablet project. Press Ctrl+C to stop at any time, and run this again to carry on."

say "Step 1 of 4: who runs this server?"
echo "Use the email you'll sign in with. It's let through the gate, and gets the first sign-in link."
while :; do
  read -r -p "Your email: " OWNER
  OWNER=$(printf '%s' "$OWNER" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')
  [[ "$OWNER" =~ ^[^@]+@[^@]+\.[^@]+$ ]] && break
  echo "That doesn't look like an email address."
done

install_cloudflared

# --- 1. The tunnel -------------------------------------------------------------------------------------------------
work=$(mktemp -d /root/.dragon-tablet-setup.XXXXXX)
trap 'rm -rf "$work"' EXIT
cfd() { HOME="$work" cloudflared "$@"; }

say "Step 2 of 4: let this server use your domain"
echo "Open the link below on any computer or phone, sign in to Cloudflare, pick your domain and press Authorize."
cfd tunnel login
cert="$work/.cloudflared/cert.pem"
[ -s "$cert" ] || die "Cloudflare didn't confirm. Run this again to retry."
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
    read -r -s -p "Paste it here (it won't be shown): " api_token; echo
    api_token=$(printf '%s' "$api_token" | tr -d '[:space:]')
    [ -n "$api_token" ] || continue
  fi
  code=0
  list_id=$(CF_API_TOKEN="$api_token" python3 -I "$HERE/cloudflare_gate.py" "$account" "$DOMAIN" "$OWNER") || code=$?
  case "$code" in
    0) break ;;
    2) echo "Make a new token with the link, and choose the Cloudflare account that has your domain."; api_token="" ;;
    3) echo "Open https://one.dash.cloudflare.com, pick a team name and the Free plan, then come back here."
       read -r -p "Press Enter when that's done: " _ ;;
    *) die "The gate isn't ready, so the server was not put online. Fix the problem above and run this again." ;;
  esac
done
set_env CF_ACCOUNT_ID "$account"
set_env CF_ACCESS_LIST_ID "$list_id"
set_env CF_API_TOKEN "$api_token"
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
  read -r -p "$DOMAIN already points somewhere else. Replace that DNS record? [y/N] " yes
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
  read -r -p "Gmail address: " gmail
  gmail=$(printf '%s' "$gmail" | tr -d '[:space:]')
  if [ -n "$gmail" ]; then
    read -r -s -p "App password (it won't be shown): " app_password; echo
    set_env SMTP_USERNAME "$gmail"
    set_env SMTP_FROM "$gmail"
    set_env SMTP_PASSWORD "$(printf '%s' "$app_password" | tr -d '[:space:]')"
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

say "Done. Your server is at https://$DOMAIN"
echo "Open this link to sign in (it works once, for 15 minutes). Cloudflare first emails you a code:"
printf '\n%s\n\n' "$link"
echo "If you land on the sign-in page after entering the code, open the link once more."
echo "A new address can take a few minutes to start working. If the link expires, ask for a new one on the sign-in page."
[ -n "$(get_env SMTP_HOST)" ] || echo "Until email is set up, that one shows with: $HERE/sign-in-links.sh"
echo "Then invite your players from the app: Campaign settings > Players."
[ -n "$(get_env SMTP_HOST)" ] || echo "Before you invite anyone, set up email or Google sign-in: docs/home-server-linux.md, section 3."
