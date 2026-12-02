# PLAN.md (source of truth)

Re-read `CLAUDE.md` and this file at the start of every milestone. Each milestone ends with
typecheck + lint + tests + build passing and a git commit.

## Run A: local-only app (this run)

### M1: Scaffold, theme, PWA, navigation, legal pages, license files
- [x] CLAUDE.md, PLAN.md, DECISIONS.md, KNOWN_LIMITATIONS.md, CONTRIBUTING.md, CREDITS.md
- [x] LICENSE (AGPL-3.0) + note that SRD data is CC-BY-4.0
- [x] Vite + React + TS strict, pinned deps, ESLint, Vitest
- [x] Tailwind v4 theme: parchment (light) + candlelit (dark), self-hosted OFL fonts
- [x] App shell: bottom nav (phone), sidebar (wide), footer with attribution + Source code link
- [x] Lazy routes: Home, Characters, About/Legal, Privacy, Settings
- [x] PWA: manifest, icons (original), service worker precache, offline after first load
- [x] `src/config.ts` single app-name constant

### M2: SRD snapshot, data module, tests
- [x] `scripts/snapshot-srd.mjs`: fetch only `srd-2024`, strict per-entry document filter, trim, write JSON
- [x] Commit snapshot JSON + `meta.json` (fetch date, counts, source)
- [x] `src/data/srd` typed interface (classes, subclasses, species, backgrounds, feats, spells,
      weapons, armor, items, magic items, creatures, conditions, rules, parsed tables)
- [x] Completeness test (12 classes / 12 subclasses / 9 species / 4 backgrounds / 17 feats + non-empty
      spells, equipment, magic items, creatures, conditions)
- [x] "No other document" test (fails if any entry is not `srd-2024`)
- [x] Record Open5e findings in DECISIONS.md / KNOWN_LIMITATIONS.md

### M3: Character model, migrations, operation layer, rules engine
- [x] Character schema with `schemaVersion`; migration framework + tests
- [x] Split: sheet record vs vitals record
- [x] Vitals operations (damage, heal, tempHp, spendSlot, restoreSlot, add/removeCondition,
      exhaustion, deathSave, spendHitDie, useResource, concentration, rest) with
      opId/timestamp/deviceId, op log, deterministic replay
- [x] Per-field LWW values with timestamps for sheet fields; tombstones for deletions
- [x] Repository interface + Dexie implementation (+ in-memory for tests)
- [x] Pure rules engine: ability mods, PB, saves, skills (+expertise), AC, initiative, passives,
      spell DC/attack, weapon attacks, slots, resources, HP; override layer (set / bonus)

### M4: Character sheet UI, creation flow, custom entries
- [x] Character list: create, duplicate, delete (tombstone), import/export JSON
- [x] Guided creation: species → background (ASI + origin feat) → class → subclass → level → abilities
- [x] Sheet: abilities, saves, skills, combat stats, features, proficiencies, notes
- [x] Custom entry editor (species, background, subclass, feature, feat, spell, item) with effects
      (bonuses, resources, proficiencies), labeled "User-created" (spell and item editors are surfaced on the Spells and Gear pages in M5)
- [x] Tap-to-override on every computed value; overridden marker; reset

### M5: Play mode, spells, inventory, rests, durability, polish
- [x] Play mode: HP/temp/max, damage/heal pad, conditions, exhaustion, death saves, hit dice,
      resources, slots, concentration, short/long rest. Bottom-anchored, large targets
- [x] Spellbook: cantrips/known/prepared, slots, detail bottom sheet from snapshot
- [x] Inventory: SRD items + custom, equip, attunement, currency, weight
- [x] Level-up helper (what changes at next level)
- [x] Print-friendly layout
- [x] Durability: storage.persist() status, install prompts (iOS/Android), backup reminder +
      last-backed-up date, one-tap export per character + all, guest-mode note
- [x] Playwright smoke tests (phone + desktop), a11y pass, Lighthouse check
- [x] Final report

## Run B: accounts, sync, campaigns (next run, do NOT start in Run A)

### B1: Backend
- [ ] Self-hosted **PocketBase** (default) with collections: users, characters (sheet), vitals,
      ops, campaigns, memberships, shares
- [ ] API rules: owner-only sheet; vitals readable by campaign DM/members per share settings
- [ ] Remote implementation of `CharacterRepository`

### B2: Discord login
- [ ] PocketBase OAuth2 provider: Discord; link local guest data to the account on first login
- [ ] Device ID ↔ user mapping

### B3: Sync
- [ ] Push local op log (vitals) + LWW field changes (sheet) since last sync cursor
- [ ] Pull remote ops; merge by (timestamp, deviceId, opId) order; replay to rebuild vitals
- [ ] Tombstone propagation and garbage collection policy
- [ ] Conflict UX for sheet fields (LWW by default, show "changed on another device")
- [ ] Offline queue + retry; realtime subscription when online

### B4: Campaigns and sharing
- [ ] Create/join campaign (invite code), roles: DM / player
- [ ] Per-character sharing: vitals to DM, full sheet optional

### B5: DM live view
- [ ] Party dashboard: HP, temp HP, conditions, exhaustion, death saves, concentration (realtime)
- [ ] Read-only sheet view for shared characters

### B6: Deployment docs
- [ ] Static frontend hosting docs; PocketBase on a small VPS / Docker; backups; Discord app setup
- [ ] Privacy page update (what is stored server-side), data export/delete
