# Put Dragon Tablet on the internet with Cloudflare Tunnel

This makes the home server reachable at `https://tablet.yourdomain.com` from anywhere, without opening a port on the
router and without publishing your home IP address. A small program, `cloudflared`, runs on the server and keeps a
connection **out** to Cloudflare; visitors reach the app back through that connection. Cloudflare provides the
HTTPS certificate, so `https.sh` (Nginx + Let's Encrypt) isn't needed for this.

What to know first:

- Cloudflare passes the traffic along, so it can see it (as with any Cloudflare-proxied site).
- One upload can be at most 100 MB on Cloudflare's free plan. The app's own limits are lower (map packs 80 MB).
- Map pictures, packs and profile pictures are sent with `Cache-Control: private`, so Cloudflare doesn't keep copies.
- At home, the app is also reached through Cloudflare, so it needs the internet to work.
- The script makes new accounts **invite-only** (`ALLOW_SIGNUPS=false`): anyone can now open the sign-in page.

**The short way:** `go-online.sh` is a setup wizard that does every step below for you, in your own
Cloudflare account. Run it as root on the server:

```
/opt/dragon-tablet/deploy/linux/go-online.sh tablet.yourdomain.com
```

It asks for your email, gives you a Cloudflare link where you pick your domain, and a second link that makes a token
to paste back. Then it creates the tunnel, the gate, the join page's door and the DNS record, turns on one sign-in
(section 5) and can set up Gmail for the app's own emails. `install.sh` runs it by itself when you answer its address question
with a domain. It won't touch a tunnel you set up by hand.

Run it without an address for a menu:

- **Initial setup**: the steps above. Safe to run again to finish or repair a setup.
- **Update tokens**: replace the Cloudflare gate token, the tunnel token, the email password or the Google sign-in keys.
  A new one is tried first, and one that is refused isn't saved.
- **Token status**: tries every token and says whether it works, isn't working (and why) or isn't set up. It also checks
  that your address answers and that the gate is in front of it. It never shows a token.
- **Sign-in options**: turn one sign-in (section 5) on or off, and choose whether this server is joinable through
  dragontablet.com (its Sign in button finds it by address, or by a short
  name you pick; dragontablet.com lists that name with your address). The setup asks about that too.

The rest of this page is the same setup step by step.

You need: the app installed with `install.sh` (`docs/home-server-linux.md`) and your domain on Cloudflare.

## 1. Create the tunnel in Cloudflare

1. Cloudflare dashboard › **Networking** › **Tunnels** (in older layouts: **Zero Trust** › **Networks** ›
   **Tunnels**) › **Create a tunnel** (choose the
   **Cloudflared** type if asked). Name it, for example `dragon-tablet`.
2. On the install page, pick **Debian**. Copy the command shown under "install and run a connector"
   (`sudo cloudflared service install eyJ...`). You only need the long text at the end: that's the tunnel token.
   **Don't run the command**; the script below installs it a tidier way.

## 2. Run the script on the server

As root on the server:

```
/opt/dragon-tablet/deploy/linux/tunnel.sh tablet.yourdomain.com
```

Paste the token (or the whole copied command) when asked. It's kept in `/etc/dragon-tablet/tunnel.env`, readable by
root only. The script installs `cloudflared` from Cloudflare's package repository, runs it as the
`dragon-tablet-tunnel` service, and sets `PUBLIC_URL=https://tablet.yourdomain.com`, `HOST=127.0.0.1` and
`ALLOW_SIGNUPS=false` in `/etc/dragon-tablet/env`.

If you have no account yet, make it before closing sign-ups: set `ALLOW_SIGNUPS=true`, `systemctl restart
dragon-tablet`, sign in, then set it back to `false` and restart. (The script warns you.)

## 3. Cloudflare Access first (a gate in front of the app; the owner's choice for the home server)

Set this up **before** adding the route, so the app is protected from the moment it goes online (Cloudflare's
recommended order).

Access makes Cloudflare check who someone is **before** they reach the app, so strangers and bots never touch your
server. It's free for small groups. Section 5 makes the gate the only sign-in, so nobody signs in twice.

The gate lets in everyone on one **email list**, and the app keeps that list up to date: invite links go to a small
join page (`/api/join/…`, the only part of the site outside the gate) where the invited person types their email,
and the app adds it to the list. When an account is deleted or removed from its last campaign, the app takes the
email off again (only emails it added itself, never ones you typed in).

1. **The list.** Zero Trust › **Reusable components** (older layouts: **My Team**) › **Lists** › **Create list**:
   name `Dragon Tablet players`, type **Emails**, add your own email. Save, open it, and copy its **ID** from the
   page address (the long code after `/lists/`).
2. **The gate.** Zero Trust › **Access controls** › **Applications** › **Create new application** › **Self-hosted
   and private** › **Add public hostname**: `tablet` . `yourdomain.com`.
   - Policy: Action **Allow**, Include **Email list** › `Dragon Tablet players`.
   - Login method: **One-time PIN** (Cloudflare emails a code).
   - **Session Duration**: 1 month, so players aren't asked again every day. Create.
3. **The join page's door.** Create a second application the same way, for `tablet` . `yourdomain.com` with
   **path** `api/join`. Policy: Action **Bypass**, Include **Everyone**. Create. (A more specific path wins, so
   only the join page is outside the gate. It does nothing without a valid, unexpired invite and is
   rate-limited. One page there, `api/join/hello`, tells anyone that this is a Dragon Tablet server, and its short name if it has one, so
   that Sign in on dragontablet.com can find it. It answers only with `FRONT_PAGE_SIGN_IN=true` in the settings.)
4. **A token for the app.** **My Profile** › **API Tokens** › **Create Token** › **Custom token**: permission
   **Account** › **Zero Trust** › **Edit**, account resources: your account. Create and copy it (shown once).
5. **Your account ID.** It's the code right after `dash.cloudflare.com/` in the address bar (also on the account
   overview page).
6. On the server, add to `/etc/dragon-tablet/env`, then `systemctl restart dragon-tablet`:

   ```
   CF_ACCOUNT_ID=<account ID>
   CF_ACCESS_LIST_ID=<list ID>
   CF_API_TOKEN=<token>
   ```

To let someone in, just send them an invite link from the app. Without these three settings, invite links skip the
join page and go straight to the invite (then you'd add emails to the list by hand).

## 4. Add the route

Back in Cloudflare, the tunnel should say **Healthy**. Open it › **Routes** › **Add route** › **Published
application**: subdomain `tablet`, domain `yourdomain.com`, service URL `http://localhost:8000`. Save.

If you already made an `A` record named `tablet` (from the home-network-only HTTPS guide), delete it first, or
Cloudflare can't create the route's own record.

Before inviting everyone, test a fresh player invite on your phone with Wi-Fi off: it should pass the Access gate
(one-time PIN), then the app's invite. That checks remote access and the real player experience.

## 5. One sign-in

Cloudflare already checked the person's email at the gate, so the app doesn't need to ask again. Turn that on with:

```
/opt/dragon-tablet/deploy/linux/one-sign-in.sh
```

(`go-online.sh` does this for you.) How it works: with every request it lets through, Cloudflare sends the app a signed
note saying whose email it checked. The app checks the signature with Cloudflare's public keys, that the note was made
for this server, and that it hasn't expired. Then it opens the account with that email. A note somebody made up fails
the check. The code is in `backend/app/auth/access.py`.

What changes:

- **New players**: invite link › type their email › Cloudflare's code › **Create my account** › choose a user name.
- **How long it lasts**: the gate's session, one month at most. "Remember me" (90 days) belongs to the app's own sign-in
  and isn't used.
- **Signing out** signs out at Cloudflare too.
- **The app's own email links and Google button** aren't used behind the gate. Email (SMTP) is optional: the app then
  sends only invites and email changes. Without it, copy invite links by hand.
- **Accounts are matched by email**, so use the address your account has. If you change it in the app, the app updates
  the gate's list, and you sign in once more with the new address.

To go back to the app's own sign-in: `one-sign-in.sh off`. By hand, the settings are `CF_ACCESS_TEAM_DOMAIN`
(`your-team.cloudflareaccess.com`) and `CF_ACCESS_AUD` (the Application Audience tag of the gate's application, not the
join page's). If you delete and remake the gate, run the script again.

## Checking and undoing

- `systemctl status dragon-tablet-tunnel` and `journalctl -u dragon-tablet-tunnel -f` show the tunnel.
- New token: `rm /etc/dragon-tablet/tunnel.env` and run the script again.
- Turn it off: `systemctl disable --now dragon-tablet-tunnel`, and delete the route in Cloudflare.

## Google sign-in

Only without one sign-in (section 5). 
Use `https://tablet.yourdomain.com/api/auth/google/callback` as the redirect URI (`docs/google-sign-in.md`).
