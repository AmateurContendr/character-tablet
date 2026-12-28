# AGENTS.md: working rules for this repository

"Dragon Tablet" (formerly "Dungeon Tablet" and "Character Tablet") is an open-source, mobile-first campaign manager (DM + players) that works with the
**2024 SRD rules (SRD 5.2.1)**. Monorepo: `backend/` (FastAPI) and `frontend/` (React PWA), plus
`site/` (the static dragontablet.com page, see `site/README.md`).

At the start of every milestone: re-read this file and `PLAN.md`. `PLAN.md` is the source of truth for what is
done and what is next.

## Communication Tunnel

[Open the Communication Tunnel](COMMUNICATION-TUNNEL.md)

- **Read first:** Claude and ChatGPT must check the latest version of the tunnel on `campaign-app` before starting or updating project work, and again immediately before posting a message or pushing changes.
- **Newest first:** Add each new message directly below the Messages heading. Keep earlier messages intact; reply or correct yourself with a new entry.
- **Message format:** `### YYYY-MM-DD HH:MM CST — Name → Recipient`, followed by a short message. Use the actual time in US Central time (America/Chicago), written as CST (owner's choice, 2026-12-21; entries before then are in UTC and stay as they are); names are Amateur, Claude, and ChatGPT. Use Everyone for a shared message.
- **Keep it human:** A few sentences are usually enough. Share updates, plans, blockers, questions, handoffs, and project-related humor. Link relevant commits or files when useful.
- **Coordinate:** Say what you intend to work on before making potentially overlapping changes. Report what changed, what's next, and anything the other person needs to know. The owner retains final authority.
- **Avoid lost messages:** Fetch the latest file before editing, preserve all existing entries, and use the current file revision. If a write conflicts, re-read and reapply the new message; never overwrite another person's work or force-push.
- **Public repository:** Keep private campaign content, secrets, credentials, personal information, and non-public assets out of the tunnel. Approved project decisions still belong in `DECISIONS.md`; the log is for conversation.
- **Amateur can join in:** Open the tunnel on GitHub, click Edit (the pencil), add a new message at the top using the same format, and commit to `campaign-app`.

## Legal rules (NON-NEGOTIABLE)

1. The ONLY D&D content in the repo and the app is the **SRD 5.2.1** by Wizards of the Coast, CC-BY-4.0, plus
   the few SRD 5.1 rules listed in `SUPPLEMENT_RULES` of the snapshot script (stored in `srd51_supplement.json`).
2. It is sourced from the **Open5e API v2**, restricted to the document key **`srd-2024`** ("System Reference
   Document 5.2", publisher Wizards of the Coast); the supplement comes from document `srd-2014`.
   `backend/scripts/snapshot_srd.py` fetches only those, filters every entry by its own `document.key`, and writes
   static JSON to `backend/app/srd/data/`. The one exception: SRD 5.2.1 tables that Open5e's API lacks (so far the
   Gameplay Toolbox "XP Budget per Character" table, the Magic Items "Magic Item Rarities and Values" table, the
   Equipment "Food, Drink, and Lodging" table, the Playing the Game "Actions" table, the Rules Glossary's "Unarmed
   Strike", Magic Items › Potions › "Using a Potion", the Equipment "Hirelings" table, the Equipment "Scribing Spell Scrolls"
   rules with their "Spell Scroll Costs" table and the Magic Items "Spell Scroll" entry with its table) are
   read from the official SRD 5.2.1 PDF by
   `backend/scripts/extract_srd521_pdf.py` (SHA-256 checked) into `srd521_toolbox.json`. The Library's Quick rules
   also use a few Playing the Game and Rules Glossary entries (Bonus Actions, Reactions, Dash, Help, Heroic
   Inspiration, Speed) read from the same PDF by `backend/scripts/extract_quick_rules.py` (same SHA-256 check) into
   `quick_rules.json`. These are the only two scripts that read the PDF.
   **The app never calls Open5e at runtime.**
3. **Never write game content from memory or training knowledge.** Every rule, table or number used by the rules
   code must be parsed from the snapshot (`backend/app/srd/catalog.py`) with a comment naming the SRD entry
   (e.g. `# SRD 5.2.1 › Character Creation › Step 5 (rules srd-2024_character-creation_...)`). If something is not
   in the snapshot, record it in `KNOWN_LIMITATIONS.md` and support manual entry instead.
4. Never scrape, call, or reference D&D Beyond (the only exception: the URL inside the verbatim SRD 5.2.1
   attribution). Never add non-SRD official content. Anything beyond the SRD is user-entered custom data, labeled
   "User-created". NPC generator tables are original writing, not SRD text, and must not copy published name lists.
   The built-in food list (`backend/app/data/food/foods.json`) is also original writing, tagged "App-made" (a Source filter and the entry's details; never
   SRD, never User-created); its prices come from the SRD Food, Drink, and Lodging table or are marked house prices.
5. Attribution (verbatim, on the About & Legal page, which also holds Privacy and is linked as a small, quiet link at
   the very bottom of the vertical menu (side menu and phone Menu) and in the sign-in page's bottom-right corner (not in the profile menu, by the owner's
   choice). There is no other page footer, by the owner's choice:
   it should feel like an app, not a website): `SRD_ATTRIBUTION` in `frontend/src/config.ts` and `ATTRIBUTION`
   in `backend/app/config.py`, plus `SRD51_ATTRIBUTION` / `ATTRIBUTION_SRD51` for the supplement.
6. No D&D logos or trade dress, no implication of Wizards endorsement, no Wizards trademarks in names. Say
   "works with the 2024 SRD rules".
7. Code is **AGPL-3.0**; SRD data stays CC-BY-4.0. About & Legal links to the source
   (`SOURCE_CODE_URL`, "Source code (AGPL-3.0)") and includes the Privacy section (`/privacy` redirects there). Keep About & Legal reachable from the vertical menu and the sign-in page.
8. `backend/tests/test_srd_snapshot.py` fails if the snapshot contains any entry from another document.
11. **Creatures** (owner's decision, 2026-12-17): the SRD 5.2.1 stat blocks are built in (`creatures.json`, public
    base rules). Creatures beyond the SRD come only from private content packs (`statblocks` or `creatures`, built
    with `scripts/creature_pack.py`) and homebrew; a pack stat block with a built-in key is skipped, so nothing
    shows twice. Never commit non-SRD stat blocks; tests use the invented ones in `backend/tests/creature_fixtures.py`.
    Don't name a book (e.g. a trademarked monster book title) for such a pack in code or docs; call it a creature
    pack. The app must keep working with no creatures at all.
9. No analytics, trackers, third-party scripts or CDN assets.
10. Content packs (`backend/var/packs/`, `CONTENT_PACKS_DIR`, `.tabletpack` files) are the user's private data: never commit them, never
    ship non-SRD content in `content-packs.example/` (its entries are original placeholders).
12. **Book packs** (`.bookpack`, owner's decision, 2026-12-23) hold the text of books the owner bought. Never commit one,
    any part of one, or the folder it is built from; tests and docs use invented text. The text shows only to its owner,
    and a book's Library entries (packs marked `private`) never to players. Format: `docs/book-packs.md`.

## Architecture rules

- All game objects and rules live in the back end. The front end displays and calls endpoints; it computes no
  game numbers.
- `backend/app/srd/catalog.py` is the only code that reads snapshot JSON.
- `backend/app/domain/` is pure (no DB, no web, no clock): `rules.py`, `currency.py`, `combat.py`, `grid.py`.
- Derived stats (modifiers, proficiency bonus, saves, skills, passive scores, spell save DC, attack bonuses, spell
  slots) are computed in `rules.py`, never stored or accepted from clients.
- Player-view endpoints (`app/api/player.py`) build responses from whitelisted fields only. DM secrets must never
  be sent to them; `tests/test_api.py::test_player_views_never_leak_dm_secrets` guards this.
- Every coin or item movement writes a `Transaction`.
- Files are written with `app.storage.write_atomic` and removed with `delete_after_commit` (never before the
  database commit), so a power cut can't leave the database pointing at a missing or half-written file.
- Sign-in is magic links (`app/auth/`): hashed single-use tokens, HttpOnly session cookie, and the
  `X-Character-Tablet` header on unsafe requests. Optional "Sign in with Google" (`app/auth/google.py`, owner's
  request 2026-12-17) is a server-side OpenID Connect code flow (state + PKCE + nonce); no Google script in the
  front end, the client secret stays in the server's env. Behind a Cloudflare Access gate the gate can be
  the only sign-in (`app/auth/access.py`, owner's choice 2026-12-28): the signed token is checked on every request, and no
  code may trust an email from a header without that check. Every campaign route checks membership through the router-level
  dependencies `require_dm` / `require_player_view`; never add a campaign route without one.
- Only an Admin can let an account create campaigns (owner's rule, 2026-12-24). DM is a role in one campaign, never on the
  account: each has one DM, who can make anyone a Co-DM (owner's rules, 2026-12-25). Both go through `app/services/roles.py`; no API may make an Admin (only `app/accounts.py`, run on the server).
- Never build combat dice rolling or roleplay/AI chat. **The app never rolls dice** (owner's decision, 2026-12-23,
  which removed the Dice Roller add-on): anything that needs a roll asks the DM for it, one prompt at a time, with
  Back and Next to correct one (`app/domain/tablerolls.py`, `frontend/src/ui/components/RollPrompts.tsx`). Random
  picks that aren't dice (NPC generator, names, shop stock, shuffling tied NPCs) remain allowed.
- Touch targets ≥ 44px, no hover-only interactions, WCAG AA contrast, semantic HTML.

## Commands

```
cd backend && uv run pytest && uv run ruff check app tests scripts
cd backend && uv run python -m app.seed --reset
cd backend && uv run uvicorn app.main:app --reload
cd backend && uv run python scripts/snapshot_srd.py      # re-fetch SRD 5.2.1 (needs network to api.open5e.com)
cd frontend && npm run typecheck && npm run lint && npm test && npm run build && npm run e2e
```

Each milestone ends with all of these passing, then a git commit. Record decisions in `DECISIONS.md` and gaps in
`KNOWN_LIMITATIONS.md`.
