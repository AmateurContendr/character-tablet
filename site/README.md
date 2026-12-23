# dragontablet.com

The project's main page and hosting guide: plain HTML and CSS in `public/`, with no build step, trackers or outside
files. It's separate from the app; every Dragon Tablet server runs on its own.

- `public/index.html`: what the app is, and the download.
- `public/host.html`: how to host a server (`deploy/linux/install.sh` and `go-online.sh`).
- `public/install.sh`: makes `bash <(curl -fsSL https://dragontablet.com/install.sh)` work. It only fetches and runs
  `deploy/linux/install.sh` from this repository.
- `public/img/`: screenshots of the sample campaign (never a real one).
- The attribution texts in the footer are copied from `frontend/src/config.ts`. Keep them word for word.

To look at it: `python3 -m http.server -d site/public 8080`, then open http://localhost:8080.
