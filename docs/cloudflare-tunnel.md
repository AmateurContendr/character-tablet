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
to paste back. Then it creates the tunnel, the gate, the join page's door and the DNS record, can set up Gmail for
sign-in emails, and prints your first sign-in link. `install.sh` runs it by itself when you answer its address question
with a domain. It won't touch a tunnel you set up by hand.

Run it without an address for a menu:

- **Initial setup**: the steps above. Safe to run again to finish or repair a setup.
- **Update tokens**: replace the Cloudflare gate token, the tunnel token, the email password or the Google sign-in keys.
  A new one is tried first, and one that is refused isn't saved.
- **Token status**: tries every token and says whether it works, isn't working (and why) or isn't set up. It also checks
  that your address answers and that the gate is in front of it. It never shows a token.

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
server. It's free for small groups. Players then sign in twice the first time: Cloudflare's gate, then the app.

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
   only the join page is outside the gate. It does nothing without a valid, unexpired invite and is rate-limited.)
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

Sign-in links from emails and Google sign-in still work behind the gate: someone without a gate session passes the
gate first, then lands on the link as usual.

## 4. Add the route

Back in Cloudflare, the tunnel should say **Healthy**. Open it › **Routes** › **Add route** › **Published
application**: subdomain `tablet`, domain `yourdomain.com`, service URL `http://localhost:8000`. Save.

If you already made an `A` record named `tablet` (from the home-network-only HTTPS guide), delete it first, or
Cloudflare can't create the route's own record.

Before inviting everyone, test a fresh player invite on your phone with Wi-Fi off: it should pass the Access gate
(one-time PIN), then the app's invite and sign-in. That checks remote access and the real player experience.

## Checking and undoing

- `systemctl status dragon-tablet-tunnel` and `journalctl -u dragon-tablet-tunnel -f` show the tunnel.
- New token: `rm /etc/dragon-tablet/tunnel.env` and run the script again.
- Turn it off: `systemctl disable --now dragon-tablet-tunnel`, and delete the route in Cloudflare.

## Google sign-in

Use `https://tablet.yourdomain.com/api/auth/google/callback` as the redirect URI (`docs/google-sign-in.md`).
