#!/usr/bin/env bash
# Setup wizard: puts Dragon Tablet on the internet at your own domain, start to finish. Run as root on the server, after install.sh:
#   /opt/dragon-tablet/deploy/linux/go-online.sh tablet.yourdomain.com
# Without an address it opens a menu: initial setup, update tokens, token status, sign-in options.
# install.sh runs the setup for you when you give it a domain. Safe to run again: it picks up whatever is already done.
#
# You need a domain on Cloudflare (the free plan is enough). It asks you to:
#   1. type your email
#   2. open a Cloudflare link and pick your domain (this lets the script make the tunnel and its DNS record)
#   3. open a second link, press Create Token and paste the token (for the gate that lets in only invited people)
#   4. say whether the Sign in button on dragontablet.com may find this server
#   5. add a Gmail address for the app's emails, if you like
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
clean_domain() {
  local d
  d=$(printf '%s' "$1" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]'); d="${d#https://}"
  printf '%s' "${d%/}"
}
DOMAIN=$(clean_domain "${1:-}")
[ -z "$DOMAIN" ] || is_domain "$DOMAIN" || die "That doesn't look like a domain name. Usage: $0 tablet.yourdomain.com"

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
    stop "Stopped. What's done so far is kept: run $HERE/go-online.sh${DOMAIN:+ $DOMAIN} to carry on."
  fi
  echo
  echo "(Copy with Ctrl+Shift+C and paste with Ctrl+Shift+V. To stop the wizard, press Ctrl+C again.)"
}
on_exit() {
  local code=$?
  [ -z "$login_pid" ] || kill "$login_pid" 2>/dev/null || true
  if [ "$code" -ne 0 ] && [ -z "$explained" ]; then
    echo
    echo "The wizard stopped at line ${failed_line:-?} (error $code). The message above may say why." >&2
    echo "What's done so far is kept: run $HERE/go-online.sh${DOMAIN:+ $DOMAIN} to try again." >&2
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
  printf -v "$1" '%s' "$(clean_secret "${!1}")"
}
# Spaces, line breaks and the invisible characters a console can add around a paste are never part of a token.
clean_secret() { printf '%s' "$1" | sed $'s/\x1b\\[[0-9;]*[~A-Za-z]//g' | LC_ALL=C tr -cd '[:graph:]'; }

token_file="$CONF_DIR/tunnel.env"
cfd() { HOME="$work" cloudflared "$@"; }
check() { python3 -I "$HERE/token_status.py" "$@"; }

# --- Pieces the setup and the menu share ---------------------------------------------------------------------------
cert="$work/.cloudflared/cert.pem"
cert_field() {
  python3 -I -c '
import base64, json, re, sys
text = open(sys.argv[1]).read()
block = re.search(r"-----BEGIN ARGO TUNNEL TOKEN-----(.*?)-----END", text, re.S)
print(json.loads(base64.b64decode(block.group(1)))[sys.argv[2]])' "$cert" "$1"
}

# Sign in to Cloudflare for tunnels and DNS. Sets $account.
cloudflare_login() {
  find "$work" -maxdepth 0 -mmin +1440 -exec rm -rf {} + 2>/dev/null || true   # a login left from another day
  install -d -m 700 "$work"
  rm -rf /root/.dragon-tablet-setup.*   # where earlier versions kept it
  if [ -s "$cert" ] && cfd tunnel list --output json >/dev/null 2>&1; then
    echo "Already done: using the Cloudflare login from last time."
  else
    rm -rf "$work/.cloudflared"
    echo "Open this link, pick your domain and press Authorize. (Copy with Ctrl+Shift+C.)"
    # In the background, so Ctrl+C reaches on_ctrl_c instead of ending the login.
    presses=0
    ( trap '' INT; HOME="$work" exec cloudflared tunnel login < /dev/null ) &
    login_pid=$!
    while kill -0 "$login_pid" 2>/dev/null; do wait "$login_pid" || true; done
    login_pid=""
  fi
  [ -s "$cert" ] || die "Cloudflare didn't confirm the login in time. Run this again to retry."
  account=$(cert_field accountID) || die "Couldn't read Cloudflare's answer. Run this again to retry."
}

tunnel_name() { name="dragon-tablet-${DOMAIN//./-}"; }
save_tunnel_token() {
  local port
  port=$(get_env PORT); port="${port:-8000}"
  ( umask 077; printf '# go-online.sh made this for %s\nTUNNEL_TOKEN=%s\nTUNNEL_URL=http://localhost:%s\n' \
      "$DOMAIN" "$1" "$port" > "$token_file" )
}

saved() { if [ "$1" -eq 0 ]; then echo "Saved."; else echo "Saved, but it couldn't be checked. Look at Token status later."; fi; }

show_token_link() {
  echo "Open this link, press Continue to summary, then Create Token. Copy the token."
  printf '\n%s\n\n' "$TOKEN_URL"
}

# Ask for a Gmail address and app password, and save them once the mail server accepts them. Enter skips.
gmail_setup() {
  local gmail app_password code
  while :; do
    ask gmail "Gmail address (Enter to skip): "
    gmail=$(printf '%s' "$gmail" | tr -d '[:space:]')
    [ -n "$gmail" ] || return 0
    ask_secret app_password "App password (it stays hidden): "
    if [ -z "$app_password" ]; then
      echo "Nothing arrived. Copy it again and paste with Ctrl+Shift+V."
      continue
    fi
    echo "Got ${#app_password} characters (a Gmail app password has 16). Checking..."
    code=0
    NEW_SMTP_HOST=smtp.gmail.com NEW_SMTP_PORT=587 NEW_SMTP_SECURITY=starttls NEW_SMTP_USERNAME="$gmail" \
      NEW_SMTP_PASSWORD="$app_password" check gmail || code=$?
    if [ "$code" -eq 1 ]; then echo "Not saved. Try again, or press Enter to skip."; continue; fi
    set_env SMTP_USERNAME "$gmail"
    set_env SMTP_FROM "$gmail"
    set_env SMTP_PASSWORD "$app_password"
    set_env SMTP_PORT 587
    set_env SMTP_SECURITY starttls
    set_env SMTP_HOST smtp.gmail.com
    systemctl restart dragon-tablet
    saved "$code"
    return 0
  done
}

# --- Menu: update tokens -------------------------------------------------------------------------------------------
update_gate_token() {
  local new code
  say "Cloudflare gate token"
  echo "Lets invites add players to the gate. The old one stays unless the new one works."
  show_token_link
  while :; do
    ask_secret new "Paste it with Ctrl+Shift+V (it stays hidden; Enter goes back): "
    [ -n "$new" ] || return 0
    code=0
    NEW_CF_API_TOKEN="$new" check cloudflare || code=$?
    [ "$code" -ne 0 ] || break
    echo "Not saved; the old token is still in place."
  done
  set_env CF_API_TOKEN "$new"
  systemctl restart dragon-tablet
  echo "Saved. You can delete the old token in Cloudflare: My Profile > API Tokens."
}

update_tunnel_token() {
  local new yes secret
  say "Cloudflare tunnel token"
  if [ ! -s "$token_file" ]; then
    echo "This server has no tunnel yet. Choose Initial setup first."
    return 0
  fi
  if ! grep -q '^# go-online' "$token_file"; then
    echo "This tunnel was set up by hand. Copy its token from Cloudflare: Networking > Tunnels > your tunnel."
    ask_secret new "Paste it with Ctrl+Shift+V (it stays hidden; Enter goes back): "
    new="${new##*install}"   # accept the whole 'cloudflared service install <token>' line too
    [ -n "$new" ] || return 0
    [ ${#new} -gt 50 ] || { echo "That doesn't look like a tunnel token. Nothing was changed."; return 0; }
    ( umask 077; printf 'TUNNEL_TOKEN=%s\n' "$new" > "$token_file.new" )
    grep -v '^TUNNEL_TOKEN=' "$token_file" >> "$token_file.new" || true
    mv "$token_file.new" "$token_file"
  else
    echo "Makes a new token and ends the old one. Players disconnect for a moment."
    ask yes "Replace it? [y/N] "
    [[ "$yes" =~ ^[Yy] ]] || { echo "Nothing was changed."; return 0; }
    cloudflare_login
    tunnel_name
    secret=$(head -c 32 /dev/urandom | base64 -w0)
    if ! TUNNEL_SECRET="$secret" CF_LOGIN=$(cert_field apiToken) python3 -I "$HERE/rotate_tunnel.py" "$account" "$name"; then
      rm -rf "$work"
      echo "The old token is still in place."
      return 0
    fi
    new=$(cfd tunnel token "$name") || stop "The token was replaced, but fetching the new one failed. Run the initial setup to repair it."
    save_tunnel_token "$new"
    rm -rf "$work"
  fi
  systemctl restart dragon-tablet-tunnel
  echo "Saved. Connecting..."
  sleep 5
  check tunnel || true
}

update_google_keys() {
  local id secret code
  say "Google sign-in keys"
  echo "Find them in Google Cloud > Google Auth Platform > Clients (steps: docs/google-sign-in.md)."
  echo "Redirect URI: $(get_env PUBLIC_URL)/api/auth/google/callback"
  while :; do
    ask id "Client ID (Enter goes back): "
    id=$(printf '%s' "$id" | tr -d '[:space:]')
    [ -n "$id" ] || return 0
    ask_secret secret "Client secret (it stays hidden): "
    [ -n "$secret" ] || continue
    code=0
    NEW_GOOGLE_CLIENT_ID="$id" NEW_GOOGLE_CLIENT_SECRET="$secret" check google || code=$?
    [ "$code" -eq 1 ] || break
    echo "Not saved. Fix that and try again."
  done
  set_env GOOGLE_CLIENT_ID "$id"
  set_env GOOGLE_CLIENT_SECRET "$secret"
  systemctl restart dragon-tablet
  saved "$code"
  echo "The sign-in page shows the Google button now."
}

update_menu() {
  local pick
  while :; do
    say "Update tokens"
    echo "  1) Cloudflare gate token    lets invites add players to the gate"
    echo "  2) Cloudflare tunnel token  connects this server to your address"
    echo "  3) Email password           sends the app's emails from Gmail"
    echo "  4) Google sign-in keys      the \"Sign in with Google\" button (not used with one sign-in)"
    echo "  0) Back"
    ask pick "Choose: "
    case "$pick" in
      1) update_gate_token ;;
      2) update_tunnel_token ;;
      3) say "Email password"
         echo "Make an app password first: https://myaccount.google.com/apppasswords"
         gmail_setup ;;
      4) update_google_keys ;;
      0|"") return 0 ;;
      *) echo "Type a number from the list." ;;
    esac
  done
}

token_status() {
  say "Token status"
  echo "Trying each one now..."
  check || true
  if [ -s "$cert" ]; then echo "  A Cloudflare login from an unfinished setup is still here. Finishing the setup deletes it."; fi
}

# --- Menu: sign-in options -----------------------------------------------------------------------------------------
# May the Sign in button on dragontablet.com find this server? Enter keeps the current answer (yes the first time).
front_page_choice() {
  local yes now name="" saved_name code hint='[Y/n]'
  saved_name=$(get_env FRONT_PAGE_NAME)
  now=$(get_env FRONT_PAGE_SIGN_IN)
  [ "$now" != false ] || hint='[y/N]'
  echo "If yes, players can click Sign in there and type your server's name."
  echo "Your server will remain invite-only."
  echo
  while :; do
    ask yes "Make this server joinable through dragontablet.com? $hint "
    case "${yes:-$now}" in
      [Yy]*|true|"") yes=true; break ;;
      [Nn]*|false) yes=false; break ;;
      *) echo "Type y or n." ;;
    esac
  done
  [ "$yes" = false ] || pick_server_name
  set_env FRONT_PAGE_SIGN_IN "$yes"
  set_env FRONT_PAGE_NAME "$name"
  systemctl restart dragon-tablet
  if [ "$yes" = false ]; then
    [ -z "$saved_name" ] || server_name register "$(server_address)" 3 >/dev/null || true   # frees the name
    echo "Off. Players open your address directly."
  elif [ -n "$name$saved_name" ]; then
    echo "Telling dragontablet.com. This can take a minute..."
    code=0
    server_name register "$(server_address)" || code=$?
    case "$code" in
      0) if [ -n "$name" ]; then echo "On. Players type: $name"; else echo "On, without a name. Players type your address."; fi ;;
      1) echo "The name wasn't registered. Players can still type your address."
         set_env FRONT_PAGE_NAME "$saved_name"
         systemctl restart dragon-tablet ;;
      *) echo "On, but dragontablet.com couldn't confirm the name yet. In a few minutes, run $HERE/go-online.sh and"
         echo "choose Sign-in options again." ;;
    esac
  else
    echo "On, without a name. Players type your address."
  fi
}

server_name() { python3 -I "$HERE/server_name.py" "$@"; }
server_address() { clean_domain "$(get_env PUBLIC_URL)"; }

# Sets $name. Enter keeps the saved one, or goes on without one.
pick_server_name() {
  local typed code
  echo
  echo "Pick a short name. dragontablet.com lists it with your address."
  while :; do
    if [ -n "$saved_name" ]; then
      ask typed "Server name (Enter keeps $saved_name, - removes it): "
    else
      ask typed "Server name (Enter to skip): "
    fi
    [ -n "$typed" ] || { name="$saved_name"; return 0; }
    [ "$typed" != - ] || { name=""; return 0; }
    name=$(server_name clean "$typed") || { echo "Use 3 to 30 letters or numbers."; continue; }
    code=0
    server_name free "$name" "$(server_address)" || code=$?
    [ "$code" -eq 1 ] || return 0
  done
}

one_sign_in_choice() {
  local yes
  if [ -n "$(get_env CF_ACCESS_AUD)" ]; then
    echo "On: Cloudflare's emailed code is the only sign-in."
    ask yes "Turn it off? [y/N] "
    [[ "$yes" =~ ^[Yy] ]] || { echo "Nothing was changed."; return 0; }
    "$HERE/one-sign-in.sh" off || true
  else
    echo "Off: people sign in at Cloudflare, then again in the app."
    ask yes "Use only Cloudflare's code? [Y/n] "
    [[ ! "$yes" =~ ^[Nn] ]] || { echo "Nothing was changed."; return 0; }
    "$HERE/one-sign-in.sh" || true
  fi
}

sign_in_menu() {
  local pick one front
  while :; do
    one=off; [ -z "$(get_env CF_ACCESS_AUD)" ] || one=on
    front=off; [ "$(get_env FRONT_PAGE_SIGN_IN)" != true ] || front=on
    [ "$front" = off ] || [ -z "$(get_env FRONT_PAGE_NAME)" ] || front="on, $(get_env FRONT_PAGE_NAME)"
    say "Sign-in options"
    echo "  1) One sign-in             use only Cloudflare's code (now $one)"
    echo "  2) dragontablet.com        joinable through dragontablet.com, and its name (now $front)"
    echo "  0) Back"
    ask pick "Choose: "
    case "$pick" in
      1) if [ -z "$(get_env CF_ACCESS_LIST_ID)" ]; then
           echo "This needs a server with a Cloudflare gate. Choose Initial setup first."
           continue
         fi
         say "One sign-in"
         one_sign_in_choice ;;
      2) if [[ "$(get_env PUBLIC_URL)" != https://* ]]; then
           echo "This needs a server with a domain. Choose Initial setup first."
           continue
         fi
         say "Join through dragontablet.com"
         front_page_choice
         if [ "$(get_env FRONT_PAGE_SIGN_IN)" = true ]; then sleep 3; check button || true; fi ;;
      0|"") return 0 ;;
      *) echo "Type a number from the list." ;;
    esac
  done
}

main_menu() {
  local pick saved
  saved=$(clean_domain "$(get_env PUBLIC_URL)")
  is_domain "$saved" || saved=""
  DOMAIN="$saved"
  while :; do
    say "Dragon Tablet server${saved:+: https://$saved}"
    echo "  1) Initial setup   put this server online, or repair it"
    echo "  2) Update tokens   replace a token or password"
    echo "  3) Token status    check that each one works"
    echo "  4) Sign-in options how people get to this server and sign in"
    echo "  0) Quit"
    ask pick "Choose: "
    case "$pick" in
      1) while :; do
           ask pick "Your server's address${saved:+ [$saved]}: "
           DOMAIN=$(clean_domain "${pick:-$saved}")
           ! is_domain "$DOMAIN" || break
           echo "That doesn't look like a domain name. Example: tablet.yourdomain.com"
         done
         return 0 ;;   # carries on below with the setup
      2) update_menu ;;
      3) token_status ;;
      4) sign_in_menu ;;
      0) exit 0 ;;
      *) echo "Type a number from the list." ;;
    esac
  done
}

[ -n "$DOMAIN" ] || main_menu

# --- Initial setup -------------------------------------------------------------------------------------------------
if [ -s "$token_file" ] && ! grep -q '^# go-online' "$token_file"; then
  die "This server already has a tunnel that was set up by hand, so nothing was changed.
To replace it with a new one, delete $token_file and run this again."
fi

say "Dragon Tablet setup wizard: https://$DOMAIN"
echo "Five short steps, using your own Cloudflare account. Your tokens go only to Cloudflare and this server."
echo "To stop, press Ctrl+C twice. Run this again to carry on."

say "Step 1 of 5: who runs this server?"
echo "Use the email you'll sign in with."
while :; do
  ask OWNER "Your email: "
  OWNER=$(printf '%s' "$OWNER" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')
  [[ "$OWNER" =~ ^[^@]+@[^@]+\.[^@]+$ ]] && break
  echo "That doesn't look like an email address."
done

install_cloudflared

# --- 1. The tunnel -------------------------------------------------------------------------------------------------
say "Step 2 of 5: let this server use your domain"
cloudflare_login
tunnel_name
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
say "Step 3 of 5: the gate that lets in only people you invite"
# Cleaned, because a token put in the settings file by hand can hold characters that make Cloudflare answer 400.
api_token=$(clean_secret "$(get_env CF_API_TOKEN)")
while :; do
  if [ -z "$api_token" ]; then
    show_token_link
    ask_secret api_token "Paste it with Ctrl+Shift+V (it stays hidden): "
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
    2) echo "Make a new one, in the Cloudflare account that has your domain."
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
save_tunnel_token "$tunnel_token"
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

# --- 4. Signing in, and email ------------------------------------------------------------------------------------------------------
# The code Cloudflare emails is the only sign-in (owner's choice, 2026-12-28). If this fails, the app asks for its own.
one=""
if "$HERE/one-sign-in.sh"; then one=1; else echo "The app will ask people to sign in as well. Try again later with $HERE/one-sign-in.sh"; fi

say "Step 4 of 5: join through dragontablet.com"
front_page_choice

say "Step 5 of 5: the app's own emails (optional)"
if [ -n "$(get_env SMTP_HOST)" ] && { [ -z "$(get_env SMTP_USERNAME)" ] || [ -n "$(get_env SMTP_PASSWORD)" ]; }; then
  echo "Already set up."
else
  if [ -n "$one" ]; then
    echo "Lets the app email invites for you. Without it, you copy invite links and send them yourself."
  else
    echo "Players sign in with a link sent by email."
  fi
  echo "For Gmail, make an app password first: https://myaccount.google.com/apppasswords"
  gmail_setup
fi

# --- 5. The owner's first sign-in ----------------------------------------------------------------------------------
link=""
if [ -n "$one" ]; then
  "$HERE/accounts.sh" add "$OWNER"
else
  link=$("$HERE/accounts.sh" link "$OWNER") || die "$link"
fi
"$HERE/accounts.sh" admin "$OWNER"   # whoever sets up the server decides who may be a DM on it
rm -rf "$work"   # the permission from step 2 isn't needed any more

say "Done. Your server is at https://$DOMAIN"
if [ -n "$one" ]; then
  echo "Open it and type $OWNER. Cloudflare emails you a code."
  echo "A new address can take a few minutes to work."
  echo "Next, invite your players from the app: Campaign settings > Players."
  echo "To change anything later, run $HERE/go-online.sh"
  exit 0
fi
echo "Enter Cloudflare's emailed code, then this link signs you in (once, within 15 minutes):"
printf '\n%s\n\n' "$link"
echo "If you land on the sign-in page after entering the code, open the link once more."
echo "A new address can take a few minutes to work. If the link expires, the sign-in page sends a new one."
[ -n "$(get_env SMTP_HOST)" ] || echo "Until email is set up, that one shows with: $HERE/sign-in-links.sh"
echo "Then invite your players from the app: Campaign settings > Players."
[ -n "$(get_env SMTP_HOST)" ] || echo "Before you invite anyone, set up email or Google sign-in: run $HERE/go-online.sh and choose Update tokens."
echo "To change anything later, run $HERE/go-online.sh"
