# Contributing

Thanks for helping! Please read `CLAUDE.md` (project rules) first.

## Content rule (hard requirement)

**Contributions may not include any game content that is not from the System Reference Document
5.2.1 (SRD 5.2.1).** That means:

- No text, tables, numbers, class features, spells, items, monsters, species, backgrounds, feats,
  or lore from the Player's Handbook, Dungeon Master's Guide, Monster Manual, adventures, setting
  books, D&D Beyond, or any other non-SRD source. Not even "small" bits from memory.
- No content from other publishers, even if it is openly licensed. The snapshot is restricted to the
  Open5e document `srd-2024` only.
- All SRD content enters the repo only through `npm run snapshot` (`scripts/snapshot-srd.mjs`).
  Do not hand-edit `src/data/srd/snapshot/*.json`.
- Code that uses an SRD rule must cite the SRD section/entry in a comment.
- If the SRD lacks something, the app supports it as **user-created** custom data. Do not add it
  as built-in content.

CI enforces part of this: `src/data/srd/snapshot.test.ts` fails if any snapshot entry belongs to a
document other than `srd-2024`.

Also: no D&D logos or trade dress, no Wizards trademarks in names, no analytics or third-party
scripts, and only openly licensed assets (record them in `CREDITS.md`).

## Workflow

```
npm ci
npm run check   # typecheck + lint + unit tests + build
npm run e2e     # Playwright smoke tests (phone + desktop)
```

By contributing you agree that your code is licensed under AGPL-3.0.
