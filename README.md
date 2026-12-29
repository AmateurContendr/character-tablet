# Dragon Tablet: campaign manager (first draft)

A mobile-first campaign manager for a DM and their players: party roster, NPC library and generator, maps with
pins, money and loot with a full ledger, and a combat tracker. **Works with the 2024 SRD rules (SRD 5.2.1).**
Unofficial fan tool. Not affiliated with Wizards of the Coast.

```
backend/   Python 3.12 + FastAPI + SQLAlchemy (SQLite). All game objects and rules live here.
frontend/  React + TypeScript + Vite, responsive PWA. Talks to the back end over REST.
site/      The dragontablet.com main page and hosting guide (plain HTML, separate from the app).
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
npm install          # also after every pull: new versions can add packages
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

Open `http://<server>:8000` on any phone or computer on the same network. Everyone signs in with a magic link
(see below). Set `PUBLIC_URL` and SMTP before exposing it beyond your own network.

Hosting it on a home server (a Linux box or a Proxmox container): [docs/home-server-linux.md](docs/home-server-linux.md)
walks through it step by step, and `deploy/linux/install.sh` sets it up as a service with nightly backups. Give it a
domain of yours and it also puts the server on the internet (`deploy/linux/go-online.sh`). See also
[docs/self-hosting.md](docs/self-hosting.md) for how data is protected against
power loss, nightly backups (`uv run python -m app.backup <folder>`), and how much disk it needs.

### Windows: one-click start

Double-click `start-app.bat` in the repo root. If uv or Node.js is missing, it installs them first with winget
(`deploy/windows/get-tools.bat`); choose Yes if Windows asks for permission. It starts the back end and front end as two tabs in one Windows
Terminal window (two separate windows if Windows Terminal isn't installed), loads the sample campaign if it isn't
there yet, and opens http://localhost:5173 once both answer (a few minutes the first time). Close the window to stop the app. For a desktop icon, right-click `start-app.bat` → **Show more options** → **Send to → Desktop (create
shortcut)**.

## Signing in (magic links, no passwords)

Enter your **email or user name** on the sign-in screen and open the link you're sent (it always goes to the
account's email). Links work once and expire after 15 minutes; with **Remember me** ticked (the default)
you stay signed in for 90 days, without it until the browser closes (24 hours at most).

**Creating an account:** enter an email that has no account yet. The screen says so and switches to **Create your
account**, and the link you get is a create-account link. Opening it signs you in part way: before anything else you
choose a **user name** (2–24 letters, digits, dots, dashes or underscores; not case-sensitive). If nobody has it, it
becomes yours and the account is created. From then on, the email or the user name signs you in. Anyone who already
used the app before user names existed is asked to pick one the next time they open it.

- **No email set up (default):** the link is printed in the back-end console (the "Back end" tab when you use
  `start-app.bat`). Copy it into the browser. Fine for running the app at home.
- **Real email:** create `backend/.env` (copy `backend/.env.example`) and fill in `SMTP_HOST`, `SMTP_PORT`,
  `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM` and `SMTP_SECURITY` (`starttls`, `ssl` or `none`). Set `PUBLIC_URL` to the address players open (for example
  `http://192.168.1.20:8000`), so links in emails point at the right machine. `backend/.env` is gitignored.
- **Account settings** (sidebar, under your name): change your user name, or your **email**. A new email takes
  effect only when you open the confirmation link sent to it; the old address gets a note that it changed.
- **Locked out?** Two ways back into a campaign you ran:
  1. **DM recovery key**: in Account settings, select a campaign and press **Make a recovery key** and keep it somewhere safe (it's shown
     once). If you lose your email, create a new account and enter the key under Account settings › **Recover a
     campaign as DM**. Each key works once; making a new one cancels the old one.
  2. The person running the server: `cd backend && uv run python -m app.recover` lists campaigns and their DMs;
     `uv run python -m app.recover <campaign id> <email>` makes that email the DM. Either way, the old DM becomes a Co-DM.
  For 1, an Admin has to let the new account create campaigns first.
- **Deleting accounts.** Account settings › **Delete my account** signs the account out everywhere and keeps it for
  10 days; signing in again during that time keeps it, after that it is deleted. The person running the server can
  delete any account at once: double-click **manage-accounts.bat** (Windows), or `cd backend && uv run python -m
  app.accounts`. It lists every account and asks which to change or delete. Either way, campaigns it runs with no
  Co-DM are deleted with it; campaigns with a Co-DM stay, and its characters stay with their DM.
- With `ALLOW_SIGNUPS=false`, a valid campaign invitation can still let someone create an account.
- **Admins.** Whoever creates or imports a campaign is its DM, and an **Admin** chooses which accounts can do that, under
  Account settings › **Admin**. Admins are added only on the server: double-click **manage-accounts.bat** (Windows), or
  `cd backend && uv run python -m app.accounts admin <email>`. Accounts that ran a campaign before this existed can
  create campaigns.
- **DM and Co-DMs.** Each campaign has one DM, who can make anyone in it a **Co-DM**. Co-DMs manage the campaign with
  the DM and add or remove players. Only the DM can add or remove Co-DMs, delete the campaign or make its recovery key.
  If the DM's account is deleted, the Co-DM who joined first becomes the DM.
- Existing campaigns that have no DM yet (such as the sample campaign) go to the first Admin.
- Under **Campaigns**, **Set Active** changes the campaign used by the menus. **View** opens a read-only
  summary without changing that selection. **Manage** opens the DM settings.
- Under **Manage → Players**, use **Add player** for an email or friend invitation. **Create invite link**
  makes a reusable player link for the group. Copy it before leaving the page. It expires after 14 days.
  Resetting or revoking the link stops new joins through that link. Existing members keep their access.
- Guests sign in or create an account, then confirm the join. Use **Modify player** to assign a character
  or make them a Co-DM. The DM and Co-DMs can see and edit the entire campaign.
- **Content → Demo campaign pack** creates a separate copy of The Gullwater Reach with three demo players.

## Importing a campaign

**Campaign Library → Create New Campaign → Import a campaign** (or Account settings › Import & export) creates a
campaign from a `.tablet` file (an export, maps included) or one hand-written JSON file: locations, players, NPCs, items and
a session log. You become its DM. The format is in `docs/campaign-import.md`. Imported characters start with
default ability scores and level 1, so fill those in from the character editor.

## Content packs: your own rules, kept private

The bundled data is the SRD 5.2.1 only, including its 331 creatures. Creatures beyond the SRD go in a private
creature pack: write their stat blocks as a JSON list (format in `content-packs.example/README.md`), then

```
cd backend && uv run python scripts/creature_pack.py my-creatures.json ../my-creatures.tabletpack --name "My creatures"
```

and upload it from Home › Content. Stat blocks the app already has built in are left out, so nothing shows
twice.

To add spells, weapons, items and creatures you own, put JSON files in
`backend/var/packs/` (gitignored, never committed or published), then press **Reload packs** in the Compendium or
restart the back end. DMs can also import a `.tabletpack` file (or a pack JSON) in Account settings › Import & export,
which saves it there for you (a pack with the same name replaces it). A `.tabletpack` can also carry item pictures,
creature portraits, maps, shard trackers, factions and commission menus, which a DM adds to a campaign from that
campaign's own pages. The format, with a working example, is in `content-packs.example/`. Pack content shows a
"User-created" badge and can be added to characters like SRD items. Broken files are listed in the Compendium
instead of stopping the app. Don't commit pack files to a public fork: they are your own copies of content you own.

## Using it

- **Side menu** › **Campaign**: the campaign you're in (its name opens **Campaign settings** for DMs) and the
  **Campaign Library**, where you see every campaign and switch between them; its **Create New Campaign** button (top right) opens the page to create or import one. Sign out is in Account settings.
- **Which view you get comes from your sign-in.** A campaign can have several DMs (add them under Campaign settings, from the
  side menu). DMs get the **DM view**. Players only ever get the **Player view** of their own character. A DM
  can see exactly what one player sees: on the home page (Campaign Library), press **View as a player…**, pick the
  player and press **Open player view**. **Back to DM view** in the header returns.
- **View badge** (top left of the header): **DM view** or **Player view**, always visible.
- **Top menu** (across the full width of the page; scrolls sideways on phones):
  - DM view: Notes · Party · Current Location · Map · Compendium.
  - Player view: Player (Character sheet and inventory) · Location (incl. Map) · Combat · Notes · Library.
  - Pages inside a section are tabs under the menu: Party › Overview, Party inventory, each character; Current
    Location › Overview, NPCs, Points of interest; Inventory › All items, Shared items, Personal items.
- **Side menu** (desktop): only "Signed in as" and **Account settings**. **Collapse** shrinks it to an icon; the
  choice is remembered on that device.
- **Notes**: tabs.
  - DM: **Notes**, **Lore**, **Player notes** (every player's notes, backstory and notes on NPCs, read only),
    **Bookmarks**.
  - Player: **Notes** (with a **Share** button to share them with some or all other players), **Shared notes**
    (notes others shared with you), **Lore**, **Bookmarks**.
- **Lore documents** (DM › Notes › Lore): a title, a short description and the body, in a handwriting or old-print
  font on a parchment, paper, stone, wood, leather or night-sky background, with a live preview. **Share** picks
  which players get it; it then shows in their Lore tab.
- **Notifications** (the bell, top right): a count of unread ones, and the log when opened. You're told when you're
  added to a campaign, when something is shared with you (notes, lore, an item, a revealed place or NPC), when
  coins or items arrive in your inventory, and when the DM raises your level. Damage and healing don't notify (they
  show on the sheet). The bell checks every 30 seconds.
- **Account settings › Appearance**: **Dark mode** and seven color themes (Parchment, Forest, Ocean, Ember, Rose,
  Slate, Gold). Saved on the device.
- **Current location**: the DM picks where the party is (DM view › Current location). Players see it, its revealed
  NPCs and its revealed places (points of interest: the locations inside it) once the DM reveals it.
- **Shared items**: a player marks one of their own items **Share**. The whole party then sees it (with who holds
  it) under Shared items, but it stays in the holder's inventory and only they or the DM can move it.
- **Notes**: player notes are written by the player and readable by the DM, not by other players. Each character
  also has **DM notes** (DM view › Party › the character) that players never see.
- **Compendium**: browse SRD spells (level, school, class, concentration, ritual), weapons (category,
  property, mastery) creatures (CR range, type, size) with full stat blocks potions (rarity) and conditions, plus anything in your content
  packs. DMs can add a creature to a campaign as an NPC straight from its stat block.
- **NPCs** (Current Location › NPCs): a table of every NPC in the campaign with a search box, **Sort by** name or
  challenge rating, and filters for species, gender, alignment, role and class. Open an NPC to see two cards:
  **Combat** (AC, HP, Speed, CR, saves and the full stat block) and **Roleplay** (disposition, in-scene, voice,
  mannerisms, personality, goals, secrets). **Create NPC** opens a separate page with the NPC generator, SRD stat
  blocks and a blank NPC.
- **Bookmarks**: press the star next to any spell, weapon, creature, potion or condition in the Compendium. Bookmarks
  belong to your account and are listed, opening in place, in the **Bookmarks** tab of Notes.
- **Premade characters** (Party › **Add a premade character**): 36 original level-1 characters, three per SRD class,
  with light nods to public-domain stories and internet culture. Scores use the SRD Standard Array; skills, hit
  points, unarmored AC and Speed follow the SRD for their class, species and background.
- **Files and Import & export**: Dragon Tablet has one file type per kind: **`.tablet`** (one campaign, maps
  included), **`.tabletbackup`** (Export my data: every campaign you run and your characters) and **`.tabletpack`**
  (a private content pack with its pictures, maps, trackers, factions and commission menus). Account settings ›
  **Import & export** is the one place files come in: **Import a file** works out which kind it is from what's
  inside (older `.json` and `.zip` exports work too), and the exports are there as well. Create New Campaign can
  also **Import a campaign** (`.tablet`, or a hand-written file: `docs/campaign-import.md`). Maps, trackers,
  factions and commission menus are then added to a campaign from a content pack, on that campaign's own pages.
- **Combat** (top menu): the **current encounter** (initiative, HP, conditions, a live log), planned encounters,
  and the **encounter history**: every ended encounter with when it ran, its rounds, a log (damage, healing, who
  dropped, conditions, rounds) and how everyone stood at the end. **Run again** restarts one. Players get their own
  Combat page with the encounters they fought in; their log leaves out NPC hit points, damage numbers and creatures
  hidden from them.
- **Compendium › Items**: every SRD item, split into **Mundane** (the SRD equipment list), **Wondrous** and **Other
  magic item**, with category, rarity and source filters; bookmarkable like the rest.
- **Map**: **Add map** takes a map pack (`.zip`, format below), a single image, an image address, or the
  original sample map. Pan and zoom (drag, pinch, wheel, buttons), pins drawn by type (home, shop, inn, tavern,
  shrine, farm, civic, landmark, exit), labels on or off, switch between a map's images. Add, move, rename and
  delete pins; choose whether players see each map and each pin (new maps start hidden). Map settings ›
  **Download map pack** exports one map. Map images are cached for offline use (cleared on sign-out).
- **Side menu** (Menu button on phones): signed-in user, the current campaign (opens Campaign settings), the
  **Campaign Library** (every campaign), Account settings.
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
| Maps | `POST /campaigns/{cid}/maps/import` (multipart `file` = map pack ZIP or image, or `url`), `POST /campaigns/{cid}/maps/sample`, `GET /maps/{id}/image?key=`, `POST /maps/{id}/image?key=`, `DELETE /maps/{id}/images/{key}`, `GET /maps/{id}/pack` |
| Your data | `GET /account/export` (`.tabletbackup`), `POST /account/import-file` (any Dragon Tablet file), `POST /account/import-campaign` (`.tablet` only), `POST /account/import` (backup only) |
| Encounter history | `GET /encounters/{id}/events`; player: `/campaigns/{cid}/as-player/{pid}/combat` (with `history`), `…/encounters/{eid}/events` |
| Player notes (DM) | `GET /campaigns/{cid}/player-notes` |
| Lore | `GET·POST /campaigns/{cid}/lore`, `PATCH·DELETE /campaigns/{cid}/lore/{lid}`, `PUT /campaigns/{cid}/lore/{lid}/share`; player: `/campaigns/{cid}/as-player/{pid}/lore` |
| Note sharing | `GET·PUT /campaigns/{cid}/as-player/{pid}/notes/sharing`, `GET …/notes/shared-with-me` |
| Notifications | `GET /notifications`, `POST /notifications/read-all`, `DELETE /notifications/{id}` |
| Player views | `/campaigns/{cid}/as-player/{pid}/sheet · party · npcs · combat · maps` and quick actions |
| Sign-in | `GET /auth/config · me`, `POST /auth/request-link · verify · logout · username · change-email · recover-campaign`, `GET /auth/username-available`, `PATCH /auth/me`, `/campaigns/{cid}/members`, `/campaigns/{cid}/recovery-key` |
| Compendium | `GET /compendium/filters · spells(/{key}) · weapons(/{key}) · creatures(/{key}) · items(/{key}) · potions(/{key}) · conditions(/{key}) · packs`, `GET·POST /compendium/bookmarks`, `DELETE /compendium/bookmarks/{kind}/{key}`, `POST /compendium/packs · packs/reload`, `DELETE /compendium/packs/{key}` (removes it from your account) |
| Characters | `GET·POST /characters`, `GET·PUT·DELETE /characters/{id}`, `POST /characters/from-premade · from-player`, `POST /characters/{id}/bring · save-back`, `GET·PUT /campaigns/{cid}/packs` |
| Import and export | `POST /campaigns/import`, `GET /campaigns/{cid}/export` (JSON, format in `docs/campaign-import.md`), `GET /campaigns/{cid}/file` (`.tablet`) |
| From a content pack | `POST /campaigns/{cid}/maps/from-pack`, `POST /campaigns/{cid}/factions/from-pack`, `POST /campaigns/{cid}/addons/shard-tracker/from-pack`, `PUT /campaigns/{cid}/addons/item-commission/menu/from-pack` (body `{pack, index}`); `GET /compendium/packs/{key}/file` (`.tabletpack`), `GET /compendium/packs/{key}/files/{path}` (a picture); `GET /npcs/{id}/portrait` |
| Premades | `GET /premades`, `POST /campaigns/{cid}/players/premade` |
| SRD reference | `/srd/meta · conditions · classes · skills · races · alignments · statblocks · items · spells` |

## Content and licensing

- Game content is **only** the SRD 5.2.1, fetched from the Open5e API v2 (document `srd-2024`) by
  `backend/scripts/snapshot_srd.py` and committed under `backend/app/srd/data/`. Two rules missing from that copy
  (coin exchange rates, concentration) come from the SRD 5.1 (document `srd-2014`), stored separately in
  `srd51_supplement.json`. The app never calls Open5e at runtime. Every rule number the code uses is parsed from
  the snapshot and cites its SRD entry.
- Content packs in `backend/var/packs/` are private user-created data and are never part of the repo.
- NPC generator tables (`backend/app/data/npc_tables/*.json`) are original text written for this project and are
  meant to be edited.
- Code: AGPL-3.0 (`LICENSE`). SRD content: CC-BY-4.0.

This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC,
available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0
International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.

This work includes material taken from the System Reference Document 5.1 ("SRD 5.1") by Wizards of the Coast LLC
and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the
Creative Commons Attribution 4.0 International License available at
https://creativecommons.org/licenses/by/4.0/legalcode.

See `PLAN.md`, `DECISIONS.md`, `KNOWN_LIMITATIONS.md` and `CREDITS.md`.

## Map packs (`map-pack/1`)

A map pack is a ZIP with `manifest.json`, the images it names, and optionally a `README.txt` (ignored):

```json
{
  "schema": "map-pack/1", "id": "thistle-vale", "name": "Thistle Vale", "aspectRatio": 2.0,
  "images": { "base": { "file": "vale.png", "width": 1600, "height": 800, "role": "unlabeled" },
              "labeled": { "file": "vale-labeled.png", "width": 800, "height": 400, "role": "labeled" } },
  "markers": [ { "id": "mill", "label": "Old Pennyroyal Mill", "type": "farm", "x": 0.25, "y": 0.5, "confidence": "high" } ]
}
```

`base` is the image shown first. Marker `x`/`y` are fractions (0 to 1) of the image width and height from the top
left, so they fit every image in the pack. `type` is one of home, shop, inn, tavern, shrine, farm, civic,
landmark, exit; `confidence` (high/medium/low) is informational. Exports add `revealed`, `isDefault` and
`location` (a location name) so a re-import restores visibility and links. Limits: 80 MB per ZIP, 25 MB and
20,000 px per image, 8 images and 2,000 markers per pack; entry names with `..`, absolute paths, drive letters or
backslashes are refused.

**Maps are your own data, not app content.** The app ships no third-party maps, only an original placeholder
sample. Map packs and exports may contain copyrighted artwork: keep them for personal use, and never commit them
(`.gitignore` covers `*.mappack`, `*map-pack*.zip`, exports and the uploads folder).
