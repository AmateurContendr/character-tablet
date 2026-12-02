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
