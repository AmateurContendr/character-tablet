# Decisions

## Campaign manager draft

- **Defaults taken from the brief**: TypeScript, SQLite via SQLAlchemy, responsive PWA, 2014 SRD, no logins
  (role switcher). The app keeps its name, "Character Tablet".
- **SRD 5.1 via Open5e `srd-2014`.** The snapshot script filters by each entry's own document key and checks the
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
