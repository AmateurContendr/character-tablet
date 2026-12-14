# Contributing

Thanks for helping! Please read `CLAUDE.md` (project rules) first.

## Content rule (hard requirement)

**Contributions may not include any game content that is not from the System Reference Document
5.2.1 (SRD 5.2.1)** (or the SRD 5.1 rules already listed in the snapshot script's supplement). That means:

- No text, tables, numbers, class features, spells, items, monsters, species, backgrounds, feats,
  or lore from the Player's Handbook, Dungeon Master's Guide, Monster Manual, adventures, setting
  books, D&D Beyond, or any other non-SRD source. Not even "small" bits from memory.
- No content from other publishers, even if it is openly licensed. The snapshot is restricted to the
  Open5e document `srd-2024` (plus the listed `srd-2014` supplement rules).
- All SRD content enters the repo only through `backend/scripts/snapshot_srd.py`.
  Do not hand-edit `backend/app/srd/data/*.json`.
- Code that uses an SRD rule must cite the SRD section/entry in a comment.
- If the SRD lacks something, the app supports it as **user-created** custom data (custom items, content
  packs). Do not add it as built-in content, and never commit content-pack files.

CI enforces part of this: `backend/tests/test_srd_snapshot.py` fails if any snapshot entry belongs to a
document other than `srd-2024` (or, for the supplement, `srd-2014`).

Also: no D&D logos or trade dress, no Wizards trademarks in names, no analytics or third-party
scripts, and only openly licensed assets (record them in `CREDITS.md`).

## Workflow

```
cd backend && uv sync && uv run ruff check app tests scripts && uv run pytest
cd frontend && npm ci && npm run check && npm run e2e
```

NPC generator tables (`backend/app/data/npc_tables/`) take original writing only: never copy name lists or
text from published books.

By contributing you agree that your code is licensed under AGPL-3.0.
