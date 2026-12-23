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

1. **Zero Trust** › **Access controls** › **Applications** › **Create new application** › **Self-hosted and
   private** › **Add public hostname**: `tablet` . `yourdomain.com`.
2. Add a policy: Action **Allow**, rule **Emails**, and list your players' email addresses (the same ones they use
   in the app).
3. Login methods: **One-time PIN** (Cloudflare emails a code), and Google if you've set it up in Zero Trust.
4. **Session Duration**: a long one such as 1 month, so players aren't asked again every day.
5. Create. To let a new player in, add their email to the policy and invite them in the app.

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
