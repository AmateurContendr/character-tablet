# Companion (placeholder name)

A fast, phone-first, offline-capable character sheet that **works with the 2024 SRD rules**
(SRD 5.2.1). Installable PWA, no accounts, all data stays on your device.

*Unofficial fan tool. Not affiliated with or endorsed by Wizards of the Coast.*

## Quick start
```
npm ci
npm run dev
```
See `CLAUDE.md` for project rules and commands, `PLAN.md` for the roadmap.

## Licenses
- Code: AGPL-3.0 (`LICENSE`).
- SRD 5.2.1 data in `src/data/srd/snapshot/`: CC-BY-4.0. This work includes material from the
  System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at
  https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution
  4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.
- Fonts and assets: see `CREDITS.md`.

## Deploying
`npm run build` produces a static site in `dist/`. Set `VITE_SOURCE_CODE_URL` to your public
repository URL when building (the footer links to it, as AGPL requires).
