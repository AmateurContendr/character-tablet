# Plan

## Done: campaign manager first draft (branch `campaign-app`)

- [x] Monorepo: `backend/` (FastAPI, SQLAlchemy/SQLite, uv) and `frontend/` (React + TS + Vite PWA).
- [x] SRD 5.1 snapshot from Open5e `srd-2014` (13 races, 12 classes + subclasses, 325 creatures, 736 items,
      319 spells, 15 conditions, rules), with a no-other-document test.
- [x] Rules parsed from the snapshot: ability modifiers, proficiency bonus by level and CR, passive checks,
      spell save DC and attack, concentration DC, coin exchange rates, skills, class saves, spell slots.
- [x] Object model: Campaign, Creature → Player / NPC, Location, Map + Pin, Container, Item, Currency,
      CoinBalance (wallets), Transaction, Encounter + Participant, PlayerNpcNote, LootLogEntry.
- [x] REST CRUD for every object; combat actions; money transfer, exchange, split, trade, item moves; NPC generator.
- [x] Player-safe views (no DM secrets); role switcher (no logins).
- [x] Seed campaign: 3 players, 5 NPCs, 3 mapped locations (+ an inn), containers, items, an encounter.
- [x] Tests: 84 back-end tests (derived stats, currency, combat, NPC generator, API, secret filtering);
      front-end unit tests; Playwright smoke at phone + desktop.
- [x] Five views: DM Campaign, DM Combat, DM Roleplay, Player Combat, Player Roleplay (character).

## Next (suggested)

1. Simple accounts (DM + per-player join codes) so player views can't open DM routes.
2. Live updates (server-sent events) instead of polling in combat.
3. Spell picker from the SRD list; equipment-driven AC; Hit Dice and short/long rest HP rules.
4. Item editing UI (attunement, custom magic items) and drag-and-drop between containers.
5. Encounter loot: one-tap "give to player" from the loot container.
6. Database migrations (Alembic) before the schema settles.
7. Re-enable a hosted deployment (container image) now that the app needs a server.
