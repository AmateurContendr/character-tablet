# DECISIONS.md

Decisions made autonomously during Run A, newest last within each section.

## Project setup
- **Location / name**: repo at `companion/`, package `companion-sheet`, app name from `src/config.ts`
  (`APP_NAME = "Companion"`, placeholder).
- **TypeScript 6.0.3** (not 7.x): typescript-eslint 8.74 supports `<6.1`. All dependencies pinned exactly.
- **Playwright 1.63.0** pinned to match the Chromium preinstalled in the dev container.
- **Tailwind v4** via `@tailwindcss/vite`; design tokens as CSS variables so both themes share classes.
- **HashRouter** (`createHashRouter`) so the static build works on any host without rewrite rules
  (GitHub Pages, S3, Netlify). Run B can switch to browser history if the host supports fallbacks.
- `base: './'` in Vite so the build works from any sub-path.
- **Source code URL** comes from `VITE_SOURCE_CODE_URL` at build time, with a placeholder default
  `https://github.com/companion-sheet/companion`. **Set this before deploying** (AGPL §13).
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
