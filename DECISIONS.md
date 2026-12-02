# DECISIONS.md

Decisions made autonomously during Run A, newest last within each section.

## Project setup
- **Location / name**: app name "Character Tablet" (short name "Char Tablet" for home screens), package
  `character-tablet`, both from `src/config.ts`. Renamed from the placeholder "Companion" before first release.
- **TypeScript 6.0.3** (not 7.x): typescript-eslint 8.74 supports `<6.1`. All dependencies pinned exactly.
- **Playwright 1.63.0** pinned to match the Chromium preinstalled in the dev container.
- **Tailwind v4** via `@tailwindcss/vite`; design tokens as CSS variables so both themes share classes.
- **HashRouter** (`createHashRouter`) so the static build works on any host without rewrite rules
  (GitHub Pages, S3, Netlify). Run B can switch to browser history if the host supports fallbacks.
- `base: './'` in Vite so the build works from any sub-path.
- **Source code URL** comes from `VITE_SOURCE_CODE_URL` at build time, with a placeholder default
  `https://github.com/character-tablet/character-tablet`. **Set this before deploying** (AGPL §13).
- `npm audit` reports moderate advisories in `workbox-build` → `glob` → `minimatch` (build-time only,
  not shipped to users). The suggested fix downgrades vite-plugin-pwa to 1.x; we keep 2.0.0.
- Service worker uses `registerType: 'prompt'`; an in-app banner offers "Reload" when an update is
  ready, so a user mid-session is never force-reloaded.
- Fonts: Cinzel (display) + EB Garamond (body), OFL, self-hosted. Numbers use lining tabular figures
  for legibility.
- Theme colors: parchment (light) and candlelit (dark). Text/background pairs chosen for WCAG AA:
  ink `#2b1d12` on paper `#f4ead5` and card `#fbf6ea` (>12:1), ink-soft `#5a4430` on paper (~7:1),
  accent `#7a2b17` on paper (~8:1) / accent-ink on accent (~9:1); candlelit ink `#f2e6cc` on `#18120d`
  (>14:1), accent `#e8a95c` on `#18120d` (~9:1).

## SRD data source (M2)
- **Open5e document key verified: `srd-2024`.** Open5e names it "System Reference Document 5.2",
  publisher Wizards of the Coast, license `cc-by-40` only, game system "5th Edition 2024". The
  script asserts this metadata before fetching. We present it as SRD 5.2.1 (the attribution the
  brief requires).
- **The official SRD 5.2.1 PDF was not used for verification.** It is hosted on D&D Beyond, which
  CLAUDE.md rule 4 forbids calling. Instead the completeness test cross-checks the snapshot
  against the SRD's own text inside the snapshot (e.g. the species list in "Character Creation ›
  Choose a Species", class Proficiency Bonus columns vs the Proficiency Bonus table, full-caster
  slot tables vs the Multiclass Spellcaster table).
- **Counts found** (document `srd-2024`): 12 classes + 12 subclasses (one each), 9 species,
  4 backgrounds, 17 feats, 339 spells, 38 weapons, 13 armor entries (12 armor + Shield), 203 items,
  760 magic-item entries (≈400 distinct items; Open5e expands variants such as "Adamantine Armor
  (Breastplate)"), 331 creatures, 15 conditions, 11 rulesets with 56 rules, 17 weapon properties,
  30 services. These match the brief's expectations, so **no fallback to the SRD text was needed**.
- **Open5e endpoints that ignore `document__key`**: `items` (mixed in 237 `srd-2014`),
  `magicitems` (499 `srd-2014` + 1063 `vom`/Kobold Press), `weapons` (37 `srd-2014`), `skills`,
  `conditions`, `itemcategories`. The script filters each entry by its own `document.key`;
  `snapshot.test.ts` fails on any non-`srd-2024` entry or nested reference.
- **Conditions**: Open5e has no `srd-2024` condition objects, but each shared condition carries a
  `descriptions[]` entry tagged `srd-2024`. We keep only that text (15 conditions incl. Exhaustion);
  the parent object (document `core`, 2014 game system), its icon, and other descriptions are dropped.
- **Skills / abilities / languages**: not available as `srd-2024` objects; parsed from the SRD rules
  text instead (Skills table, Ability Descriptions table, Standard/Rare Languages tables).
- **Open5e data quirks, fixed by preferring SRD text** (all in `src/data/srd/derive.ts`):
  - Class `saving_throws` fields are wrong for several classes (e.g. Fighter lists Dexterity/Strength);
    we parse "Saving Throw Proficiencies" from each class's Core Traits table (SRD text).
  - Shield has armor `category: "heavy"`; treated as its own Shield category (by key).
  - Druid column `srd-2024_druid_wild-shape-uses` is labeled "Cantrips Known"; relabeled from the
    matching SRD feature name ("Wild Shape").
  - Fighter "Weapon Mastery" column has a duplicate level-1 row (collapsed).
  - "Bard Subclass" feature has no level; subclass level falls back to the subclass's first feature level.
  - Wizard core-traits text spells "In sight"; skill matching ignores whitespace.
- **Resource recharge** (short/long rest) is parsed from the linked SRD feature sentence
  ("regain one expended use when you finish a Short Rest, and ... all ... Long Rest"); users can
  still edit counters manually.
- **Ranged weapons** = weapons with the Ammunition property. Thrown weapons count as melee (SRD
  Thrown property: "use the same ability modifier ... that you use for a melee attack").
- **Loading**: small datasets (classes, species, backgrounds, feats, equipment, conditions, rules)
  form one lazily loaded "core" chunk; spells, magic items, and creatures are separate chunks. All
  are precached by the service worker, so everything works offline after first load.
- The snapshot script needs `NODE_USE_ENV_PROXY=1` when run behind an HTTPS proxy (Node fetch).

## Character model, sync-readiness (M3)
- **Two records per character**: `SheetDoc` (full sheet) and vitals (`StoredVitals` + op log). Run B
  can give them different sharing permissions.
- **Sheet = flat map of LWW registers** `{ v, t, d }` keyed by field (`name`, `classes`, ...) or
  collection item (`inventory/<id>`, `spells/<id>`, `custom/<id>`, `overrides/<statId>`, ...).
  Merge is per key: newer timestamp wins, device id breaks ties. Concurrent edits to different
  items never conflict. Lists that are edited as a whole (`classes`, `languages`, `currency`) are
  single registers (whole-value LWW).
- **Tombstones**: deleting a collection item writes `{ del: true }`; deleting a character sets the
  `deleted` register to true. Nothing is physically removed (except `purge`, unused in the UI), so a
  deletion propagates in Run B. `purgeTombstones(before)` exists for later GC once all devices sync.
- **Vitals ops** carry `id` (UUID), `ts` (monotonic per device), `deviceId`, `characterId`. Total order
  is (ts, deviceId, id). State = deterministic fold; ops carry needed context (`hpMax`, rest plan)
  so replay gives the same result on any device. HP is stored as `damage` (max − current) so a level-up
  that raises max HP does not make a healthy character look hurt.
- **Undo** removes an op and replays (local only). In Run B undo of a synced op must become a
  compensating op instead (noted in PLAN).
- **Device id** is a random UUID stored in IndexedDB meta. Clocks are monotonic per device to keep
  LWW ordering sane under clock adjustments.
- **Schema versioning**: `schemaVersion` on every sheet/bundle; `migrate()` applies registered
  N→N+1 migrations, rejects newer data with a readable message. Dexie's own DB version is separate.
- **Export format**: `{ format: "character-tablet-character", schemaVersion, characters: [{ sheet, vitals: { base, ops } }] }`.
  Import merges by id (LWW + op union) or imports as a copy with new ids.
- **Repository port** `CharacterRepository` with `DexieRepository` (app) and `MemoryRepository` (tests);
  `CharacterService` holds the logic and serializes writes. Changes are broadcast to other tabs with
  `BroadcastChannel`.

## Rules engine (M3)
- Pure functions in `src/rules/`, input = sheet + vitals + SRD data, output = `Stat`s with parts
  (breakdown) and optional override (`set` replaces, `bonus` adds). Every number is either parsed
  from the snapshot or computed with an SRD formula quoted in a comment.
- **Feature effects parsed from SRD sentences** (not hand-entered): Unarmored Defense / Draconic
  Resilience (AC formulas), Dwarven Toughness / Draconic Resilience (HP), Fast Movement / Unarmored
  Movement (Speed; Monk value from the class table column), Jack of All Trades, Alert, Defense,
  limited uses "equal to your Proficiency Bonus / <ability> modifier (minimum of once)", magic item
  "+N bonus to Armor Class / attack rolls and damage rolls", Magic Initiate spellcasting ability.
- **Multiclassing**: automatic saving throws and armor/weapon training come from the first class only
  (the SRD multiclass proficiency details are per class description and not in the snapshot);
  extra training is entered by the user. Level-1 HP only for the first class (SRD rule text).
- **Expertise** = Proficiency Bonus × 2 per the snapshot sentence "the Expertise feature ... doubles
  the Proficiency Bonus for certain ability checks".
- **Exhaustion**: Speed reduction is applied to Speed; the D20 Test penalty is shown as a banner and
  not folded into every modifier (it is a reduction of the roll, applied by the player).
- **Passive scores**: only Passive Perception is computed (the only passive formula in the snapshot).
- **Rests** restore only what snapshot text states (feature recharge sentences, slot sentences,
  Exhaustion, Temporary HP). HP and Hit Point Dice recovery are entered by the user in the rest dialog.

## UI (M4)

- **Creation wizard** is five steps (species, background, class with level/subclass/skills, abilities, languages).
  Every step offers "create your own"; custom entries made there are saved into the new character's `custom` collection.
  The background ability rule (+2/+1 or +1/+1/+1, none above 20) and point-cost table come from `rules` in the snapshot.
- **Editing writes on blur**, not per keystroke, so each field edit is one LWW register write (cheap to sync in Run B).
- **Overrides** open in a bottom sheet from any tappable number (`StatButton`) and show the calculation breakdown.
  Overridden values get an outlined border and a pencil marker; "Reset" deletes the override (tombstone).
- **Skill proficiency** is a separate 44px circle button (cycles none, proficient, expertise) so tapping the number
  still opens the override sheet. Save proficiency is toggled the same way.
- **Feat ability increases**: the feat picker offers per-ability +0/+1/+2 only for feats whose SRD benefit text
  contains "Increase one/two/your … score"; the user chooses, and the engine doesn't validate against the text.
- **Deletion** is a tombstone with an immediate "Undo" (calls `restore`). Import always creates copies when the id
  already exists, so a backup can't silently overwrite edits.
- **Backup reminder** appears when the last full export is older than 7 days (or there has never been one) and can be
  snoozed for 7 days. Persistent storage is requested quietly after the first character is created; the
  Home page shows its status and install instructions (iOS Safari Share menu, Android Chrome menu, or the native
  `beforeinstallprompt` button where the browser provides one).

## Play, spells, gear, polish (M5)

- **Play mode layout**: HP block first, death saves appear only at 0 HP, then slots, limited uses,
  Hit Point Dice, concentration/inspiration, and conditions (active ones shown; full list behind
  "All conditions" so it doesn't push trackers off screen). Damage / Heal / Temp / rests sit in a
  fixed bar just above the bottom nav. Damage and heal use a big keypad bottom sheet (2 taps + digits).
- **Rest dialog** applies recoveries parsed from snapshot text automatically and asks the user for
  HP and Hit Point Dice regained (the general rest rules aren't in the snapshot). "To max" is a
  convenience button, not a rule claim.
- **History/undo** lists the last 30 vitals ops. Undo removes the op and replays (local only; Run B
  must turn this into compensating ops once an op is synced).
- **Casting from the spellbook** spends a slot of the chosen level and, for concentration spells,
  starts concentration in one op batch. No dice are rolled.
- **Spell filter** defaults to the spell lists (Open5e `classes` field) of the character's
  spellcasting classes only.
- **Attunement** is a toggle on items that require it. The app shows the count but doesn't enforce a
  limit (the limit isn't in the snapshot text).
- **Performance**: the character service no longer waits for the SRD core chunk (vitals rules are a
  promise resolved on the first op), the home page is in the main bundle, fonts above the fold are
  preloaded by a tiny Vite plugin, and the page area reserves a screen of height so the footer
  doesn't shift. Lighthouse mobile (simulated throttling, local preview): Home 92, Reference 94,
  New character 95; Accessibility 100; Best practices 100.
- **Accessibility**: axe-core (WCAG 2.0/2.1 A + AA) runs in the e2e suite on all main screens in both
  themes. Tappable numbers expose their visible text in the accessible name plus a hidden hint.
- **Update toast** sits at the top on phones so it never covers the play action bar.
