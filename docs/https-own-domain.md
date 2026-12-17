# HTTPS on your own domain (home network only)

This gives the home server an address like `https://tablet.yourdomain.com` while it stays reachable only from your
home network. You need it for Sign in with Google (`docs/google-sign-in.md`), and it also makes the sign-in cookie
HTTPS-only.

How it works:

- A DNS record makes `tablet.yourdomain.com` point at the server's **home** IP address (for example
  `192.168.1.20`). Anyone can look the name up, but only devices on your home network can reach that address.
- Let's Encrypt gives a free certificate after a **DNS challenge**: certbot, on the server, adds a temporary TXT
  record through your DNS provider's API to prove you own the domain. Nothing has to come in from the internet.
- Nginx on the same container answers on `https://` and passes requests to the app, which now listens only on the
  container itself. certbot renews the certificate by itself every couple of months.

Supported DNS provider: **Cloudflare** (its certbot plugin ships with Ubuntu).

## 1. Get a domain and put its DNS on Cloudflare

Buy a domain from any registrar (Cloudflare Registrar sells at cost), then add it to a free Cloudflare account so
Cloudflare runs its DNS. If you bought it elsewhere, Cloudflare tells you which two nameservers to set at the
registrar.

## 2. Add the A record

In Cloudflare › your domain › **DNS** › **Add record**:

- Type `A`, name `tablet` (or any name you like), IPv4 address = the server's home IP (`192.168.1.20`, for example).
- **Proxy status: DNS only** (grey cloud). Cloudflare's proxy can't reach a home address, so it must be off.

## 3. Make an API token for certbot

Cloudflare › **My Profile** › **API Tokens** › **Create Token** › template **Edit zone DNS** › Zone Resources:
*Include › Specific zone › yourdomain.com*. Copy the token. It can only change DNS records of that one domain.

## 4. Run the script on the server

As root on the server (after `install.sh`):

```
/opt/dungeon-tablet/deploy/linux/https.sh tablet.yourdomain.com
```

It asks for the token the first time (stored in `/etc/dungeon-tablet/cloudflare.ini`, root only). certbot asks for
an email address for expiry warnings and for you to accept Let's Encrypt's terms. At the end it sets
`PUBLIC_URL=https://tablet.yourdomain.com` and `HOST=127.0.0.1` in `/etc/dungeon-tablet/env` and restarts the app.

Afterwards:

- Open `https://tablet.yourdomain.com` on your home network. `http://` addresses on port 80 forward there.
- The old `http://192.168.1.20:8000` address stops working (the app only listens inside the container now), so
  update bookmarks and phone home-screen icons.
- Sign-in links sent before the switch point at the old address; ask for a new one.

## If the name doesn't open

- **"Server not found" on the home network but the record exists**: some routers refuse public names that point at
  home addresses ("DNS rebinding protection"). Check from a computer on the network with
  `nslookup tablet.yourdomain.com`. If it returns nothing, add an exception for your domain in the router's DNS
  settings, or set the phone or computer to use another DNS server for testing.
- **Away from home** it won't open: that's by design (the address is a home one).
- **Renewal**: `certbot renew --dry-run` tests it; `systemctl list-timers certbot.timer` shows when it next runs.

## Undo

Remove `/etc/nginx/sites-enabled/dungeon-tablet`, run `systemctl stop nginx`, set `HOST=0.0.0.0` and
`PUBLIC_URL=http://<ip>:8000` in `/etc/dungeon-tablet/env`, then `systemctl restart dungeon-tablet`.
