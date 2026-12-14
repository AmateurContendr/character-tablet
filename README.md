# Character Tablet: campaign manager (first draft)

A mobile-first campaign manager for a DM and their players: party roster, NPC library and generator, maps with
pins, money and loot with a full ledger, and a combat tracker. **Works with the 2014 SRD rules (SRD 5.1).**
Unofficial fan tool. Not affiliated with Wizards of the Coast.

```
backend/   Python 3.12 + FastAPI + SQLAlchemy (SQLite). All game objects and rules live here.
frontend/  React + TypeScript + Vite, responsive PWA. Talks to the back end over REST.
```

## Requirements

- Python 3.12 and [uv](https://docs.astral.sh/uv/)
- Node.js 22+ and npm

## Back end

```bash
cd backend
uv sync                                  # create .venv and install pinned dependencies
uv run python -m app.seed                # load the sample campaign (add --reset to start over)
uv run uvicorn app.main:app --reload     # http://127.0.0.1:8000 · API docs at /docs
uv run pytest                            # unit + API tests
uv run ruff check app tests scripts      # lint
```

Data lives in `backend/var/` (SQLite database `campaign.db` and uploaded map images in `uploads/`). Set
`CAMPAIGN_DATA_DIR` to put it elsewhere, or `CAMPAIGN_DB_URL` for another SQLAlchemy URL.

## Front end

```bash
cd frontend
npm install
npm run dev          # http://localhost:5173, proxies /api to the back end on :8000
npm run typecheck && npm run lint && npm test
npm run build        # static build in frontend/dist
npm run e2e          # Playwright smoke tests at phone and desktop sizes (starts its own seeded back end)
```

### One process in production

After `npm run build`, the back end serves `frontend/dist` itself, so the whole app runs from one command:

```bash
cd backend && uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Open `http://<server>:8000` on any phone or computer on the same network. There are **no logins** in this
draft: anyone who can reach the server can open every view, so don't expose it to the internet.

### Windows: one-click start

Double-click `start-app.bat` in the repo root. It starts the back end and front end as two tabs in one Windows
Terminal window (two separate windows if Windows Terminal isn't installed), loads the sample campaign if it isn't
there yet, and opens http://localhost:5173. Close the window to stop the app. For a desktop icon, right-click `start-app.bat` → **Show more options** → **Send to → Desktop (create
shortcut)**.

## Using it

- **Campaigns** page: open a campaign as the DM or as one of its players.
- **Viewing as** switcher (top bar): flip between the DM and any player.
- **DM · Campaign**: party, NPC library (search + tags), NPC generator, map (upload an image, drop pins, select a
  pin for location details, items and NPCs there, sub-maps), party fund and loot log, campaign notes, currencies.
- **DM · Combat**: every PC's HP, AC, passive Perception and spell save DC; initiative mixing PCs and NPCs; quick
  damage, healing and temp HP; conditions; concentration (the save DC is shown after damage); NPC stat blocks inline;
  "Players see" toggle per combatant.
- **DM · Roleplay**: active NPCs with the roleplay block first and the description beside it, quick NPC generator,
  party passive Perception and Insight, award money, settle trades.
- **Player · Combat**: own HP, AC, conditions, spell slots and attacks; the initiative order shows only what the DM
  reveals; quick self actions.
- **Player · Character**: full sheet, wallet with transaction history, inventory, personal notes on NPCs met.
  Players never receive DM secrets: those fields are left out on the server, not hidden in the browser.

## API overview

All routes are under `/api`; interactive docs at `/docs`.

| Area | Endpoints |
|---|---|
| CRUD | `campaigns`, `currencies`, `locations`, `maps` (+ `POST /maps/{id}/image`), `pins`, `players`, `npcs`, `creatures`, `containers`, `items` (+ `items/from-srd`), `transactions`, `encounters`, `participants`, `loot-log` |
| Combat | `POST /creatures/{id}/damage · heal · temp-hp · conditions · concentration`, `POST /players/{id}/slots · pact-slots · long-rest`, `POST /encounters/{id}/start · next · prev · end` |
| Money | `POST /campaigns/{id}/money/transfer · exchange · split · trade`, `POST /items/{id}/move`, `GET /campaigns/{id}/convert`, `GET /campaigns/{id}/holders/{ref}` |
| NPC generator | `GET /npcgen/options`, `POST /npcgen/generate · reroll`, `POST /campaigns/{id}/npcgen/save` |
| Player views | `/campaigns/{cid}/as-player/{pid}/sheet · party · npcs · combat · maps` and quick actions |
| SRD reference | `/srd/meta · conditions · classes · skills · races · alignments · statblocks · items · spells` |

## Content and licensing

- Game content is **only** the SRD 5.1, fetched from the Open5e API v2 (document `srd-2014`) by
  `backend/scripts/snapshot_srd.py` and committed under `backend/app/srd/data/`. The app never calls Open5e at
  runtime. Every rule number the code uses is parsed from that snapshot and cites its SRD entry.
- NPC generator tables (`backend/app/data/npc_tables/*.json`) are original text written for this project and are
  meant to be edited.
- Code: AGPL-3.0 (`LICENSE`). SRD content: CC-BY-4.0.

This work includes material taken from the System Reference Document 5.1 ("SRD 5.1") by Wizards of the Coast LLC
and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the
Creative Commons Attribution 4.0 International License available at
https://creativecommons.org/licenses/by/4.0/legalcode.

See `PLAN.md`, `DECISIONS.md`, `KNOWN_LIMITATIONS.md` and `CREDITS.md`.
