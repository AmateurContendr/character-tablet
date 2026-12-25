# Plan

## Done: campaign manager first draft (branch `campaign-app`)

- [x] Monorepo: `backend/` (FastAPI, SQLAlchemy/SQLite, uv) and `frontend/` (React + TS + Vite PWA).
- [x] SRD 5.2.1 snapshot from Open5e `srd-2024` (9 species, 12 classes + subclasses, 331 creatures, 203 items,
      760 magic items, 38 weapons, 339 spells, 15 conditions, rules) plus two SRD 5.1 rules, with a
      no-other-document test.
- [x] Rules parsed from the snapshot: ability modifiers, proficiency bonus by level and CR, passive checks,
      spell save DC and attack, concentration DC, coin exchange rates, skills, class saves, spell slots.
- [x] Object model: Campaign, Creature → Player / NPC, Location, Map + Pin, Container, Item, Currency,
      CoinBalance (wallets), Transaction, Encounter + Participant, PlayerNpcNote, LootLogEntry.
- [x] REST CRUD for every object; combat actions; money transfer, exchange, split, trade, item moves; NPC generator.
- [x] Player-safe views (no DM secrets); role switcher for DMs.
- [x] Magic-link sign-in, per-campaign roles (DM / player of a character / co-DM), invites by email.
- [x] Compendium: spell and weapon browser with filters; private content packs labelled "User-created"; upload
      and remove packs from the app.
- [x] Compendium creatures: SRD 5.2.1 stat blocks built in, plus creature packs and homebrew (search, CR range,
      type, size, source; sort by type with a heading per type), full stat block view, and "Add to campaign as NPC"
      for DMs (reuses `npcs/from-statblock`). Creatures beyond the SRD: private creature packs
      (`scripts/creature_pack.py`, full stat blocks; built-in creatures are never duplicated).
- [x] Compendium potions: SRD 5.2.1 potions, oils and philters (Open5e category "Potion"), rarity filter; pack
      items with `"type": "Potion"` show up there too.
- [x] Compendium conditions: the 15 SRD 5.2.1 conditions with full text, searchable by name or text.
- [x] Homebrew (Library › My homebrew): make creatures, spells, weapons and items (incl. potions and food) blank or by
      copying any Library entry ("Copy as homebrew"), edit every field, delete. Stored per account in the database
      (`homebrew_entries`, content-pack shapes), merged into the Library as "User-created · Homebrew (user)", keys
      `homebrew_<id>`; seen by the maker, people who share a campaign with them and their friends; in "Export my data" as a pack.
- [x] Campaign import from one JSON file; campaign menu (top right) and an always-visible DM / Player view badge.
- [x] Seed campaign: 3 players, 5 NPCs, 3 mapped locations (+ an inn), containers, items, an encounter.
- [x] Tests: 103 back-end tests (derived stats, currency, combat, NPC generator, API, secret filtering, sign-in,
      compendium);
      front-end unit tests; Playwright smoke at phone + desktop.
- [x] Five views: DM Campaign, DM Combat, DM Roleplay, Player Combat, Player Roleplay (character).

- [x] Sidebar per view (owner's spec): DM notes, Party (inventory, characters), Current location (NPCs, points of
      interest), Map, Compendium; Player notes, Character sheet, Character inventory (shared, personal), Current
      location (NPCs, points of interest), Map, Compendium. View follows the sign-in; DMs open a player's view from
      the home page. Shared items, DM-only character notes, current location, automatic column upgrades.
- [x] Accounts with user names: sign in with email or user name; unknown email gets "create account" wording and a
      user name step; Campaign settings lists DMs and players by user name.
- [x] Account settings (change user name; change email via a confirmation link to the new address) and DM
      lockout recovery (per-campaign recovery key, co-DMs, `python -m app.recover`).
- [x] Deleting accounts: "Delete my account" (kept 10 days, signing in again keeps it) and the server owner's
      `manage-accounts.bat` / `python -m app.accounts` (deletes at once). About & Legal in the sign-in page's
      bottom-right corner.
- [x] Account roles (owner, 2026-12-24): an Admin chooses who can create campaigns (Account settings › Admin); Admins are added with
      the server's account tool (`manage-accounts.bat`, `deploy/linux/accounts.sh`).
- [x] One DM per campaign, with Co-DMs the DM adds and removes (owner, 2026-12-25).
- [x] Horizontal DM menu; NPC table (search, sort by name/CR, filters) with Combat and Roleplay cards; separate
      Create NPC page; 36 premade characters; campaign export, and import when creating a campaign.
- [x] Compendium bookmarks (every kind of entry), listed in a Bookmarks tab under Notes.
- [x] All navigation in the top menu with section tabs; collapsible account side menu; dark mode plus seven color
      themes in Account settings; DM Player notes tab.
- [x] Lore documents (fonts, backgrounds, per-player sharing), players sharing notes, notification bell.
- [x] Campaign section in the side menu (campaign name to its settings, Campaign Library); personal map packs
      (map-pack/1 import, pan/zoom, typed pins, per-map and per-pin visibility, image switcher), "Export my data"
      ZIP with maps as map packs, offline map images.
- [x] Combat in the top menu: current encounter, planned encounters, encounter history with a log and end summary
      (players see a filtered history); Compendium Items tab (mundane, wondrous, other magic items).
- [x] Add-ons (owner's request): an Add-ons page in the side menu where the DM switches optional tools on per
      campaign; switched-on add-ons get side-menu entries (players' too, unless hidden). Shard tracker (stacked
      layer images from a private tracker pack; DM marks pieces found/lost; players see found pieces and get
      notified). Item commissions (private commission-menu/1 JSON; player requests, DM approval with an optional
      charge, DM orders, naming, delivery to inventory with a transaction). See `docs/addons.md`.
- [x] DM view menu (owner's spec, 2026-12-15): Home · Vault · Notes · Party · Location · Library (campaign title centered in
      the top bar opens the Campaign page; Combat is in the vertical menu); Map is a Location tab in both views, and the player view's Current Location is now Location. Home dashboard (title + settings gear, this campaign's notifications, players at a glance,
      current location). Vault (Items kept hidden until given out, Lore documents, NPCs). Notes (DM notes, Player
      notes per player, Library bookmarks). Party (Overview with pictures and passive Perception, one tab per
      character, Party inventory). Location (any location; Info with nicknames, population, population notes and
      its map; NPCs; Points of interest). Library = the Compendium (Creatures, Spells, Weapons, Items, Potions,
      Food). Character pictures and gender. Old DM addresses redirect.
- [x] Profile menu and Scrying (owner's spec, 2026-12-15): the profile picture replaces the bell (unread count on
      it; hover or tap shows user name, preferred name, user ID, recent unread notifications, Notification History).
      Notification History page with dates. "Scrying" (was the DM's player view) in the side menu: open a player's
      view, and read or delete that player's notifications in this campaign. Add people by email, user name or user
      ID. Demo players (fake accounts at demo.invalid) for up to five characters, added and removed in Campaign
      settings.
- [x] Initiative tracking in Combat: friendly and enemy sides, Automatic (no dice) or entered rolls with three NPC
      modes, players before NPCs on ties, tied NPCs shuffled, drag-and-drop turn order with "*" for out-of-order
      combatants, players can end their own turn.
- [x] Encounter builder: Create Encounter pages (players' side, enemy side from the Library with type and CR
      filters), SRD 5.2.1 difficulty, optional location and loot; encounter list in Combat and Vault › Encounters
      with location filter, sort, preview, Play, Edit and Delete.
- [x] Loot Drops add-on (DM only): Loot Drop object generated from original loot tables by race, class, faction type
      and value in gold (suggested from encounter XP by a labelled house formula); editable table, Save, Vault ›
      Loot Drops; use a drop in Create Encounter. Magic item prices from the SRD 5.2.1 rarity value table.
- [x] Scroll scribe add-on (DM only, 2026-12-16): Spell Scroll item from any Library spell; rarity/DC/attack from the
      SRD 5.2.1 Spell Scroll table, value = 2 × SRD scribing cost + consumed materials (App-made); goes to a player's
      inventory, the party inventory, a location (or its container) or the Vault.
- [x] Shop add-on (owner's spec, 2026-12-15): Shop object (stock, coins on hand, staff from NPCs, location, buy list);
      barter screen (Merchant's goods · Buy · Sell · Your items, running total, confirm step) for the DM (trades at
      once) and players (orders the DM approves; unaffordable ones flagged; accept what the merchant has); inventory
      generator from original shop tables by shop type, location type, wealth and rarity access.

- [x] Friends and campaign invites (owner, 2026-12-15): Account settings › Friends (friend requests by user name,
      email or user ID, accept or decline, friends list; campaign invites from friends). The Campaign page has no
      direct "Give access" any more, only Add a player / Add a DM, sent from the friends list or as an invite link
      (copied, or emailed) that signs the person in or up and joins them once accepted.
- [x] Virtual tabletop in Combat (Tracker / Tabletop / Split view, Full screen, Present on another screen): scenes
      with one map each, shared with chosen players; grid, tokens, ruler, attack and spell ranges, Bloodied tint,
      skull for the dead, fog of war, turn order along the bottom (DM or player ends a turn).
- [x] The tabletop is the **Battle map** add-on (owner's request 2026-12-16): off by default, its own side-menu page,
      and Combat's Battle map / Split view layouts and the player's board only while it is on. Campaigns that already
      had scenes keep it switched on.
- [x] Scrying is an add-on (owner's request 2026-12-16), with an original crystal-orb icon. "Enable for Players"
      gives players a read-only page of their teammates' characters (no notes, backstory, coins, unshared items or
      faction standing; enforced on the server). Existing campaigns keep it on for the DM.
- [x] Self-hosting: crash-safe SQLite settings, atomic uploads, deletes after commit, `app.backup`, storage guide.
- [x] Combat moves (owner, 2026-12-16): the player's Combat page has the Initiative order on the left and their
      numbers (modifiers, saves, ability checks, Speed) and moves on the right: actions (weapon attacks, Unarmed
      Strike grapple and shove, spells, features, Dodge, Dash...), Bonus Actions (drink a potion from the inventory)
      and Reactions. Action (circle), Bonus Action (triangle) and Reaction (!) are tracked and reset when each
      creature's turn starts; Multiattack attacks spend half an action; Haste adds an action for a set number of
      turns. The DM picks any combatant and can restore or remove each resource.
- [x] Calendar and Travel add-ons (owner, 2026-12-16): the Calendar add-on offers the real-world (Gregorian)
  calendar (defaults to this year), calendars from the DM's private content packs (each with its own default year),
  or a custom calendar (number of months, days per month, a day count per month); the DM enters the current year and
  the date starts on the first day of that year. Next/previous day, move on N days, set a date, month grid.
  The Travel add-on works out journey times at each SRD Travel Pace and keeps a journey log; setting out moves the
  calendar on. Players see both read-only when the DM shows them.
- [x] Faction reputation and Relationship map add-ons (owner, 2026-12-16): factions with the DM's own rank ladder
  (renown needed, other requirements, perks), enemies, recruiter, DM notes; each character's renown (awards with a
  reason, logged), membership or enemy status, and rank (the DM promotes once the renown is there; enemies and members
  of hostile factions can't join); import factions from a JSON file. The relationship map links NPCs, player
  characters and factions (ally, friend, family, romance, works for, member of, rival, enemy, other; one-way or both;
  player note, DM note, secret) on a board the DM arranges by dragging or with the arrow keys, with a list of every
  link. Players see their own standing and the links between people they've met.
- [x] Bastion add-on (owner, 2026-12-16): bastions (owner, place, description, DM notes) with special and basic
  facilities (size, what it does, current order, state, staff), hirelings (name, specialty, wage per day, where they
  work; SRD Hirelings table wages offered as minimums), the wage bill per day and for N days (worked out by the
  server), and a bastion event log dated by the Calendar add-on when it's on. Players see shown bastions without DM
  notes or secret events.
- [x] Bastion rules (owner, 2026-12-16): one or more owners (slots from the highest-level owner), App-made
  `bastion-rules/1` rules the DM can change (or a content pack's rules as the campaign default), special facilities
  from the rules, a basic facility purchase menu (cost, build days, free starting facilities), enlarging, orders with
  options (owners can give them too), bastion turns with the whole-bastion order and an event lookup by the DM's roll.
- [x] One Import & export and Dragon Tablet file types (owner, 2026-12-16): `.tablet` (a campaign with its maps),
  `.tabletbackup` (Export my data) and `.tabletpack` (a private content pack). Account settings › Import & export
  has the one Import (it works out the kind from the contents; older `.json`/`.zip` files still work) and every
  export; Create New Campaign keeps "Import a campaign". The scattered data uploads (Library "Add pack file", map
  pack upload, tracker pack, commission menu and factions files) are gone: a `.tabletpack` can carry item pictures,
  creature portraits (copied to NPCs made from them), maps, trackers, factions and commission menus, which each
  campaign adds from its own pages ("From a content pack").

- [x] Account Home and content packs as frameworks (owner, 2026-12-16): Home outside a campaign (Create campaign,
  Upload content pack, Characters, Library, Sign out, campaigns); packs installed per account and picked per campaign
  at creation (Campaign settings changes it), seen by everyone in that campaign; account characters copied into
  compatible campaigns with Save back.

- [x] Journal (formerly Notes) with shared/hidden quests and objective tracking; Session Manager add-on with
      attendance, preparation and recaps; a Timeline page in Calendar with the existing events and published recaps.
- [x] Downtime Manager add-on with daily actions, leisure, overtime, long rests, persistent User-created exhaustion
      and Calendar advancement. Bastion turns become due on calendar week boundaries for DM resolution.
- [x] Roll prompts in place of the Dice Roller (removed 2026-12-23), and Random Encounters add-on
      with campaign-scoped creatures, original habitat suggestions, named NPCs and save to Combat.
- [x] Content pack names need not be unique; independent internal IDs preserve previous campaigns' data on collision.

- [x] Content page (formerly Content Packs): upload both kinds of files, view imported and other DM campaigns,
      and export them directly.

- [x] Add-on category metadata and grouped Add-ons page and side menu: Scheduling, Time, World & Exploration,
      Notes & Trackers, Items, DM Tools and Misc. (fallback). Combat is inherent and always available to campaign
      members; legacy Combat add-on settings are ignored. Journal remains core.

- [x] Shard tracker: table beneath the artwork, Shards/Obelisk modes, Assemble confirmation, DM-only assembled
      preview and Shatter; retained existing inventory and visibility rules.

## Next (suggested)

1. Live updates (server-sent events) instead of polling in combat.
2. Spell picker from the SRD list; equipment-driven AC; Hit Dice and short/long rest HP rules.
3. Item editing UI (attunement, custom magic items) and drag-and-drop between containers.
4. Encounter loot: hand out from the encounter preview (done); a loot step when an encounter ends.
5. Database migrations (Alembic) before the schema settles.
6. Re-enable a hosted deployment (container image) now that the app needs a server.

- [x] Shard tracker inline weight editing, player-only location picker, and Vault-backed activation/deactivation with inventory reconciliation; no duplicate shards on re-enable.
- [x] Hide Combat in the vertical menu pending Play (core feature and routes remain).

- [x] DM Scrying: show the full roster on one page with per-character Scry actions and notification histories.

- [x] Shared DM and player Play section: Exploration and Combat tabs with role-specific dashboards, existing combat routes and visibility intact.

- [x] Current location at the top right of both Play tabs; vertical saving-throw and skill lists.

- [x] Inventory source labels with User-created provenance in item details and exact-name SRD reference metadata; Library displays named sources rather than generic origin badges.

- [x] Consolidate player Character navigation into Play; add a Character sheet edit action, preserve inventory and wallet history, and retain the legacy routes.

- [x] Restore Character as full reference sheet, profile and inventory; Play is limited to active session resources and encounters. Player character changes require DM review and notify all campaign DMs.
- [x] Timestamped player-note log with grouped Central dates, typed notes/messages, change events and DM-only privacy; note histories travel in campaign exports.
- [x] Sending stones add-on: linked pairs, once a day with a free reply, dawn from the Calendar or a DM button, 25-word messages (SRD Sending), notifications to the holder.

- [x] DM Play: full live Exploration tiles for every party member; Combat shows encounter controls and the entire party's live stats, spell slots and participation/turn resources.

- [x] DM Party consolidated into Play › Exploration; roster identity, character creation and details, party inventory and edit approvals remain available. Combat retains encounter tools and links to inventory and approvals. Old Party URLs redirect. Player navigation is unchanged.

- [x] Journal is horizontal-menu only, in both DM and player views (including phone Menu).

- [x] Add-ons page: Coming soon section, disabled for now (owner, 2026-12-23): Battle map, Relationship map, Session Manager, Travel, Item commissions, Scroll scribe, Sending stones, Bastion, Currency, Faction reputation, Downtime Manager.
- [ ] Finish the Coming soon add-ons, then take each one out of `COMING_SOON`.
- [x] Add-ons page: collapsible categories sorted by status then name, with Active / Inactive / Coming soon filter checkboxes (owner, 2026-12-23).
