# dragontablet.com

The project's main page and hosting guide: plain HTML and CSS in `public/`, with no build step, trackers or outside
files, plus a small Worker that keeps the list of server names. It's separate from the app; every Dragon Tablet server runs on its own.

- `public/index.html`: what the app is, and the download.
- `public/host.html`: how to host a server (`deploy/linux/install.sh` and `go-online.sh`).
- `public/install.sh`: makes `bash <(curl -fsSL https://dragontablet.com/install.sh)` work. It only fetches and runs
  `deploy/linux/install.sh` from this repository (pinned to a release once the first tag exists, see below).
- `public/signin.js`: the Sign in button. It asks for a server's name (or address), checks `/api/join/hello` there and
  goes on to that server's own sign-in. Never let it take a name or address from the page's link: that would make it an open redirect.
- `public/img/`: screenshots of the sample campaign (never a real one).
- The attribution texts in the footer are copied from `frontend/src/config.ts`. Keep them word for word.

## Server names

`worker/index.js` answers `/api/names` and keeps one small table: a name, its server's address and when it was last
checked. Nobody signs up. A server says which name it wants on its own `/api/join/hello` page (`FRONT_PAGE_NAME`, set
by `go-online.sh`), and the list copies that down when asked to look, so nobody can enter a server that isn't theirs.

- First come, first served. A name is free again when its server drops it or stops being joinable, or when it hasn't
  answered for 30 days after someone else asked for the name.
- Only the name lookup goes through here. Players' browsers then talk to the server directly.
- **To take a name away:** add it to `BLOCKED` in `worker/rules.js` and push. That also stops anyone claiming it.
- Stored in a SQLite Durable Object, which Cloudflare's free plan includes. Past the free plan's daily limits, name
  lookups fail until the next day; typing the full address still works, and nothing is billed.
- Tests: `test/names.test.mjs` (the command is at the top of the file).

## Releases

New hosts install a release, not the newest commit on `campaign-app` (owner's choice, 2026-12-28), so nothing
pushed reaches a new server until it's released. A release is a git tag named `vYYYY.MM.DD` (add `.2`, `.3` for
more on one day). To cut one:

1. Check that `campaign-app` passes the commands in AGENTS.md (CI green).
2. Tag that commit and push the tag: `git tag v2027.01.15 <commit>` then `git push origin v2027.01.15` (or GitHub ›
   Releases › Draft a new release, target `campaign-app`).
3. Change `release=` in `public/install.sh` to the new tag and push. Cloudflare redeploys the page.

Hosts already installed from a release get it when they run `deploy/linux/update.sh`.

To look at it: `python3 -m http.server -d site/public 8080`, then open http://localhost:8080. With names working:
`npx wrangler dev` in `site/`.

## Hosting

Hosted on Cloudflare's free plan (owner's choice, 2026-12-23). Settings are in `wrangler.jsonc`. Cloudflare
watches this repository and deploys on every push to `campaign-app`:

- Workers & Pages › the `dragontablet` Worker › **Settings › Build**: branch `campaign-app`, root directory `site`, no
  build command, deploy command `npx wrangler deploy`. The Worker's name must match `name` in `wrangler.jsonc`.
  Set the branch yourself: Cloudflare starts with `main`, which holds the old app and no `site/`.
- **Settings › Domains & Routes**: custom domains `dragontablet.com` and `www.dragontablet.com`.

The app isn't hosted there; the owner's own server is separate.
