# Character Tablet

A fast, phone-first, offline-capable character sheet that **works with the 2024 SRD rules**
(SRD 5.2.1). Installable PWA, no accounts, all data stays on your device.

*Unofficial fan tool. Not affiliated with or endorsed by Wizards of the Coast.*

## Quick start
```
npm ci
npm run dev
```
See `CLAUDE.md` for project rules and commands, `PLAN.md` for the roadmap.

## What it does
- Multiple characters: guided creation (species, background with ability increases and origin feat,
  class, subclass, level, abilities, languages), duplicate, delete with undo, JSON import/export.
- Auto-calculated sheet (abilities, saves, skills with expertise, AC, initiative, passive Perception,
  spell DC/attack, weapon attack numbers). Tap any number to see the calculation and override it.
- One-handed play mode: HP pad, temp HP, conditions, exhaustion, death saves, Hit Point Dice,
  limited-use features, spell slots, concentration, Short/Long Rest, history with undo.
- Spellbook, inventory (SRD equipment, magic items, user-created items, attunement, coins, weight),
  level-up helper, print layout, offline SRD reference browser.
- User-created species, backgrounds, classes, subclasses, features, feats, spells, and items with
  structured effects, always labeled "User-created".
- No dice rolling, no virtual tabletop, no chat: the app shows numbers, you roll your own dice.

## Tests
```
npm run check        # typecheck + lint + unit tests + build
npm run e2e          # Playwright smoke + axe accessibility tests, phone and desktop (after build)
```

## Licenses
- Code: AGPL-3.0 (`LICENSE`).
- SRD 5.2.1 data in `src/data/srd/snapshot/`: CC-BY-4.0. This work includes material from the
  System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at
  https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution
  4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.
- Fonts and assets: see `CREDITS.md`.

## Deploying
Pushing to `main` runs `.github/workflows/deploy.yml`, which tests, builds, and publishes to GitHub
Pages (one-time setup: Settings → Pages → Source: "GitHub Actions"). The site lives at
`https://<user>.github.io/<repo>/` and works from that subpath because routes use the URL hash.

`npm run build` produces a static site in `dist/` for any other static host. Set `VITE_SOURCE_CODE_URL` to your public
repository URL when building (the footer links to it, as AGPL requires).
