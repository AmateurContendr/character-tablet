# Sign in with Google

Dragon Tablet can show a **Sign in with Google** button next to the email sign-in link. It is off until the server
has a Google client ID and secret, and it only appears when the app is opened at an address Google accepts.

Behind a Cloudflare gate with one sign-in (`docs/cloudflare-tunnel.md`, section 5) the button isn't used.

How it works: the button is a plain link to the app's own server. The server sends the browser to Google's account
picker, Google sends it back to `/api/auth/google/callback` with a one-time code, and the server swaps that code with
Google (using the client secret, which never leaves the server) for the person's Google ID and email. No Google
script, font or image is loaded by the app. Only the `openid` and `email` scopes are asked for.

Which account it signs in to:

1. The account already linked to that Google account (Google's permanent account ID), even if either email changed.
2. Otherwise the account with the same email, which then gets linked. This only works for Gmail addresses and Google
   Workspace addresses. Google says other addresses on a Google account were only checked when that Google account
   was made, so the app doesn't trust them; those people keep using the email sign-in link.
3. Otherwise a new account (then they choose a user name, as with a sign-in link). `ALLOW_SIGNUPS=false` and invite
   links work the same as for sign-in links.

## The address problem

Google only sends people back to addresses that are:

- `https://` on a real domain name (one ending in a public suffix such as `.com`, `.net`, `.org`), or
- `http://localhost` (any port), for testing on the computer running the app.

It refuses plain `http://` and raw IP addresses, so **`http://192.168.x.x:8000` can't use Google sign-in**. On such
an address the button stays hidden and email sign-in links work as before. Source:
[Google's redirect URI rules](https://developers.google.com/identity/protocols/oauth2/web-server#uri-validation).

Ways to get an address Google accepts while keeping the server home-network only:

| Option | What you do | Cost | Notes |
| --- | --- | --- | --- |
| **A. Your own domain pointing at the LAN IP** | Buy a domain, add a DNS `A` record such as `tablet.yourdomain.com → 192.168.1.20`, get a Let's Encrypt certificate with a DNS challenge (Caddy or certbot with your DNS provider's API token), put HTTPS in front of the app. Built: [https-own-domain.md](https-own-domain.md) (`deploy/linux/https.sh`). | About the price of a domain per year | Nothing is opened to the internet: the name just points at a home address. Some routers block public names that point at private addresses ("DNS rebinding protection"); then add an exception for that name. Phones away from home Wi-Fi still can't reach it. |
| **B. Tailscale with HTTPS** | Install Tailscale on the server, turn on MagicDNS and HTTPS certificates in the Tailscale admin page, run `tailscale serve` to put HTTPS in front of port 8000. The address becomes `https://<machine>.<tailnet>.ts.net`. | Free for personal use | Every player's phone or computer needs the Tailscale app and access to your tailnet. It also works away from home. Machine names appear in public certificate logs. |
| **C. A free dynamic-DNS name pointing at the LAN IP** | Same as A, but with a free subdomain from a dynamic-DNS service that supports DNS challenges. | Free | Depends on a free third-party service staying up. Same router note as A. |
| **E. Cloudflare Tunnel (on the internet)** | Run `deploy/linux/tunnel.sh`: Cloudflare gives the app an `https://` address reachable from anywhere, with no router port opened. | Free | Guide: [cloudflare-tunnel.md](cloudflare-tunnel.md). Sign-ups become invite-only. |
| **D. Keep plain HTTP on the IP address** | Nothing. | Free | No Google button; everyone uses email sign-in links. |

Any of A to C also needs `PUBLIC_URL` set to the new `https://` address and, if a proxy sits in front,
`FORWARDED_ALLOW_IPS` set to that proxy's address so the app knows requests arrived over HTTPS.

## Create the Google client ID and secret

1. Open the Google Cloud console's **Google Auth Platform** (console.cloud.google.com, search "Google Auth
   Platform"). Create a project if asked, for example "Dragon Tablet".
2. **Branding**: app name "Dragon Tablet", your support email. Leave the logo empty (a logo makes Google ask for a
   review).
3. **Audience**: choose **External**. While it says **Testing**, only the Google accounts you list under **Test
   users** can sign in (up to 100), so add your players' Gmail addresses there, or press **Publish app**. Asking only
   for email (as this app does) doesn't need Google's verification.
4. **Data access**: nothing to add (`openid` and `email` are always allowed).
5. **Clients** › **Create client** › Application type **Web application**, name it, and under **Authorized redirect
   URIs** add the app's address followed by `/api/auth/google/callback`, exactly, for example
   `https://tablet.yourdomain.com/api/auth/google/callback`. Leave **Authorized JavaScript origins** empty.
   For testing on your own computer, also add `http://localhost:5173/api/auth/google/callback` (the development
   pages) and/or `http://localhost:8000/api/auth/google/callback`.
6. Press **Create**. Copy the **Client ID** and **Client secret** right away: Google shows the secret only once (you
   can make a new one later if it's lost).

Changes in the console can take a few minutes to a few hours to work.

## Give them to the server

On a server that has a domain, run `/opt/dragon-tablet/deploy/linux/go-online.sh`, then choose Update tokens and Google
sign-in keys. It checks them with Google before saving.

Or edit `/etc/dragon-tablet/env` yourself (readable only by root and the app):

```
GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-...
```

then `systemctl restart dragon-tablet`. For the development app on Windows, put the same two lines in
`backend/.env` (git ignores it) and open the app at `http://localhost:5173`, not at an IP address.

The secret is never sent to a browser and never stored in the database. Don't commit it.

## When it doesn't work

The sign-in page explains each failure. The common ones:

- **Google shows "redirect_uri_mismatch"**: the address in step 5 doesn't exactly match `PUBLIC_URL` +
  `/api/auth/google/callback` (check `https`, the port, and no trailing slash).
- **"Access blocked: app not completed verification" / "not a test user"**: the app is in Testing and that Google
  account isn't on the Test users list.
- **"took too long or was started in another browser"**: the Google page was left open over 10 minutes, or the
  sign-in began in one browser (an installed phone app, say) and finished in another. Start again.
- **"Google didn't confirm that email address"**: the Google account uses a non-Gmail, non-Workspace address. Use
  the email sign-in link.
- **The button doesn't appear**: the client ID or secret is missing, or the app was opened at an address Google
  doesn't accept (see above).
