# CLAUDE.md: working rules for this repository

"Companion" (placeholder name, set in `src/config.ts`) is an open-source, mobile-first,
offline-capable PWA character sheet that works with the 2024 SRD rules (SRD 5.2.1).

At the start of every milestone: re-read this file and `PLAN.md`. `PLAN.md` is the source of truth
for what is done and what is next.

## Legal rules (NON-NEGOTIABLE)

1. The ONLY D&D content in the repo and the app is the **SRD 5.2.1** (2024 rules) by Wizards of the
   Coast, licensed CC-BY-4.0.
2. It is sourced from the **Open5e API v2**, restricted to the document key **`srd-2024`**
   (verified: Open5e names it "System Reference Document 5.2", publisher Wizards of the Coast,
   license cc-by-40). `scripts/snapshot-srd.mjs` fetches only that document and writes static
   JSON to `src/data/srd/snapshot/`. Several Open5e endpoints IGNORE the document filter and
   return other publishers' content, so the script filters every entry by its own
   `document.key`. **The deployed app never calls Open5e at runtime.**
3. **Never write game content from memory or training knowledge.** Every rule, table, class
   feature, spell, item, or number used by the rules engine or shown in the UI must come from the
   snapshot, with a comment naming the SRD section/entry it came from (e.g.
   `// SRD 5.2.1 › Playing the Game › Proficiency › "Proficiency Bonus" table (rulesets/srd-2024_proficiency)`).
   If something is not in the snapshot, do not invent or recall it: record it in
   `KNOWN_LIMITATIONS.md` and support manual entry instead.
4. Never scrape, call, or reference D&D Beyond (the only exception is the attribution URL, which
   must be quoted verbatim). Never add non-SRD official content (PHB text beyond the SRD,
   adventures, setting lore). Anything beyond the SRD is **user-entered custom data**, labeled
   as user-created.
5. Attribution (verbatim, About/Legal page + footer) lives in `src/config.ts` as `SRD_ATTRIBUTION`:
   > This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.
6. No D&D logos or trade dress, no implication of Wizards endorsement. Show the "unofficial fan
   tool" disclaimer. No Wizards trademarks in the app name, package names, or domain. Describe
   compatibility in plain words: "works with the 2024 SRD rules".
7. Code is **AGPL-3.0** (`LICENSE`); SRD data stays CC-BY-4.0. Footer shows a visible
   "Source code" link driven by `SOURCE_CODE_URL` in `src/config.ts`.
8. Contributions may not include non-SRD content (see `CONTRIBUTING.md`).
   `src/data/srd/snapshot.test.ts` fails if the snapshot contains any entry from another document.
9. No analytics, trackers, third-party scripts, or CDN assets. Fonts/assets are self-hosted and
   listed in `CREDITS.md` (open licenses only, e.g. OFL).

## Stack

Vite + React + TypeScript (strict) · React Router · Tailwind CSS v4 · Dexie (IndexedDB) ·
vite-plugin-pwa · Vitest · Playwright (smoke tests at phone and desktop widths).
Static output only; dependency versions are pinned exactly in `package.json`.

## Layout and conventions

- `src/config.ts`: app name, source URL, attribution, version. Rename the app here only.
- `src/data/srd/`: the ONLY module that touches snapshot JSON. UI imports from `@/data/srd`.
- `src/rules/`: pure rules engine (no React, no Dexie, no Date.now). All calculations live here
  and are unit-tested. Every SRD-derived number names its SRD source in a comment.
- `src/model/`: character schema, `schemaVersion`, migrations, vitals operations, op log,
  per-field LWW values, tombstones.
- `src/store/`: repository interface (`CharacterRepository`) + Dexie implementation. UI never
  imports Dexie directly.
- `src/ui/`: React components/routes. Routes are lazy-loaded.
- Custom (user-created) content is first class: same shapes as SRD entries plus `source: "custom"`,
  always labeled "User-created" in the UI.
- Never build: dice rolling, virtual tabletop, roleplay/AI chat.
- Touch targets ≥ 44px, no hover-only interactions, WCAG AA contrast, semantic HTML.

## Commands

```
npm run dev          # dev server
npm run typecheck    # tsc --noEmit
npm run lint         # eslint
npm test             # vitest run
npm run build        # production build (static, in dist/)
npm run e2e          # playwright smoke tests (phone + desktop), uses the built app
npm run snapshot     # re-fetch SRD 5.2.1 from Open5e (needs network to api.open5e.com)
```

Each milestone ends with typecheck, lint, tests, and build passing, then a git commit.
Record decisions in `DECISIONS.md` and gaps in `KNOWN_LIMITATIONS.md`.
