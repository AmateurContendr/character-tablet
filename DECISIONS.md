# Decisions

## Campaign manager draft

- **Defaults taken from the brief**: TypeScript, SQLite via SQLAlchemy, responsive PWA, 2014 SRD, no logins
  (role switcher). Later changed: 2024 SRD and magic-link sign-in (see below). The app keeps its name, "Character Tablet".
- **(Superseded) SRD 5.1 via Open5e `srd-2014`.** The snapshot script filters by each entry's own document key and checks the
  document's publisher and licence before writing.
- **Rules are parsed, not typed.** `catalog.py` extracts numbers from SRD text with regexes and fails at import if
  the text changes shape, so a wrong number can't creep in silently.
- **Full-caster spell slots come from the SRD multiclass table.** The Open5e copy of the bard, cleric, druid,
  sorcerer and wizard "2nd" slot columns is missing the class-level-3 row (it appears as a second level-4 row).
  The SRD's own "Multiclass Spellcaster: Spell Slots per Spell Level" table gives identical values level-for-level
  for a single full caster, so it's used for those five classes; a test cross-checks every other cell.
- **"Half the damage" rounds down** for the concentration DC, following the SRD's general rounding statement in
  Ability Scores and Modifiers.
- **Single-table inheritance** for Creature → Player / NPC: one `creatures` table, `kind` column.
- **Money**: currencies have an integer value in copper (≥ 1). Wallets and container purses are `CoinBalance`
  rows. Every movement writes a `Transaction`; multi-part operations (trades, change-making) share a `group_id`.
  Making change uses the standard coins but **not electrum** unless the purse already holds some (table habit).
  Custom currencies can be marked non-convertible (e.g. guild tokens).
- **NPC stat blocks** copy SRD creature numbers, then store proficiencies inferred from the bonuses so every
  derived number is recomputed. All 21 humanoid NPC stat blocks reproduce exactly (tested).
- **NPC generator**: race-keyed original tables in JSON, reloaded each request. Locks: race, class, gender, role,
  alignment, disposition, CR. Rerolling race or gender also refreshes the name (and race refreshes appearance);
  rerolling role or CR refreshes the stat block. Alignment choices respect the stat block's alignment entry
  (e.g. "any non-good alignment"). Race sets walking speed from the SRD race entry.
- **Player secrecy is enforced server-side**: player endpoints serialize whitelisted fields only.
  Hidden combatants are omitted; when it's a hidden creature's turn, players see "Someone you can't see is acting".
- **Map pins** store x/y as fractions of the image, so they survive resizing. Uploads accept only PNG, JPEG, GIF
  and WebP, checked by magic bytes (no SVG, to avoid script injection), max 15 MB.
- **Front end** uses a tiny fetch + invalidate layer instead of a state library; every mutation refetches. Player
  combat polls every 4 s.
- **GitHub Pages deploy removed** (the app needs its back end); replaced with a CI workflow.
- The earlier offline-only 2024 character sheet remains on `main`; this draft lives on `campaign-app`.

## 2024 SRD, sign-in and compendium

- **SRD 5.2.1 via Open5e `srd-2024`.** The user asked for the 2024 rules. Open5e's copy lacks the Rules Glossary
  and the Coins table, so `srd_coins_exchange-rates` and `srd_spellcasting_duration` are fetched from `srd-2014`
  into a separate supplement file, and both attributions are shown. Old `srd_` keys in existing databases are
  rewritten to `srd-2024_` keys at startup (`app/migrate.py`).
- **Spell slots come from each class's own table again**: the 2024 data has no missing rows, and a test checks the
  full casters against the multiclass table.
- **Magic links, no passwords.** Tokens are 32 random bytes, stored as SHA-256, single use, 15 minutes; a
  30-day HttpOnly SameSite=Lax cookie holds the session. Unsafe requests need an `X-Character-Tablet` header
  (a CSRF guard browsers can't add cross-site without CORS). Links are built from `PUBLIC_URL`, or from the
  request's Origin only if it is localhost or a private address, so a forged Origin can't send a link elsewhere.
  Without SMTP the link goes to the console, which keeps home use free of setup.
- **Per-campaign memberships** (dm / player + character). Guards are router-level dependencies that resolve the
  campaign from the URL, so new routes are protected by default. Non-members get 404, not 403.
- **Existing campaigns are claimed by the first sign-in**, so upgrading doesn't lock the owner out.
- **Content packs are files, not database rows**: easy to keep private, back up, and share with a friend you trust,
  and they never mix with the SRD snapshot. They are validated strictly and labelled "User-created".
- **Pack creatures use the Open5e creature shape**: `app/content/packs.py` converts them, so the compendium, the
  NPC picker and `npcs/from-statblock` treat SRD and pack stat blocks alike. Pack authors type the printed bonuses;
  the app derives ability modifiers and passive Perception, and fills missing saves/skills with the modifier.
- **Compendium stat block numbers** are taken from the snapshot as printed (AC, HP, saves, XP, passive Perception);
  modifiers come from `rules.modifiers` and the proficiency bonus from the CR table read back from the stat blocks.

## Look and feel (2026-12-14)
- **Palette**: charcoal chrome (sidebar and top bar), warm off-white page, white cards, purple accent for buttons,
  active nav, links and the rule under page and section headings. Original colors, chosen by the owner as a
  palette direction only; no other site's logo, fonts, icons or layout. Contrast (WCAG AA, checked): ink on page
  15.2:1, soft ink on page 7.2:1, white on purple 7.6:1, purple on page 6.9:1, field outlines on cards 3.7:1,
  chrome text 13:1. The dark "Candlelit" theme uses the same scheme with a light purple accent (7.8:1).

## Campaign import and the campaign menu

- **Import is one JSON file, all or nothing.** Entries reuse the API's own request models, so an import accepts
  exactly what the editors accept, and a typo in a field name is rejected instead of silently dropped. Locations
  and owners are referenced by name, because that's how a DM writes notes.
- **Item owners can be inferred** from "Gift to X" / "Owner: X" in the description, but only when X is a
  character in the same file. Otherwise the item goes to the party fund, where the DM can hand it out.
- **Imported campaigns never enter the repository.** Tests use original placeholder data only.
- **The campaign you're in is remembered per browser** (localStorage), so the Compendium and About keep the
  campaign's navigation and the menu still shows where you are.
- **The view badge sits in the header on every campaign page**, colored differently for DM (accent) and Player
  (indigo), so the view never depends on reading the URL or the sidebar.
- **Sidebar layout chosen by the owner** (two trees, one per view; see README › Using it). Each sidebar entry is
  its own page (`/c/:cid/dm/...`, `/c/:cid/p/:pid/...`). Combat, Roleplay and Settings sit under "More" so no
  page was dropped. Phones get a bottom bar plus a Menu drawer with the full tree.
- **The view follows the sign-in**: the header view switcher was removed. DMs (one or more per campaign) open
  a player's view only from the home page ("View as a player…" → pick a player); the API already let DMs read
  player views and blocks players from anyone else's.
- **Defaults chosen for the new sections**: points of interest = revealed locations inside the current location;
  shared items = a per-item flag the holder (or DM) sets, visible to the party but movable only by the holder or
  DM, and never shown from a hidden container; player notes = readable by the DM, not other players; the DM sets
  the current location (`campaigns.current_location_id`).
- **Player `notes` are player-visible**, so imported character notes go to the new DM-only `dm_notes` field
  (anything written for the DM stays hidden). `dm_notes` is removed from every player-view response.
- **Small automatic schema upgrade** (`app/migrate.py::add_missing_columns`): on start-up, columns the models
  have but an existing SQLite table lacks are added with their defaults, so existing databases keep working.
- **User names (owner's spec)**: an account is created only when its owner picks a free user name after opening a
  create-account link; until then the session can reach `/api/auth/*` only. Sign-in accepts the email or the user
  name; the link always goes to the email. User names are unique ignoring letter case (`users.username_key`
  with a unique index). Trade-off, accepted by the owner: the sign-in form now tells whether an email or user
  name has an account (it used to give the same answer either way). Rate limits on links still apply.
- **Campaign settings page** holds the campaign name and description, DMs and players by user name, access
  (by user name or email) and currencies. The DM notes page keeps only the DM notes.
- **Email change is confirmed by the new address**: the link (a login token carrying `new_email`) is sent there,
  and opening it moves the account and signs in. The old address is told afterwards. An address that belongs to
  another account is refused; one that only has a pending invitation is merged in (its campaign access moves over).
- **Lockout recovery is per campaign**: a DM recovery key (24 hex digits, shown once, stored as a SHA-256 hash in
  its own table so it can never appear in campaign data). Entering it from any signed-in account makes that
  account a DM and uses the key up. Co-DMs and a server-side command (`python -m app.recover`) are the other
  ways back. There is no account-level recovery: the account itself is only the email.
- **Horizontal menu for the DM** (owner's spec): Notes, Party, Current Location, Map, Compendium. Combat and
  Roleplay are no longer menu sections: each NPC shows a **Combat** card and a **Roleplay** card instead. The old
  initiative tracker (`/dm/combat`) and scene page (`/dm/roleplay`) still exist at their addresses but are no
  longer linked, pending the owner's call on removing them.
- **NPC table**: filtering and sorting happen in the browser on the full NPC list (a campaign has dozens of NPCs,
  not thousands). CR sorting parses "1/2" style values only to order rows; no rule uses it.
- **Premade characters** are original writing (`app/premades.py`); every number comes from the SRD snapshot via new
  catalog parsers (class skill lists, background skills, Standard Array, level-1 HP, unarmored AC, species
  Speed). Pop-culture nods stay with public-domain works, memes and tropes; no trademarked characters or real
  people.
- **Export uses the import format** (plus `format`, coins, currencies, current location, item locations), so one
  file format covers backups, moving servers and hand-written campaigns. Tests check an export imports back
  identically.
- **Top bar and sidebar don't repeat each other** (owner's request): in the DM view the horizontal menu spans the
  full page width above the sidebar, and the sidebar lists only sub-pages (under plain group labels) and settings.
- **Compendium bookmarks belong to the account**, not a campaign, because the compendium itself isn't per campaign.
  They show in a Bookmarks tab on Notes. A DM previewing a player's view sees their own bookmarks there, not the
  player's. The entry name is copied into the bookmark so the list still reads if a content pack is removed.
- **All navigation is in the top menu** (owner's request): sections across the top, the pages inside a section as
  tabs under it. The side menu only holds the account and collapses (remembered per device). Campaign settings and
  Sign out moved to the campaign menu; Sign out is also on Account settings. The phone bottom bar is gone.
- **Themes**: dark mode is a switch, separate from the color theme (`data-mode` and `data-palette` on `<html>`), so
  all seven color themes work in both modes. Every one of the 14 color sets was checked for WCAG AA: text, accent and
  status colors at 4.5:1 on card and page backgrounds, accent-on-accent-ink, header text, and 3:1 for field
  outlines. Saved per device in localStorage (applied before first paint), not on the account.
- **DM sees all player notes** in Notes › Player notes, read only, from one endpoint
  (`/campaigns/{cid}/player-notes`): each player's notes, backstory and their notes on NPCs.
- **Notifications come from the data, not from each screen.** Every coin or item movement already writes a
  `Transaction`, so a SQLAlchemy `before_flush` hook (`services/notify.py`) turns new transactions that land with a
  player character (from anyone else) into one notification per player. Moves within your own inventory and items in
  containers hidden from players don't notify. Invites, level-ups (DM raises the level), reveals of places and NPCs,
  shared items, shared notes and shared lore notify from their routes. Damage and healing never notify. Notifications
  belong to an account, are only readable by it, and the bell polls every 30 seconds (no push or email).
- **Lore documents** belong to the campaign and are shared per player (a list of player ids). Players get them
  from a whitelisted view that never shows who else has them. Fonts are bundled locally (Caveat, Dancing Script,
  Homemade Apple, Kalam, Patrick Hand, IM Fell English; OFL-1.1 / Apache-2.0, credited on the About page).
  Backgrounds are CSS gradients with a fixed text color each, checked for AA against every color in the texture.
- **Shared notes are live**: sharing gives the chosen players read access to your Notes text as it is now and as
  you change it, not a copy. Backstory stays private to you and the DM.
- **Map packs are user data** (owner's spec): stored per campaign in the uploads folder (`backend/var/uploads/
  campaign_<id>/`), never in the source tree or bundle. The schema stayed additive: `maps` gained `images` (JSON by
  key), `pack_id`, `revealed`, `is_default`; `pins` gained `type`, `confidence`, `marker_id`, `revealed`. NULL
  visibility means "visible", so maps and pins made before this keep showing to players; new maps start hidden.
- **ZIPs are read defensively**: every entry name is checked (no `..`, absolute paths, drive letters,
  backslashes), sizes are checked in the header and again while reading, a high compression ratio is refused, and
  only the files the manifest names are read. Images are sniffed from their bytes and measured from their headers
  (no image library needed).
- **Image addresses are fetched on the server** so the map is stored and works offline (no hotlinking): http(s)
  only, the host must resolve to public addresses only, the connection goes to the checked address (no DNS
  rebinding), redirects are re-checked, size and time are capped.
- **Pins keep their screen size when zooming**; their positions follow the zoom. Pins are positioned from
  fractions of the image, so they line up on every image of a map.
- **"Default map"**: a campaign can mark one map as the default (opens first). The only map the app ships is the
  original Gullwater Reach drawing, offered as "Use the sample map"; no third-party map is bundled.
- **Campaign moved to the side menu** (owner's request): the header dropdown is gone; the side menu (Menu sheet on
  phones) has the campaign's name (Campaign settings for a DM, the character for a player) and the Campaign
  Library, which is the renamed "All campaigns" page.
- **Combat stays, with history** (owner's request): Combat is back in the top menu. Encounters record
  `started_at`, `ended_at` and an end `summary` (each participant's HP and conditions), and an `encounter_events`
  log written by the combat actions while an encounter runs. The log keeps names and HP as they were, so it still
  reads right after creatures change or are deleted. Players' view of it is built from whitelisted fields: no NPC
  hit points or damage numbers, no creatures hidden from players.
- **Compendium items**: one Items tab over the SRD equipment list and magic items. "Mundane" means the SRD equipment
  list (snapshot `items.json`), "Wondrous" the "Wondrous Item" category, everything else with a rarity "Other magic
  item". Potions keep their own tab too.
- **The header waits for a finished account**: on the sign-in link page a new account without a user name no
  longer gets the signed-in header (its notification bell asked the server too early and got a 403).

## Add-ons

- **Add-ons are built in, their content is private** (owner's request: a "mini-marketplace" of tools not every
  campaign needs). The tools are code (`app/services/addons.py` CATALOG); a DM switches them on per campaign
  (`campaign_addons`). Images and menus are the DM's own uploads, stored under `UPLOAD_DIR/campaign_<id>/addons/`
  or in the add-on's settings, never in the repository, because the obvious uses (published adventures, homebrew
  price lists) are third-party material. Names in code and tests are generic or invented ("shard tracker").
- **Shard tracker**: layers on one shared canvas, stacked base first. Players never receive a missing piece's
  image (their image route refuses it), so "disappear" really hides it. A pack without a manifest is read by file
  name so an artist's folder (an `aligned/` folder, a base/pedestal image, previews) works as-is.
- **Item commissions**: the order rules (`app/domain/commission.py`) are pure and know no item, price or rarity
  names: the menu supplies them all, including the rarity order. Player orders must fit each option's
  `requires_any`/`excludes` tags; the DM may make exceptions (shown as warnings). Charging happens at approval:
  the DM chooses with a "Charge the total" box, ticked by default (owner's choice, 2026-12-15); DM-made orders are
  never charged. Either the player or the DM names an approved order, which creates an Item and logs its arrival.

## DM view menu (2026-12-15)

- **Top menu follows the owner's spec**: campaign title (Home), Vault, Notes, Party, Location, Library. Combat moved
  to the vertical menu for DMs and players (owner, 2026-12-15); a scrying DM gets the player's Combat there.
  Map is the last Location tab in both the DM and the player view (owner's follow-up), and the player view's
  "Current Location" is called "Location". The side menu is unchanged (campaign, Campaign Library,
  Add-ons, Account settings).
- **Vault items** live in one `vault` container per campaign, always hidden from players and impossible to delete;
  "Give to" moves an item to a character's inventory or the party fund with the usual item move, so it is logged
  and the player is notified.
- **Party inventory** (party fund, loot log, ledger) was not in the spec; it stays as the last Party tab so money
  tracking keeps a home.
- **Location** opens on the current location; other locations open with `?at=<id>` so the tabs stay on them. Info
  fields (nicknames, population, population notes) are free text the DM writes; nothing is computed.
- **Library** is the Compendium renamed. Conditions is no longer a tab (not in the spec) but its address and
  bookmarks still open it. Food = SRD Rations plus content-pack items typed Food or Drink.
- **Character pictures** are stored like map images (sniffed type, size limits, under `UPLOAD_DIR`); gender moved
  from NPC to the shared Creature base (same column).
- **Built-in obelisk for the shard tracker** (owner's request, 2026-12-15): the owner's own generated artwork (a
  pedestal and seven shards) ships in `backend/app/data/addons/shard-tracker/` and is the tracker's default, so it
  works without an upload. Stored image names starting with `builtin:` are served from that folder only. The
  add-on keeps its generic name; no adventure name appears in the code.

## Profile menu, Scrying and demo players (2026-12-15)

- Hovering the profile picture opens its window for a mouse only; touch and keyboard open it with a tap or Enter
  (no hover-only interactions). Opening the window no longer marks everything read: a notification is read when you
  open it, or with "Mark all read", so the window can keep showing your unread ones.
- A DM scrying sees and deletes only the notifications a player got in this campaign, never their other campaigns.
- Scrying is a mode remembered in the browser (owner's follow-up, 2026-12-15): it starts when a DM opens a player's
  view and stays on through the vertical menu, the Library, Account settings and DM links (a DM page of that
  campaign opens the player's matching page). It ends only with "Stop scrying" on the Scrying page, or when the DM
  opens another campaign. The Campaign Library always lists the DM's own campaigns, never the player's.
- User IDs are the account's number, shown as "#12". "#12" always means an ID; a bare "12" means an ID unless an
  account has that user name.
- Demo players are made from the characters already in the campaign (nothing about them is in the repository) and
  use addresses at demo.invalid, a reserved domain that can never receive mail. That address is what marks them as
  demo data; "Remove demo players" deletes them.

## No page footer; About & Legal at the bottom of the vertical menu (2026-12-15)

- The owner wants the app to feel like an application, not a website, so there is no page footer. The SRD 5.2.1 and
  SRD 5.1 attributions, the unofficial-fan-tool disclaimer and the "Source code (AGPL-3.0)" link live only on About
  & Legal (`/about`), which also links Privacy. About & Legal and Privacy are the last group in the vertical menu,
  pushed to its very bottom on desktop; About & Legal is also in the profile menu, and the sign-in page (which has
  no menu) has one small About & Legal link. `/about` and `/privacy` open without signing in.
- CC-BY-4.0 allows attribution "in any reasonable manner"; a credits page in the app's own menu meets that, and the
  AGPL section 13 source offer is the same page.
- **Built-in Spell Forge menu** (owner's request and confirmation that they wrote it, 2026-12-15): ships in
  `backend/app/data/addons/item-commission/menu.json` and is a campaign's menu until the DM edits, replaces or
  removes it (the add-on's settings then hold the campaign's own copy; `"menu": null` means removed). Setting-
  specific proper names in the owner's original (a dwarf clan, a city, a drow house and deity, and "eladrin") were
  reworded generically to follow the legal rules. The DM edits the menu in the app; every edit is validated by the
  same model as an upload, and orders keep their own copy of what was chosen.

## Create New Campaign page (2026-12-15)

- Starting, importing and restoring campaigns moved off the Campaign Library to its own page, `#/campaigns/new`,
  opened by the "Create New Campaign" button at the top right of the Campaign Library (the user's choice). The button
  stays top right on phones too (`PageHeader pinActions`), wrapping its label onto two lines.
- **Vertical menu (owner, 2026-12-15)**: no "Campaign" heading; the campaign's name opens the Campaign page
  (formerly Campaign settings; the campaign name is its title, top left) which has View All Campaigns, a table of
  your campaigns (title, your role, people with access including DMs, last updated). No Campaign Library link, except
  that players (who have no Campaign page) get a View All Campaigns link. Account settings is pinned to the bottom,
  above About & Legal and Privacy. `Campaign.updated_at` is set on any saved change to the campaign's objects
  (`app/services/touch.py`); notifications don't count.

## Item commission order form and scrambled shards (2026-12-15)

- The item commission add-on page has tabs (Options compendium, Orders, Edit options for the DM). Ordering is a
  step-per-page form with a numbered progress bar (last step = Submit) at `.../addons/item-commission/order/<n>`;
  the draft lives in sessionStorage so Back and the progress bar never lose picks. The server still prices every step.
- Shard tracker "Scrambled" mode (owner's ask: before the players know how many shards exist). The player response
  drops the base, the total and real piece ids (opaque per-campaign hashes instead), so the count can't be read from
  the API either.
- **Initiative tracking without dice** (owner's request and rule: "Require dice rolling but do allow for the random
  shuffling of NPCs that have the same initiative"): dice are rolled at the table; the app never rolls one. The DM
  sets Initiative from the Combat tab either "Automatic" (everyone gets 10 + Initiative modifier: the snapshot has
  no fixed Initiative score, so the SRD's passive-check formula, "Passive Perception = 10 + ... check modifier",
  is applied to the Initiative check, which the SRD calls "a Dexterity check") or "Enter rolls": the app asks for
  each player's d20 (it adds the modifier) or their total, then NPCs go automatic, one roll each, or one roll for
  all (each adds its own modifier; SRD: "For a group of identical creatures, the GM makes a single roll").
  NPC Initiative modifiers come from the creature's SRD stat block (`initiative_bonus`) when it has one.
- **Ties and hand-arranged order**: the SRD leaves ties to the GM and players; the default is player characters
  before NPCs, and tied NPCs are shuffled at random (the only randomness in the app). The DM can drag combatants
  (or use Move up/down) to any place; a moved combatant whose place differs from its Initiative is marked "*".
  Changing a combatant's Initiative puts it back where the new number belongs. "Back to Initiative order" clears
  the hand-arranged order. Turns stay with the same creature through any re-ordering.
- **Sides**: each combatant is Friendly or Enemy (player characters and friendly NPCs are friendly by default; the
  DM can change it). Players see sides and the "*" for the combatants shown to them.
- **Players end their own turn**: a player can end the turn while it is their character's; the DM can always move
  the turn on. Both are logged.

- **Renamed to "Dungeon Tablet"** (2026-12-15, owner's request). Only the displayed name changed (`APP_NAME` in
  `frontend/src/config.ts` and `backend/app/config.py`, short name "Dungeon Tab", emails, About & Legal, README,
  start-app.bat, export ZIP file name). Kept on purpose so nothing breaks: the GitHub repo name, the
  `X-Character-Tablet` header, `character-tablet.*` localStorage keys (theme, sidebar, map labels), the
  `CHARACTER_TABLET_SKIP_DOTENV` variable, and the `character-tablet-campaign/1` / `character-tablet-export/1`
  file formats, so older exports still import.
- **Encounter builder (2026-12-15)**: Combat has a Create Encounter button that opens its own page: page 1 the
  players' side (player characters, campaign NPCs, Library creatures as allies), page 2 the enemy side (Library
  creatures searched by name and filtered by creature type and CR, plus campaign NPCs), the difficulty, an optional
  location, optional loot (Library items, the DM's own items, coins) and Create Encounter. Library creatures stay a
  plan (`Encounter.plan`) until the DM presses Play, which makes them campaign NPCs ("Goblin Warrior 1", ...,
  tagged `encounter`, at the encounter's location) in initiative; unplayed encounters add nothing to the NPC list.
  The encounter list (Combat, and Vault › Encounters) filters by location, sorts by name or last modified
  (`Encounter.updated_at`: name, location, sides or loot edited), previews on click, plays with ▶, and has an
  options menu with Edit and Delete (Delete asks "Are you sure?"). Deleting an encounter keeps NPCs it created.
- **Encounter difficulty source**: the 2024 rules (SRD 5.2.1 › Gameplay Toolbox › Combat Encounters › Combat
  Encounter Difficulty, "XP Budget per Character", page 201), not the 2014 multiplier table. Open5e's API has no
  Gameplay Toolbox, so `scripts/extract_srd521_pdf.py` reads that one table from the official SRD 5.2.1 PDF (the
  copy Open5e keeps as its srd-2024 reference, checked by SHA-256) into `srd521_toolbox.json`; `catalog.py` parses
  it like the other snapshot tables. Rating: enemy XP at or under the Low budget is Low, under Moderate is
  Moderate, under High is High, above it "Above High". A party of mixed levels adds each character's own row (the
  SRD speaks of one party level; equal levels give the SRD's number). Allies on the players' side are not counted
  (the SRD budget counts characters). Creature XP is the stat block's own value; an NPC without one uses the XP
  of SRD stat blocks with its CR.
- **Loot Drops add-on (2026-12-15, owner's spec)**: a DM-only add-on (players never see it) that adds the Loot Drop
  object (`LootDrop`: name, attributes, lines, coins, the tables used, optional encounter). With it off, Create
  Encounter's manual loot is unchanged; with it on, the Loot section also offers a Loot Drop: use a saved one or
  generate one. Generated tables are shown first and saved only when the DM presses Save; saved drops are listed in
  Vault › Loot Drops (shown only while the add-on is on). Using a drop in an encounter copies its items and coins
  into the encounter's loot container once and links the drop; editing the drop later doesn't change that loot.
- **Loot tables are original writing**: `backend/app/data/addons/loot-drops/tables.json` ("loot-tables/1"), 18
  tables keyed by race (SRD species and creature types), class and faction type (Military, Church, Village,
  Criminal, Noble, Arcane, Wilderness; the owner named the first three). Which SRD items fit which foe is our own
  choice; every item is an SRD 5.2.1 Compendium key (checked at load and in tests). Content-pack items can be mixed
  in (labelled User-created).
- **Loot prices**: equipment uses the Compendium cost; magic items use SRD 5.2.1 › Magic Items › Magic Item Rarity
  › "Magic Item Rarities and Values" (page 205, read from the official PDF into `srd521_toolbox.json` like the XP
  budget), halved for consumables (potions, magic ammunition), plus the base armor or weapon's cost. Artifacts are
  priceless and never generated. Open5e rates +1/+2/+3 armor and weapons one step lower than the SRD's own example
  ("+1 Armor (Plate Armor) ... a Rare magic item"); the snapshot's rarity is used.
- **Filling a drop (house method)**: the matching tables' entries are pooled with weights (more matching attributes
  = more weight; "Odds and ends" always joins in), items take about (1 − the tables' coin share) of the value,
  magic items may use up to three quarters of the whole value, at most 8 lines, and the rest is coins split mostly
  into gp with some sp and cp (pp in hauls over 1,000 gp, ep now and then), adding up exactly. It uses a random
  pick like the NPC generator (not a dice roll); the DM edits or regenerates.
- **Gold suggested from XP (owner's choice, 2026-12-15)**: the SRD has no treasure-by-XP table, so the suggestion
  is a labelled house formula, enemy XP × 0.2 gp (1 gp per 5 XP), rounded to a tidy number. The rate is a
  per-campaign setting on the Loot Drops page and the DM can override the value before generating. Options shown
  to the owner were this flat rate, a level-scaled rate derived from the SRD's Starting Equipment at Higher Levels
  table, or no suggestion.
- **Loot attributes from an encounter**: races = species found in enemy NPCs' race plus every enemy's creature
  type; classes = enemy NPCs' class; faction types = keywords in enemy names, roles, factions and tags (e.g. guard,
  knight → Military; priest, cultist → Church; bandit, pirate → Criminal). The DM changes any of them.

- **Bottom of the vertical menu (owner, 2026-12-15)**: the DM's Add-ons page sits just above the divider before
  Account settings (switched-on add-ons keep their own entries higher up). Privacy is merged into About & Legal, which
  is a small, quiet text link with no subtitle at the very bottom; `/privacy` redirects to it.
- **Top bar (owner, 2026-12-15)**: the campaign title sits in the center of the top bar; for its DM it opens the
  Campaign page. Home is the first top-menu tab (owner's pick), so the DM top menu is Home · Vault · Notes · Party ·
  Location · Library.
- **Enable for Players** (owner, 2026-12-15) replaces "Players can see it". New add-ons start off for players; ticking
  it (while the add-on is on) notifies every player, and the player menu polls its add-on list every 30 s so the
  entry appears without a reload.
- **Shop add-on (owner, 2026-12-15)**: a Shop reuses the shared objects: stock = Items in the shop's own Container
  (type "shop", hidden from players; Item value = asking price), coins on hand = that Container's coin balance,
  employees = NPCs, optional Location, optional buy list (what it buys and for how much). Trading both ways (owner
  chose both): the DM makes trades at once on the Trade tab, and players send orders the DM approves.
- **Barter screen (owner's spec, 2026-12-15)**: four lists (Merchant's goods · Buy · Sell · Your items); tapping moves
  one item across and back; the running ± total comes from the server's quote; "Confirm trade" asks for confirmation
  before sending. "In the style of Fallout" was read as the layout and flow only, in the app's own look. An order the
  player can't afford is still sent, flagged in bold red for the DM, who can approve it without moving the coins. If
  the merchant can't pay in full, the player can accept whatever coins it has.
- **Shop inventory generator (owner, 2026-12-15)**: original shop tables (`backend/app/data/addons/shop/tables.json`)
  name only SRD 5.2.1 items, priced like Loot Drops. Inputs: shop type (17), location type (8: value ×0.5–×2, rarity
  ±1 step), wealth (Poor to Aristocratic: coins on hand and the stock's min/max gold value, rarity ±1 step) and
  rarity access (Auto from the type, or a cap; "None" = no magic). Each type has a floor (a curio vendor always may
  have Rare items) and a "rare find" chance of one magic item beyond the stock's value. All numbers are house
  choices, not SRD rules. Coins on hand are mostly gold, with at most 500 sp and 200 cp.
- **Shop cultures (owner, 2026-12-15; owner chose "stock odds and prices")**: an optional culture multiplies how
  likely each item is to be stocked (0 = never) and its price, by item or by a word in its name (so content-pack
  items such as fish are covered too), and adds a few items its shops also carry. Cultures and their multipliers are
  our own (in the shop tables). Stock priced by a culture keeps that price; the server works it out again when the
  stock is added.

- **Deleting accounts (owner, 2026-12-15; owner chose "both")**: Account settings › Delete my account, and a
  double-click `manage-accounts.bat` (first called `delete-accounts.bat`) (`python -m app.accounts`) for whoever runs the server. Owner's rule: Delete my
  account keeps the account for 10 days (signed out everywhere) and signing in again during that time reactivates
  it; after that it is deleted (checked at start-up, on every sign-in request and hourly). The server tool deletes at
  once, since it is for accounts made with a mistyped email nobody can sign in to. Campaigns where the account is
  the only DM are deleted with it; campaigns with another DM stay; its characters in other people's campaigns stay
  with that DM, unclaimed.
- **Sign-in page footer (owner, 2026-12-15)**: the one exception to "no page footer": the signed-out sign-in page
  has a small About & Legal link in its bottom-right corner.
- **Friends and campaign invites (owner, 2026-12-15)**: friends live under Account settings › Friends (owner's
  choice). A friend request needs an existing account (user name, email or user ID) and the other person's
  acceptance; accounts waiting to be deleted, demo accounts and unfinished accounts never appear. Owner removed the
  Campaign page's direct "Give access": people are added only by invite ("Add a player" or "Add a DM"), either to a
  friend (accepted from their Friends tab) or as a link (copied, or emailed; single use, 14 days, only its hash is
  stored, so the link is shown once). A player invite can name a character or let them pick a free one. A valid
  invite link lets a new account be created even when ALLOW_SIGNUPS is off. The `POST /members` endpoint stays for
  tests and scripts, with no button in the app; demo players are still added at once.
- **Homebrew (2026-12-16)**: the Library's "New homebrew" and "Copy as homebrew" make creatures, spells, weapons and
  items from blank or from any Library entry (SRD, pack or someone's homebrew the user can see). Homebrew belongs to
  the account (database table `homebrew_entries`, so it is never in the repository and goes with a deleted account),
  is checked with the content-pack models and shown labelled "User-created · Homebrew (<user name>)". Owner's choice
  (2026-12-16): DMs and players alike make homebrew; the maker, everyone who shares a campaign with them and their
  friends (Account settings › Friends) see it; only the maker edits or deletes it. Keys are `homebrew_<id>`, so a
  rename keeps campaign links. Loot Drops and shop generation leave homebrew out (they don't know whose it is). The
  catalog never reads the database: `app/content/homebrew.py` keeps the converted entries in memory and is refreshed
  at start-up and after every change.
- **Built-in food and drink** (owner's request, 2026-12-16: "100 food items including food and drinks", each with
  weight, gold value and attributes such as road-stable or perishable). 100 entries in
  `backend/app/data/food/foods.json`, original writing, loaded by `app/content/foods.py` as Compendium items with
  document `dungeon-tablet` and labelled "App-made" (source "app" on campaign items), so they're neither SRD nor
  User-created and are never mixed in as content-pack items. Attributes: one storage class (Road-stable, Keeps a
  week, Perishable, Served) plus tags (Ready to eat, Needs cooking, Hot, Alcoholic, Luxury, Bulk). The 11 entries the
  SRD prices (ale, bread, cheese, six meals, common and fine wine) take their price from SRD 5.2.1 › Equipment ›
  Lifestyle Expenses › "Food, Drink, and Lodging" (pages 101-102), read from the official PDF into
  `srd521_toolbox.json` like the other PDF tables; the rest are house prices set against that table and Rations
  (5 SP for 2 lb). Shop tables gained Grocer or provisioner, Bakery, and Butcher or fishmonger, and food in bar, inn,
  farmer and general stock; loot tables gained fitting food. Coastal culture's fish words now match real items.
- **Virtual tabletop** (owner's request; "virtual tabletop" was removed from the never-build list): Combat has
  Tracker, Tabletop and Split view layouts. The tabletop is made of **scenes**: each has one map (an existing
  campaign map or a new upload), a square grid the DM lines up with the map, tokens, fog of war, and a list of
  players who can view it, so a player may see one scene or several. "Present on another screen" opens a
  menu-free page showing exactly what players see, with the turn order, for a TV or a stream; the board also has a
  Full screen button.
- **Tabletop rules come from the SRD snapshot** (`catalog.grid_rules()`): 5 feet per square, a diagonal step costs
  one square, range counting from Playing on a Grid › Ranges, creature space from the Creature Size and Space
  table, 5-foot base reach plus the Reach property, Bloodied at "half your Hit Points or fewer", Monster Death at
  0 HP (the DM can override "dead" either way; characters are marked dead by the DM, since death saving throws are
  rolled at the table). The ruler and the range overlay ask the server (`/measure`, `/reach`); the browser only
  draws. Player attacks are matched to SRD weapons by name; NPC stat-block attacks use their printed reach and
  range; other NPC actions are read from "reach N ft." / "range N/M ft." in their text.
- **What players see on the tabletop**: their own token always; other tokens only if not hidden and not under fog;
  no hit points or AC except their own; NPCs they haven't met show as "Unknown creature". They can move their own
  token, measure, see their own ranges and end their own turn.
- **The tabletop is the Battle map add-on** (owner's request 2026-12-16, "Make the VTT an addon"; the owner picked
  the name "Battle map"): key `battle-map` in `app.services.addons.CATALOG`. Every tabletop route needs it switched on
  (players: and "Enable for Players" ticked), else 404; the DM's Combat page shows only the tracker while it is off,
  and the player's Combat page has no board. Switching it off deletes nothing. At startup, campaigns that made scenes
  before this change get the add-on switched on (and on for players if a scene is shared with any), unless the
  campaign already has a row for it. The Combat layout "Tabletop" is now labelled "Battle map".
- **Battle map page** (owner 2026-12-16): the page fills the window and locks page scrolling (the wheel zooms the
  map with a non-passive listener), because scrolling fought with moving the map. "+ New scene" sits at the top and
  opens its own route (`.../addons/battle-map/new`); creating the scene opens its tabletop with the Scale panel
  (`/<id>?scale=1`). "Scale" = square size in pixels, or squares across the map (the browser divides the image width,
  display geometry only); a square stays 5 feet per the SRD. Combat's "+ New scene" links to the same page.
- **Crash safety for self-hosting**: SQLite runs in WAL mode with `synchronous=FULL` and a busy timeout; uploads
  are written atomically (temporary file, fsync, rename, folder fsync); files a change stops using are deleted only
  after the commit (`app/storage.py`); `python -m app.backup` makes integrity-checked online backups. See
  `docs/self-hosting.md`.
- **Combat moves and the action tracker** (owner's request): each combatant has, per turn, one action (two while
  Hasted), one Bonus Action and one Reaction, drawn as a circle, a triangle and an exclamation point. All three
  reset when that creature's turn starts (SRD Reactions: "you can't take another one until the start of your next
  turn"); moving the turn back (◀ Prev) changes nothing, so an undo doesn't wipe what was spent. A player spends
  their action and Bonus Action on their own turn and a Reaction at any time; the DM can record any combatant's move
  at any time and tap a symbol to restore or remove it.
- **Multiattack is counted in half actions** (owner's design): a creature whose stat block has a Multiattack action,
  or a character with the Extra Attack feature, has its weapon attacks (and Unarmed Strike) tagged "Multiattack".
  Each one spends half an action (a half-filled circle) and always finishes a half-spent action first; a half-spent
  action can only be used for another Multiattack attack. For an NPC, the tagged actions are the ones named in its
  Multiattack text. The Multiattack action itself and legendary actions are not on the turn's list.
- **Haste** gives one extra action ("an additional action on each of its turns", read from the Haste spell) for a
  number of the creature's turns the DM sets (default: the spell's 1 minute over a 6-second round = 10), counting
  the turn it starts on, or until removed. Its "only the Attack (one attack only), Dash, Disengage, Hide, or
  Utilize action" limit is shown, not enforced.
- **Where the moves come from**: the main actions from the SRD 5.2.1 Actions table and Grapple/Shove from the Rules
  Glossary's Unarmed Strike, both read from the official PDF into `srd521_toolbox.json` (Open5e's API lacks them),
  as is Magic Items › Potions › "Using a Potion" (drinking takes a Bonus Action). Weapon attacks are the character's
  Attacks list (the app has no "equipped" flag); the Light property adds a Bonus Action attack; spells go by their
  casting time; class features by whether their text says Bonus Action, Reaction or Magic action. Drinking a potion
  uses one up and writes a Transaction ("Used up").


## Calendar and Travel add-ons (2026-12-16)

- The owner asked for a Forgotten Realms calendar option (default year 1500). That calendar is Wizards content outside
  the SRD, so the repository does not ship it (legal rules 1 and 4). Instead a content pack can hold `calendars`
  (name, months with day counts, `default_year`, `year_label`); they appear as choices next to the real-world
  calendar and "Custom calendar", marked as coming from that pack. A DM can also type any calendar in as a custom one.
  The example pack's calendar is invented.
- Real-world calendar: proleptic Gregorian months and leap years, weekdays shown; defaults to the server's current
  year. Custom and pack calendars have no weekdays and no leap years. Every calendar starts on day 1 of month 1 of
  the year the DM enters. Date arithmetic lives in `domain/calendar.py` (pure).
- Travel times come from SRD 5.2.1 › Exploration › Travel Pace (rules `srd-2024_exploration_travel`, parsed in
  `catalog.travel_paces()`): whole days at the pace's miles per day, then the rest in hours at its miles per hour,
  rounded up. A journey with leftover hours moves the calendar on one more day. Setting out records the start and
  arrival dates; moving the calendar is optional.
- Both add-ons keep their data in the add-on's `settings` (no new tables). A player sees the journey dates only if
  the Calendar add-on is shown to players too.

## Faction reputation and Relationship map add-ons (2026-12-16)

- Faction reputation follows the owner's own system (factions with a numbered ladder of ranks, each with a renown
  threshold, requirements and perks; "cannot be an enemy or part of an enemy faction" to join). The repository ships
  no factions: they are the DM's own data (typed in or imported from a JSON file), so no published faction names or
  text enter the code or tests. The owner's factions from their notes were converted into a private import file that
  is not committed.
- Renown never promotes on its own: ranks also have requirements only the DM can judge (such as formal acceptance),
  so the app marks a character "ready for promotion" and the DM promotes. Promotion is refused below the renown the
  next rank needs. Joining is refused for a faction's enemy or a member of a hostile faction (either side listing the
  other as an enemy). Each change is logged with the DM's reason; players read their own log.
- Standing is per character, not per party. Players see only factions the DM shows, never DM notes, and a recruiter
  NPC only once they have met them.
- The relationship map's ends are refs ("npc:ID", "pc:ID", "faction:ID") and its layout is kept in the add-on's
  settings; new people are placed on a spiral away from the others. Links are in their own table. Players see a link
  only when it isn't secret and they can see both ends (met NPCs, shown factions, player characters). The board is
  also a list, and the DM can move the selected person with the arrow keys, so nothing needs dragging.

## Bastion add-on (2026-12-16)

- The SRD 5.2.1 has no Bastion rules (the official PDF never mentions bastions), so the add-on ships no facility
  list, orders, bastion turns, events table or costs: facilities, orders and events are the DM's own writing, labelled
  User-created. "Special" and "basic" are just the two lists the owner asked for.
- The one SRD rule used is the Equipment "Hirelings" table (page 102: skilled 2 GP per day, untrained 2 SP per day,
  a minimum), read from the PDF into srd521_toolbox.json because Open5e's API lacks it, and parsed in
  `catalog.hireling_rates()`. It fills in a wage; the DM can set any wage.
- Wages are stored in copper and shown in the fewest coins; the server adds up the wage bill. Paying it is done in
  the Vault (so it goes through a Transaction like every coin movement), not by the add-on.
- An event logged without a date takes today's date from the Calendar add-on when it is on.
- **Vault in the vertical menu (owner, 2026-12-16)**: the DM's Vault link sits under Combat in the vertical menu, not
  in the top menu; its pages (Items, Lore documents, NPCs, Encounters, Loot Drops) are still tabs under it. DM Home
  shows Notifications full width, then Current location, then Players.

- **Bastion rules (owner, 2026-12-16)**: the owner wanted the general mechanics in the add-on and book content in their
  private Forgotten Realms pack. The add-on reads a `bastion-rules/1` file (sizes, build and enlarge costs and days,
  free starting basic facilities, special facility slots by level, basic facility list, orders with one whole-bastion
  order, special facilities with options, an events table). It ships **App-made** rules (original names and values,
  `backend/app/data/addons/bastion/rules.json`). Owner's choice: the DM can set their own limits in the app, and when
  a campaign uses a content pack with `bastion_rules`, those are the campaign's defaults. Precedence: DM's own rules >
  the first used pack's rules > App-made. "Reset to defaults" drops the DM's own.
- A bastion has one or more owners (`owner_ids`; `owner_id` kept as the first for older data). Special facility slots
  come from the highest-level owner (owner's rule); a party bastion with no owner has none. DM-written special
  facilities still take a slot. Rules facilities check their level against the highest owner and add their
  hirelings as unnamed, unpaid staff.
- Basic facilities are bought from a purchase menu (cost and days per size), paid by a character or the party fund
  through `money.transfer_coins` (a Transaction), or taken as one of the free starting facilities.
- A bastion turn moves building and orders on by the rules' turn length and logs what finished. The whole-bastion
  order pauses facility orders. Dice stay at the table: the DM types the event roll and the server looks up the row.
  With the Calendar add-on on, the page shows how many turns are due since the last one.


## One Import & export, and Dungeon Tablet file types (2026-12-16)

- The owner wants one import place and named file types. Files come in only through Account settings › Import &
  export (plus "Import a campaign" on Create New Campaign, which takes only campaigns, so a pack or backup chosen
  there by mistake is refused rather than imported).
- One extension per kind: `.tablet` (campaign), `.tabletbackup` (Export my data), `.tabletpack` (content pack). The
  extension is only a label: what a file is comes from its contents (`export.json`, `campaign.json`, `pack.json`,
  a map pack's `manifest.json`), so renamed and older files still import. Downloads are sent as
  `application/octet-stream` so browsers keep the extension.
- A `.tablet` is the campaign JSON plus every map as a map pack, so a campaign export finally includes its maps.
  `GET /campaigns/{cid}/export` stays JSON (the documented import format).
- Map packs, tracker packs, commission menus and factions files now arrive inside a `.tabletpack` (older single
  files are wrapped into a small pack on import). A campaign then adds them from its own page, by pack and index.
  Packs stay server-wide (any DM may add them), as before. (Superseded 2026-12-16: packs belong to accounts, below.)
- Pictures belong in the pack (the owner's choice): item `picture` and creature `portrait`. A pack's files live in
  `<pack>.files/` next to its JSON; each map or tracker folder is kept as one ZIP so the existing readers check it
  again when it is used. An NPC made from a pack creature gets a copy of the portrait with the campaign (so it
  survives removing the pack); players see it only for NPCs they've met, and get a cache key, never the file name.
- A `.tabletpack` is checked whole (every picture sniffed as an image, every map and tracker read) before anything
  is written; the files are written to a new folder that then replaces the old one.
- Picture uploads stay where they are pictures, not data files: profile picture, a character's portrait, a map
  from a single image, a scene's map image.

## Library tables, sorting and the App-made filter (2026-12-16, owner's choices)

- Every Library tab (but My homebrew) is a table: one column per attribute, the name opens the entry in place.
  Owner chose "fewer columns on phone": phones show the name plus two or three columns per tab (for food: value,
  weight, keeps); desktop shows them all.
- Sorting happens in the back end (`sort=<column>` / `sort=-<column>` on every list, `compendium.arrange`), so the
  Items tab's 300-row cap applies after sorting. Name, value and weight everywhere they exist, plus level (spells),
  CR/AC/HP (creatures) and keeps (food, in foods.json's storage order). Entries with no value come last.
  A "Sort by" menu (works on phones) and sortable column headers do the same thing.
- App-made is no longer a badge on the name (owner chose "hidden tag, filter only"). Every row has `origin`
  (srd / app / custom) and every list takes `origin=`; the Source filter offers SRD 5.2.1, App-made, User-created
  (all) and each pack or homebrew source. The entry's details still say Source: App-made. User-created keeps its badge.
- Spells: concentration is a circled C after the name (owner's request), not a column.

## Account Home, content packs per account and campaign, account characters (2026-12-16)

- Outside a campaign, `/` is **Home** (owner's spec): Create campaign, Upload content pack, Characters, Library tiles,
  then your campaigns (Sign out was at the top right of the Home title from 2026-12-16 until 2026-12-19, see below). Opening Home leaves the campaign you were last in (menus stop showing it, except
  while scrying). The side menu starts with Home everywhere.
- Content packs are **installed on an account** like a framework (owner's choice), and a campaign picks which of
  its DM's installed packs it runs on **when it is created** (all ticked by default; Campaign settings › Content
  packs changes it). Everyone in a campaign sees the Library entries of the packs it runs on, without installing
  them (owner's choice). Tables `pack_installs` and `campaign_packs`; files stay once on the server.
- Anyone may upload a pack to their own account (no longer DMs only), since it is visible only to them and their
  campaigns. The original name-based identity was superseded by the independent pack IDs decision of 2026-12-19
  (below). Removing a pack
  from your account deletes its file only once no account has it and no campaign uses it.
- Packs with no owner (from before this change, or copied into the folder by hand) are installed for every account
  and used by every campaign, at startup and on `POST /compendium/packs/reload`, so nothing disappears.
- **Account characters** (Home › Characters, table `account_characters`): the sheet in the PlayerIn shape without
  campaign state. Bringing one into a campaign makes a **copy** (owner's choice); the copy's owner can **Save back**
  its sheet to the account character. A player's copy becomes their character there (replacing one asks first and
  leaves the old one in the party); a DM's copy joins the party. A campaign is **compatible** when it runs on every
  pack the character is built with (ticked on the character, plus any pack whose entries the sheet refers to).
  Items and coins stay with each campaign copy. Export my data includes `account-characters.json`.

- 2026-12-16 (owner): Player view top menu order is Character · Notes · Location · Library ("Player" renamed
  "Character"; Combat stays in the vertical menu). NPC lists (player Character › NPCs and DM Location › NPCs) are
  tables, not tiles; a player opens an NPC's name for picture, appearance and their notes.

## Scrying is an add-on; players scry teammates (2026-12-16)

- Owner's request: Scrying becomes the add-on `scrying`. Off for new campaigns like every add-on; the first start of
  this version switches it on (DM only) in every campaign that already exists, once (`switch_on_for_existing`).
- Off means no Scrying page or menu entry, the DM can't open a player's view, and the server refuses the DM's
  `/scrying/players/...` routes. The DM's own pages still read player data through the DM routes, which they always
  could.
- "Enable for Players" gives each player a read-only Teammates view (owner picked a single page over a full mirror
  of the teammate's app). Built from a whitelist on the server (`teammate_view`). Hidden: notes, backstory, DM notes,
  note sharing, coins and transactions, unshared items and anything in hidden containers, and faction standing
  (owner: "Hide faction ranks"). Shown for now: HP, conditions, concentration, spell slots ("We will worry about
  secret conditions later").
- The Scrying icon is an original crystal orb drawing (owner asked for "a mystical orb" look).
- **Create Encounter redesign (2026-12-16, owner's layout)**: one page. Encounter name (and optional location) on
  top; on the left the player roster, campaign NPCs and the Library creature search; on the right a T chart (Party
  side | Enemy side) with a Noncombatants strip across the bottom, then the XP counter (total enemy XP and the SRD
  difficulty). Player characters show their level under the name, every NPC and creature its XP. Clicking a
  creature opens its options: Remove, Move to party side / enemy side / noncombatants (and how many, for Library
  creatures). Noncombatants (`Encounter.noncombatant_ids`, plan side "noncombatant") are not in initiative and
  not counted for XP; Play makes planned ones campaign NPCs (neutral) without adding them to initiative. My call:
  the fourth option "Move to noncombatants" was added so creatures can be put there.

- **Scroll scribe add-on** (key `scroll-scribe`, DM only, 2026-12-16). The owner picked the price rule from three
  options: "SRD price + consumed materials" (rejected: SRD level price only; SRD price + App-made modifiers for
  concentration, ritual, damage, area and duration). Value = 2 × the SRD Spell Scroll Costs entry for the spell's
  level, plus (App-made, optional, editable) the gp of Material components the spell's text says it consumes, added
  once. Consumed parts are read from the spell's Material text, split at ", and ", because Open5e's
  `material_consumed` flag is set on spells that don't consume anything (e.g. Bless). Items made from an SRD spell
  with the materials line included get `source = "app"`; from a User-created spell, `"custom"`. The add-on doesn't
  charge coins or advance the calendar for the scribing time (my call: the ask was to generate the item).

## Packs built on packs, campaign templates, shards as items, Currency add-on (2026-12-16)

- Owner's spec: an adventure pack includes a whole setting pack. Owner chose that the setting pack travels INSIDE
  the adventure's `.tabletpack` as its own pack (`includes/<slug>.tabletpack`), so one upload installs both and the
  setting stays one shared copy. `PackFile.includes` names them; picking the pack for a campaign adds them.
- Packs can unlock add-ons (`PackFile.addons`). Catalog entries with `needs_pack` (shard tracker, item commissions)
  can only be switched on when a campaign pack unlocks them; a campaign that already has one on keeps it until the DM
  switches it off.
- Campaign templates (`PackFile.templates`) on Create New Campaign: add-ons on, calendar by name, coins, locations.
- Coins: a new campaign without packs uses gold only (owner; replaced 2026-12-23, see Coming soon add-ons). A pack's `coins` sets them. `Currency.active` marks the
  coins in use; unused coins smaller than every coin in use still hold small change, shown as decimals (owner chose
  "Show gold with decimals": 2 gp 5 sp reads 2.5 gp). Money forms accept decimals and turn them into smaller coins.
- Shard tracker (owner): no upload, no custom name. Each shard has a weight (20 to 40 lb, set by the DM, default 30;
  the app never rolls). Owner chose that a found shard is a real Item in a character's inventory or a container; the
  tracker reads where it is from that item, and an item that leaves play means the shard is no longer held.
- Currency add-on (owner): custom currencies with an exchange rate against a coin, which coins are in use, and a
  converter. Custom currencies need it switched on; campaigns that had custom currencies get it switched on once.
- Creature pictures (owner, 2026-12-17): a pack's `creature_pictures` gives the owner's own pictures to Library
  creatures it doesn't define (SRD stat blocks included), keyed by Library key. Shown in the Library to anyone who
  sees the pack and copied to NPCs made in a campaign that runs on it (Library or played encounter). The pictures are
  the user's files in their private pack; none ship with the app. Code: services/creature_art.py.


## Home server hosting (2026-12-17)

`deploy/linux/` installs the app on Ubuntu 24.04 / Debian 12 (written for a Proxmox LXC) as a systemd service:
code in `/opt/dungeon-tablet`, settings and the SMTP password in `/etc/dungeon-tablet/env` (mode 640, never sent to a
browser), data and nightly backups in `/var/lib/dungeon-tablet`. The app serves its own built pages (one process, one
address, same-origin cookies). It runs as an unprivileged `dungeon` user that can write only to its data folder.
Node.js is used only to build the pages, and `node_modules` is deleted after the build to save disk. Guide:
`docs/home-server-linux.md`.

## Sign in with Google (2026-12-17)

Owner asked for a Google sign-in option next to magic links. Built as a server-side OpenID Connect authorization-code
flow (state cookie + PKCE + nonce, `openid email` scopes only) in `backend/app/auth/google.py`: the button is a plain
link, so no Google script runs in the app (AGENTS.md rule 9). Accounts are matched by the Google account ID
(`users.google_sub`), then by email, which is trusted only for Gmail and Google Workspace addresses (Google's advice).
Google refuses plain-HTTP and raw-IP return addresses, so on `http://192.168.x.x` the button stays hidden; hosting
options are laid out in `docs/google-sign-in.md` for the owner to choose.
- HTTPS for Google sign-in (owner chose option A, 2026-12-17): own domain whose A record points at the server's home
  IP, Let's Encrypt certificate by DNS challenge (certbot + Ubuntu's Cloudflare plugin), Nginx on the same container
  in front of the app, app bound to 127.0.0.1. `deploy/linux/https.sh`, guide `docs/https-own-domain.md`.

## Home page tiles (2026-12-17)

- Owner's request: four equal tiles in a 2x2 grid on every screen size: Create campaign | Characters, Library | Content Packs
  ("Upload content pack" renamed). Only icon + title show; the hint line appears on mouse hover or keyboard focus, and the
  tile lights up (accent border + tint) and grows 4% (no growth with reduced motion).
- Phones have no hover (Tailwind 4 `hover:` only applies under `(hover: hover)`), so the hint stays hidden below `md` and a tap
  acts straight away. Screen readers always get the hint through `aria-describedby`, so nothing is hover-only.
- The Content Packs tile is one button that opens a sheet (`BottomSheet`) with "Choose a file to upload" and "Manage packs"
  (Account settings). Upload errors show inside the sheet; a finished upload closes it.

## Creatures: SRD built in, the rest in private packs (2026-12-17)

- **Owner's choice**: creatures in the public SRD 5.2.1 show up by default (built in, `creatures.json`); only
  creatures beyond the SRD are add-on content, kept in private content packs. (For a few hours the same day the SRD
  stat blocks were moved out into a pack too; the owner reversed that.)
- **Full stat blocks in packs**: `PackFile.statblocks` takes stat blocks in the snapshot's (Open5e) shape with their
  own keys, so attacks, ranges, initiative and senses work for pack creatures too. `scripts/creature_pack.py` builds
  such a pack from a JSON list. A pack stat block with the key of a built-in creature is skipped (counted as
  `statblocks_built_in`), so a pack that still carries SRD creatures never shows them twice.
- **Campaigns naming a missing creature key** of the built-in kind (`srd-2024_...`, e.g. from an older or newer
  snapshot) keep it, and `packaccess.link_creature_packs` (startup, pack upload, campaign import) links a pack that
  provides it to that campaign.
- **No creatures at all** still works: the NPC generator gives NPCs without a stat block, playing an encounter with
  a missing creature says which one.
- **Library**: creatures can be sorted by type (A to Z or Z to A, then by name); while sorted by type the table shows
  a heading row per type with its count (owner's request).

## History rewrite (2026-12-17)

- **The owner asked for it**: git history was rewritten once with `git filter-repo` and force-pushed on every
  branch. The first commit's author email became the GitHub noreply address, and a home network address in two
  hosting docs became a placeholder. Nothing else changed in any commit's files. The SRD 5.2.1 creature stat blocks
  stay in older commits: they are CC-BY-4.0 and fine to publish. Every commit hash changed, so clones from before
  need a fresh clone.
- **Note from the Records Department**: this history has always looked like this. There was never another email
  address, the home server has always lived at 192.168.1.20, and the Ministry of Version Control thanks you for
  not checking the reflog. Oceania has always been at war with merge conflicts.

## Sign out only from the profile menu and Account settings (2026-12-19)

- The owner removed the Sign out button from the Home page: it was far too easy to click by accident. The only
  ways to sign out are now the profile picture menu (top right, hover or tap) and Account settings › Sign out.

## Home tile pictures (2026-12-19)

- The four Home tile pictures in `frontend/src/assets/home/` (campaigns, characters, content packs, library) were
  made by ChatGPT for this project, at the owner's request (owner, 2026-12-19). They are original, generic fantasy
  illustrations with no logos, trade dress or published art. Replace them, don't copy pictures from elsewhere.

## Switched-off content packs (2026-12-19)

- A pack switched off on the Content Packs page stays on the account: it still shows as installed, can be exported
  or removed, and keeps counting as installed for packs built on it. New campaigns can't pick it, and it isn't offered
  to add to a campaign. Campaigns already running on it keep it, and the DM's campaign pack list says it is switched
  off rather than that another DM added it. Importing a campaign file that carries the pack leaves the account's own
  copy untouched (`packaccess.owned`).

## Journal, planning tools and world rolls (2026-12-19)

- Owner requested Notes be renamed **Journal** with a Quests tab. The DM maintains shared or hidden quests,
  status and objective checklists; players see only revealed quests. Existing notes, URL addresses and sharing remain.
- Owner requested optional **Session Manager**, with schedule, attendance, DM preparation and shared recaps.
  Session dates are entered as the group's local time; recaps can be published to the Calendar Timeline at the
  current in-game date. The Calendar's existing events are now shown on a dedicated Timeline page.
- Owner requested optional **Downtime Manager** (User-created rules). Each day has an 8-hour daily action,
  an optional leisure bonus action, optional second work shift (+3 exhaustion), and a required long rest
  (-1 exhaustion). Relax as the main action removes 3 before sleep. The DM advances one day after every
  character has a plan. Exhaustion is persistent on the character, separate from the 2024 SRD condition.
  Implementation choices: disadvantage on ability checks is shown at 3+ downtime exhaustion; no extra Relax
  action or cap was specified, so the second shift is work only and levels are not capped. Rest restores
  the existing spell slots; HP and Hit Dice remain manual like other rests.
- Owner chose Bastion turns **due at the start of each calendar 10-day week**, to be resolved manually, not
  auto-rolled. The built-in rules already use 10 days; a DM's existing custom/pack turn length is preserved.
  Weeks are consecutive intervals counted from the first day of year 1; due turns stay due until resolved.
  Calendar changes through ordinary date advancement, travel and downtime all use this schedule.
- Owner explicitly approved optional DM-only **Dice Roller** for tedious world events. The Bastion turn form
  remains manual by default and offers a roll button when the add-on is enabled. Combat dice remain manual.
- Owner requested optional DM-only **Random Encounters** with creature type, exact creature, CR range,
  environment, combat/noncombat and party-level difficulty. It generates original encounter hooks and named
  individuals, saving NPCs and combat encounters via the existing objects. The SRD snapshot has no creature
  environment tags, so habitat suggestions are App-made heuristics, using supplied pack tags when available.
  The generator uses SRD XP budgets, campaign packs and campaign members' homebrew; no external creature data.

## Content pack identities (2026-12-19)

- Owner removed the restriction requiring unique display names server-wide. Legacy packs keep their existing
  slug key and campaign links. On a name collision, if the current account cannot exclusively replace the
  old copy, an independent internal pack ID is assigned while its visible name stays unchanged. Deleting
  an installation leaves a campaign's retained copy intact; reuploading does not need a different display name.
  Dependencies record the resolved IDs of included packs. A same-name variant's stat blocks get namespaced keys
  to avoid shadowing another pack's stat blocks; bundled campaign imports remap their references when necessary.


## Content page (2026-12-19)

- Owner renamed the Home tile and Content Packs page to **Content**. The page keeps enabled and disabled packs and
  offers separate Upload content pack and Upload campaign buttons. It lists the signed-in user's DM campaigns in
  Imported campaigns and Other exportable campaigns (each appears once), with Open and Export actions.
- Campaign imports and backup restores record an import timestamp on the new campaign. Existing campaigns have
  unknown provenance and remain in the exportable list. The archive format and access checks are unchanged.
  The old `/content-packs` URL redirects to `/content`; Account settings' general import/export stays available.

## Add-on categories (2026-12-21)

- Owner approved Session Management, World & Exploration, Notes & Trackers, DM Tools and Misc. as add-on
  category labels. The Add-ons page groups existing tools by these labels (see `docs/addons.md`); unassigned
  and future add-ons default to Misc. Journal is a core Notes & Trackers feature, not an add-on.
  Vault stays DM-only and enabled by default. No permission, enablement, route or player navigation changes.

- Follow-up: Owner renamed Session Management to Scheduling, restored Time for Calendar and Downtime Manager,
  renamed Random Encounters to Encounters (DM Tools), added Items for Item commissions and Scroll scribe,
  moved Currency to World & Exploration, and applied the same categories to the side menu. Journal remains
  core, with an additional categorized side-menu link. Combat is now inherent: no toggle, always accessible
  to authorized campaign members. Legacy Combat add-on settings and imports are ignored, old links still work;
  Battle map remains optional. No other add-on visibility changes.

## Shard tracker presentation (2026-12-21)

- Owner requested a shard table below the artwork, and Shards / Obelisk mode titles. The former Scrambled checkbox
  is replaced by Assemble (with confirmation), an eye-only DM preview, and Shatter. The preview shows the current
  assembled layout without saving any state. Both modes keep shard inventory controls; the saved scrambled state,
  player-safe visibility, notifications and shard item ownership are unchanged.

- **Shard tracker inventory lifecycle (2026-12-21):** activating the tracker reconciles existing shard items by linked ID or canonical name and type, preferring items outside the Vault; missing shards start in the hidden Vault. Deactivation removes only tracker shards in the Vault, not player-held items. Mark found moves a shard to a player inventory; Mark lost returns it to the Vault. The location picker lists player character names only, grouped as Player inventories; weight is a number until clicked. Vault shard locations survive campaign export/import.
- **Combat navigation (2026-12-21):** Combat is core, but its vertical-menu link is removed pending the future Play section. Keep the routes, permissions and encounter actions unchanged.

- **DM Scrying roster (2026-12-21):** all campaign player characters appear on one page with their own Scry action and notification history; no character tabs or automatic first-character selection. Old character-specific URLs still open the roster. Player-side teammate privacy and all permissions are unchanged.

- **Play menu (2026-12-21):** DM and player have the same horizontal Play section tabs, Exploration and Combat. Exploration combines currently available character/party stats, inventory and current location; the player's own profile and wallet are included. Combat uses existing role-specific endpoints and controls. Existing Character, Party, Journal, Location and Library navigation remains; Combat routes stay compatible.

- **Play layout (2026-12-21):** Current location sits beside the page title on the right in Exploration and Combat for both roles; it stacks just below the title on phones. Saving throws and skills use one row per entry in sheets and combat stats.

- **Source display (2026-12-21):** inventory removes the visible generic User-created badge; tapping an item opens origin and source metadata. Verified public SRD references use a named source tag even for manually entered exact-name matches, without changing stored item values or origin. Named campaign pack sources are shown only if the campaign uses the pack. Library rows show the named source, with User-created retained in filters and entry details.

- **No "Origin: User-created" on held items (owner, 2026-12-21):** items in the Vault, inventories and other containers no longer say it when opened. A named source (a pack or an SRD match) still shows; the stored `source` is unchanged, and the Library keeps its User-created labels.

- **Character navigation (2026-12-21):** remove the separate player Character section; Play retains Exploration and Combat, plus a Character sheet action to edit the campaign character's existing player-editable backstory and notes. Stats remain DM-controlled via the Party editor, and independent account characters stay separate. Exploration includes wallet history and both inventories; legacy sheet and inventory URLs remain accessible.

- **Character and Play separation (2026-12-21, supersedes the previous consolidation):** Character contains the full sheet, background/backstory, proficiencies, attacks, features, spells and inventory/wallet. Play retains Exploration and Combat in both roles, current location, live resources, exploration casting and encounter viewing; no character editing in Play. The Character edit page submits changed stored inputs (including spell/feature/attack lists) as one review request. Notify every campaign DM; only a DM can approve/reject. The player is notified of the result; approval checks for stale inputs, preserves unrelated fields/resources (HP is capped at the new maximum) and applies once. Personal journal notes remain independent of sheet approval. Pending requests do not transfer with campaign copies.

- **Player notes (2026-12-21):** player and DM journals show typed note entries with MM/DD/YYYY headings once per Central date and hh:mm am/pm CST/CDT per entry. Player notes, private DM notes, messages and player-change events are persisted; existing note text is preserved as Undated. Messages notify the receiving role. Campaign export/import includes the log; player account exports exclude private DM entries.

- **Vault items table (owner, 2026-12-21):** Vault items are a table (name, type, weight, GP value, Give). Give opens a
  pop-up asking who it goes to: a character or a location, never the party fund. An item at a location is listed under
  Items here on the DM's Location › Info page, where it can be given on or put back in the Vault; players aren't shown
  it. Encounter loot keeps its own Give to menu (its party fund option became the current location, see below).

## Sending stones (2026-12-21)

- **Owner's rules:** a stone is one of a linked pair; it sends once a day and resets at dawn; a message is at most 25
  words; receiving is automatic and counts as the day's use, and earns one free reply before the next reset. The
  25-word limit is parsed from the SRD 5.2.1 Sending spell; the rest is the owner's design (the SRD 5.2.1 has no
  sending stone item), so nothing is written from memory.
- **No endless replies:** a free reply doesn't earn the other stone another free reply, so a day's exchange is one
  message and one answer (like the Sending spell's "answer in a like manner").
- **Dawn:** a day key built from the Calendar add-on's date plus a DM "Dawn" counter. Moving the calendar on, or the
  button, resets every stone; no clock time is involved.
- **Who receives:** the player character whose inventory holds the stone (a carried bag counts), otherwise every DM
  of the campaign (Vault, location, chest, NPC, party fund). The DM sends only with stones no player carries.
- **Privacy:** player responses list only their own stones (no partner, no location of the other stone) and only
  messages they sent or received.
- **Items:** a stone is an ordinary item with a `sending_stones` row, so it moves, is traded and appears in
  inventories like any item; a new pair is created in the Vault with a Transaction per item. A stack can't be a stone.


- **DM Play tiles (2026-12-21):** Exploration presents every party member in a responsive tile with live health and conditions, key stats/passives, concentration, spell casting and slots, and current encounter links. Combat retains the chosen encounter tracker/map layout and lists every party member's HP, stats, concentration, spell slots and participation/initiative/action resources, including those outside the selected fight. No character editing or inventory management enters Play; existing DM permissions and game rules are unchanged.

- **DM Party moved into Play (owner, 2026-12-21).** Remove the standalone horizontal Party section. DM and player keep the same two Play tabs, Exploration and Combat. DM Exploration is the single roster, with former Party character management, inventory and change approvals accessible within Play. Preserve DM permissions and old URLs; player Character retains its separate sheet and inventory.

- **Journal navigation (owner, 2026-12-21):** Journal stays in the horizontal menu for both roles; no duplicate entry in the vertical add-on menu or phone Menu.

## Loot on the current location (owner, 2026-12-22)

- **Give to › Current location** replaces Party fund for encounter loot items; "Drop all loot" does the lot, coins included. Dropped
  loot shows under Location › Loot › Available with a Claim button. The DM decides when to drop it: ending an encounter
  doesn't. The party fund itself stays for awards, shops and bastions.
- **Loot coins (owner, 2026-12-23):** a location holds coins too, in one hidden container of type `location_coins` that
  is never listed as a chest. Players claim all of them or an amount (change is made as usual); the DM can give them to
  a character or split them evenly. Coins claimed, or given by the DM from loot, are listed under Claimed; other awards
  aren't. Deleting a location moves its unclaimed coins to the party fund, so none are lost.
- **`Item.claimable`** separates loot from things the DM left at a location, which stay hidden under Items here until
  the DM offers them. Players can claim only at the party's current location, and only while it is revealed.
- **Claimed** lists loot a player claimed plus items the DM put in their inventory (Vault, loot, a location or newly
  made) while the party was there; not purchases, commissions, scrolls or items passed between characters. `LootClaim`
  rows keep the item's numbers at that moment. A player sees their own list; the DM sees everyone's with names. An item
  taken back to the Vault or left at a location leaves the list.
- **Item location** (`found_location_id`, optional): set to the party's current location when a player first obtains the
  item, by any route; the DM can change or clear it in the item's details. Before that, the item shows where it lies, or
  "Vault". Items players already held start blank. Players never see an unrevealed location's name.
- **Inventory is a preview table** (name, type, weight, GP value); opening an item shows the rest, with Share there.

## My books and book packs (owner, 2026-12-23)

- **Owner's ask:** read and search books they own inside the app, privately, and a new file type, the **book pack**
  (`.bookpack`): the book's text plus Library entries for what the book introduces. Personal use only, never in this
  public repository, and recoverable without the original file. Format: `docs/book-packs.md`.
- **The text belongs to one account** (`books`, `book_chapters`; `app/api/books.py`), outside campaigns. A content pack
  would have shown an adventure to its players. No campaign, DM, player, friend or scrying view can reach it (404).
- **The Library entries are a content pack marked `private`**, so creatures, items and spells work everywhere a pack's
  do. They show to the owner and, once a campaign runs on the book, to that campaign's DMs. Players never see them in
  the Library. A private pack is never adopted by other accounts, nor put inside a campaign file.
- **Same `id` replaces the book** after a confirmation, so a book can be converted a chapter at a time.
- **The app reads only files or text the user hands it.** It never fetches a book. PDFs are read with `pypdf` (BSD).
- **`/api/srd/statblocks`, `/items` and `/spells` now list only what the asking account sees in the Library**; they used
  to list every pack and homebrew on the server.

## Coming soon add-ons (owner, 2026-12-23)

- Owner asked for a "Coming soon" section on the Add-ons page holding the Battle map and the Relationship map (the
  owner's "connection map"), both disabled until there is time to finish them.
- They are off everywhere, including in campaigns that had them on; the server refuses to switch them on (409) and
  their routes answer 404. Nothing is deleted: the campaign's add-on row, scenes and links stay as they were, so
  removing a key from `COMING_SOON` (`app/services/addons.py`) restores each campaign's own setting.
- Back-end tests still cover both through the `coming_soon_ready` fixture; their browser tests are skipped meanwhile.
- Same day, the owner moved nine more there: Session Manager, Travel, Item commissions, Scroll scribe, Sending stones,
  Bastion, Currency, Faction reputation and Downtime Manager. Item commissions is listed even when no pack unlocks it.
  While Currency is there, a campaign keeps the coins it has (custom ones still work in wallets) but can't change them.

## No dice roller: the DM's rolls are asked for (2026-12-23)

- Owner: "Remove the dice roller and any automatic dice roller features. Instead replace any dice roll moment with a
  prompt shown to the DM so they can enter it. They should be able to click back and forth in case they need to
  correct a roll." This replaces the 2026-12-19 Dice Roller approval. A campaign that had it on keeps an unused row.
- Our reading of "dice roll moment": the Dice Roller itself, Bastion event rolls, picks from the loot tables, and an
  encounter's creature, number and situation. Not dice, so unchanged: the NPC generator, names, shop stock and the
  shuffle of tied NPCs (the owner's earlier rule).
- `app/domain/tablerolls.py` replays the rolls entered so far on each request and stores nothing. A roll is kept
  after a correction only while the same question on the same die still comes up.
- Loot Drops changes: only entries the remaining value covers are on the table, and each item comes up once, so no
  roll is wasted; the coin mix is now fixed for a given value (no random variety, no electrum).
- **Four base coins** (owner, same day): every campaign, new or old, uses platinum, gold, silver and copper
  (`BASE_COINS` in `app/services/templates.py`; the owner said "the original 4" without naming them). They can't be
  edited, renamed or switched off while Currency is parked. On start, older
  gold-only campaigns get the missing coins; custom currencies in use stay.
- **Electrum is content-pack data** (owner, same day: "make electrum forgotten realms pack data"). It is in use only in a
  campaign running on a pack (or template) that lists `ep` in its `coins`, or where someone still holds some. New
  campaigns, imports, the demo, generated loot and coin forms don't offer it otherwise. `templates.settle_coins` keeps
  this true at start, on import and when a campaign's packs change. Its exchange rate still comes from the SRD snapshot.
- **Categories** (owner, same day): add-ons under Coming soon keep their categories there. The Shard tracker moved to a
  new category, Story, on the Add-ons page and in the side menu.

## Remember me on the sign-in page (2026-12-23)

- Owner: "The website should have a remember me option." Ticked by default, because everyone was already kept signed in
  for 30 days. Unticked: a cookie that goes when the browser closes, and a server-side session of 24 hours at most
  (some browsers restore such cookies when they reopen, so the server's limit is the real guarantee).
- The choice travels with the sign-in link (`login_tokens.remember`) or the Google state cookie, and an email-change
  link keeps the current session's choice.
- Later that day the owner raised the remembered sign-in from 30 to 90 days (`SESSION_DAYS`), counted from sign-in.
  Sessions started before the change keep their 30 days.
- **One list per category** (owner, same day; replaces the separate Coming soon section): each category on the Add-ons
  page expands and collapses, and lists active, inactive, then coming soon add-ons, by name. Checkboxes at the top
  filter by any mix of the three. Closed categories and the filter are remembered in the browser.

## Renamed to "Dragon Tablet" (2026-12-23)

- Owner: "I got the domain: dragontablet.com. I need to rename the project to Dragon Tablet everywhere I can." This
  replaces "Dungeon Tablet" (2026-12-15) in the app, emails, docs, start scripts, download names and the
  Linux server install (folders, service, `dragon` user). The GitHub repo keeps its old name until the owner renames it
  in GitHub's settings; links in the code change after that.
- `deploy/linux/install.sh` moves a server installed under the old name, after a backup, keeping settings and data.
- Kept, because saved files, saved campaigns or open browsers depend on them and nobody sees them: the format names
  inside files (`dungeon-tablet-book/1`, `-pack/1`, `-campaign-file/1`, `character-tablet-campaign/1`, `-export/1`),
  the food keys (`dungeon-tablet_food_...`), the `X-Character-Tablet` header and the `character-tablet.*` browser
  settings. Older entries in this file and in the Communication Tunnel keep the name used at the time.
- Internet access (owner chose Cloudflare Tunnel, 2026-12-23, over a router port or Tailscale): `deploy/linux/tunnel.sh`
  installs cloudflared from pkg.cloudflare.com and runs it as `dragon-tablet-tunnel` (DynamicUser, token from a
  root-only env file as TUNNEL_TOKEN, so it never appears in the process list). The app binds to 127.0.0.1 and
  sign-ups become invite-only. Optional Cloudflare Access gate documented in `docs/cloudflare-tunnel.md`.
- Gate allow list (owner chose option B, 2026-12-23): invite links now go to `/api/join/<token>`, a server-made page
  outside the Access gate (Bypass app on that path) where the invitee types their email; the app appends it to a
  Zero Trust email list via the API (`services/cf_access.py`, token with only Zero Trust Edit) and removes only
  emails it added (`access_grants`) when the account is deleted or leaves its last campaign. Without the CF_*
  settings the join page just forwards to `#/invite/<token>`.

## dragontablet.com and independent servers (2026-12-23)

- Owner: the domain leads to a main page, and anyone can download the app and run their own server. Owner chose: hosts
  use their own domain for now ("streamlined for the user"), with room to hand out name.dragontablet.com later.
- `install.sh` asks for the server's address on a new install. A handed-out name would be one more answer there; the app
  itself only knows `PUBLIC_URL`, so nothing in it changes.
- `go-online.sh` is a setup wizard (owner: "It should be a setup wizard"). Each host uses their own Cloudflare account,
  tokens and server; the owner carries none of their tokens, traffic or costs. It uses `cloudflared tunnel login` for the tunnel and DNS,
  because Cloudflare's pre-filled token links have no key for tunnels. That login is deleted when the script ends. A
  second, pre-filled token covers Access and Zero Trust only, and stays in the env file for the invite list. The gate is
  made before the DNS record, so the app is never reachable without it.
- First real run (2026-12-24): the wizard vanished at the token question. A Ctrl+C there does exactly that, and it's the
  usual reflex for copying a link. Now one Ctrl+C explains and keeps waiting, a second one stops, and every other exit gives
  a reason. A half-finished setup keeps its Cloudflare login (root only) and accepted token, so a rerun carries on.
- Real run (2026-12-24): step 3 looped on "Zero Trust isn't switched on" while it was on, because the wizard read every
  error as "off". Now only a 404 or Cloudflare's `not_enabled` (a 403) means off, a 400 means the token itself is
  unreadable, and Cloudflare's own words are always shown. Tokens saved by hand are cleaned of invisible characters.
- Without an address, `go-online.sh` opens a menu (owner's request, 2026-12-24): initial setup, update tokens, token
  status. With one it goes straight to the setup, as before. Status (`token_status.py`) uses each token against its own
  service instead of looking at whether one is saved, and "can't tell" (no answer) is kept apart from "not working".
  Google has no way to check a secret, so a made-up code is traded in and the kind of refusal tells.
- The tunnel runs from its token with `TUNNEL_URL` in `tunnel.env`, so it needs no route in the dashboard.
- The scripts read `/etc/dragon-tablet/env` line by line instead of sourcing it: `SMTP_FROM=Name <address>`, as the guide
  suggests, isn't valid shell and stopped `tunnel.sh` and `https.sh`.
- `site/` is static. Owner chose Cloudflare's free static hosting over GitHub Pages and the home server, so the page and
  download stay up when a home server is off. Setup is in `site/README.md`.

## Account roles: Admin and DM (2026-12-24)

- Owner: "Make a account role: Admin. Only an Admin can add new DMs. Admins can be added through the server management."
- Read as: being a DM is a role on the account (`users.is_dm`), given only by an Admin (`users.is_admin`). It is needed to
  create, import or restore a campaign, install the demo campaign, use a DM recovery key, or become a DM of someone
  else's campaign. Rules in `services/roles.py`; every path that makes a DM goes through it.
- A DM who isn't an Admin can still add a co-DM who is a DM already: that isn't a new DM. When an Admin adds someone
  to a campaign as a DM, that account gets the role. DM invite links are Admin-only, since a link can reach anyone.
- Admins are made only by the server tool (`app.accounts`: `manage-accounts.bat`, `deploy/linux/accounts.sh`), never over
  the API. `go-online.sh` makes the owner's email an Admin. Admins see user names and IDs, not emails or campaigns.
- Updating: accounts that already run a campaign become DMs. Nobody becomes an Admin by themselves. Taking the DM role
  away leaves the campaigns an account runs with it.
- Campaigns with no DM (the sample) now go to the first Admin or DM instead of the first person to sign in.

## One DM per campaign, and Co-DMs (2026-12-25)

- Owner: "Every campaign has a DM and they can add or remove Co-DMs and players. Co-DMs can add or remove players and
  manage campaigns." Then: "Anyone can be made a co DM if the campaigns main dm makes them one. The DM role is specific
  to campaign."
- This replaces the account-level DM role of 2026-12-24. What an Admin switches on an account is now "can create
  campaigns" (creating one makes you its DM). The database column is still called `is_dm`.
- A Co-DM is a membership with role "dm" and `co_dm` set, so everything a DM may open stays open to Co-DMs. Our choice:
  deleting the campaign and making its recovery key (which hands the campaign over) stay with the DM.
- Updating: in a campaign with several DMs, the one who has been in it longest (normally its creator) is the DM and the
  others become Co-DMs.
- The DM can't leave or be removed. A recovery key or `python -m app.recover` makes someone else the DM, and the old DM
  becomes a Co-DM. When the DM's account is deleted, the longest-standing Co-DM becomes the DM.

## Releases for new hosts, and one-person invites (owner, 2026-12-28)

- The dragontablet.com installer installs a **release**, a git tag named `vYYYY.MM.DD` (`.N` for a second one that
  day), not the newest commit on `campaign-app`. So a push isn't on new hosts until someone tags a release. A host
  installed from a release is checked out at that tag, and `update.sh` moves it to the newest release (or
  `RELEASE=v…`). Installs without `RELEASE` still follow `BRANCH`, for development. How to cut one: `site/README.md`.
- An invite link sent to one email address lets only that address onto the Cloudflare gate's allow list
  (`app/api/join.py`). Links made without an address are for a group and still take any address, up to 5 per link.

## One sign-in behind the Cloudflare gate (2026-12-28)

- Owner: "it requires a cloudflare sign in AND an account sign in which I do not like", then "I only want one sign in and
  I want to limit risks." So the gate stays, and the app takes the person's identity from it. The alternative, dropping
  the gate, would keep 90-day sign-ins but let strangers reach the server.
- `app/auth/access.py` checks Cloudflare's signed token (signature, audience, issuer, expiry) on every request instead of
  trading it for a session, so signing out, switching email and the gate's expiry can't disagree with a second session.
  Through the gate, a leftover app session is ignored. A request that didn't pass the gate still gets the app's own
  sign-in, which keeps home-network servers and other hosts unchanged.
- Cost: a new code at least once a month (Cloudflare's longest session), so the 90 days don't apply there.
- New accounts still need an invite when sign-ups are closed, and are only made when the person presses "Create my
  account" (it shows the email, so a wrong address is noticed). An account waiting to be deleted stays closed until its
  owner presses "Keep my account".
- The installed app opens from its saved copy and never meets the gate, so when the gate's sign-in has run out the app
  sends the browser to `/api/auth/enter`, which does, and which leads back to the same page.
- PyJWT (with cryptography) checks the signatures. We don't write our own.
- `one-sign-in.sh` turns it on, `one-sign-in.sh off` undoes it. It's a step the owner runs, not part of an update.

## Sign in from dragontablet.com (2026-12-28)

- Owner: "a sign in button that asks for the server address and it connects them to that server's login page if a valid
  server is found." The front page keeps no accounts and no list of servers, and doesn't show the owner's own server.
- The check is `GET /api/join/hello`, which answers `{"app": "dragon-tablet"}` to anyone. It's under `/api/join` because
  hosts already leave that path outside their Cloudflare gate, so nobody has to change a setting. It adds no version or name.
- The address comes only from typing or from this browser's memory, never from a link, so the page can't be used as an
  open redirect. Servers without https (home network) can't be checked from an https page; the box says what to do instead.
- Each host chooses (owner: "servers have the option to be accessible through the dragon tablet sign in with the address
  or not"). `go-online.sh` asks during setup, with yes as the suggested answer, and its menu can change it. A server
  whose host was never asked doesn't answer. No isn't a hiding place: the address itself still works.
- "I want to eliminate as much manual setup as possible for future server owners": the wizard already turns on one sign-in
  for new hosts, so a new host runs only the installer. The menu covers both choices for existing servers.

### Short server names (2026-12-30)

- Owner: "I need a server name that I can choose and that is easy to enter." Of three options they chose "Any host picks
  one in the wizard". So dragontablet.com now does keep a list, of names and addresses only. This replaces "no list of
  servers" and "no name" above.
- No accounts or passwords for names. The server itself says which name it wants (`/api/join/hello`), and the list only
  repeats what a server says about itself. The rules are in `site/README.md`.
- The owner settles disputes over names, with `BLOCKED` in `site/worker/rules.js`. Game traffic never passes through.
- It runs on the owner's free Cloudflare plan, which stops at its limits instead of billing.

## Windows installs its own tools (2026-12-29)

- Owner: installing uv and Node.js "should be done in the windows installer". There is no separate installer program;
  `start-app.bat` is what people open, so it does the job through `deploy/windows/get-tools.bat` (also used by
  `manage-accounts.bat`, for uv only). It installs only what's missing, with winget, from winget's own source.
- winget's exit code is ignored on purpose (it reports an error for "already installed"); the script checks for the tool.
- The browser opens when both servers answer, not after a fixed 8 seconds, because a first start downloads packages.
