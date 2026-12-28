# dragontablet.com

The project's main page and hosting guide: plain HTML and CSS in `public/`, with no build step, trackers or outside
files. It's separate from the app; every Dragon Tablet server runs on its own.

- `public/index.html`: what the app is, and the download.
- `public/host.html`: how to host a server (`deploy/linux/install.sh` and `go-online.sh`).
- `public/install.sh`: makes `bash <(curl -fsSL https://dragontablet.com/install.sh)` work. It only fetches and runs
  `deploy/linux/install.sh` from this repository (pinned to a release once the first tag exists, see below).
- `public/signin.js`: the Sign in button. It asks for a server's address, checks `/api/join/hello` there and goes on to
  that server's own sign-in. Never let it take an address from the page's link: that would make it an open redirect.
- `public/img/`: screenshots of the sample campaign (never a real one).
- The attribution texts in the footer are copied from `frontend/src/config.ts`. Keep them word for word.

## Releases

New hosts install a release, not the newest commit on `campaign-app` (owner's choice, 2026-12-28), so nothing
pushed reaches a new server until it's released. A release is a git tag named `vYYYY.MM.DD` (add `.2`, `.3` for
more on one day). To cut one:

1. Check that `campaign-app` passes the commands in AGENTS.md (CI green).
2. Tag that commit and push the tag: `git tag v2027.01.15 <commit>` then `git push origin v2027.01.15` (or GitHub ›
   Releases › Draft a new release, target `campaign-app`).
3. Change `release=` in `public/install.sh` to the new tag and push. Cloudflare redeploys the page.

Hosts already installed from a release get it when they run `deploy/linux/update.sh`.

To look at it: `python3 -m http.server -d site/public 8080`, then open http://localhost:8080.

## Hosting

Hosted free on Cloudflare as static files (owner's choice, 2026-12-23). Settings are in `wrangler.jsonc`. Cloudflare
watches this repository and deploys on every push to `campaign-app`:

- Workers & Pages › the `dragontablet` Worker › **Settings › Build**: branch `campaign-app`, root directory `site`, no
  build command, deploy command `npx wrangler deploy`. The Worker's name must match `name` in `wrangler.jsonc`.
  Set the branch yourself: Cloudflare starts with `main`, which holds the old app and no `site/`.
- **Settings › Domains & Routes**: custom domains `dragontablet.com` and `www.dragontablet.com`.

The app isn't hosted there; the owner's own server is separate.
