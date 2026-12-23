# Campaign import format

**Campaign Library → Create New Campaign → Import a campaign** loads a whole campaign from one JSON file (or a `.tablet` file, which is this JSON plus the maps). Whoever imports it becomes its
DM. The campaign stays private on the server that runs the app. Nothing in the file is checked against the SRD
or added to it.

Import is all or nothing. If any entry is wrong (an unknown field, an unknown location, a class that isn't in the
SRD), nothing is created and the error names the entry.

```json
{
  "campaign": { "name": "My Campaign", "description": "Shown to players.", "notes": "DM notes." },
  "locations": [
    { "name": "Town", "parent": null, "revealed": true, "details": "Player-facing.", "dm_notes": "DM only.", "source": "" },
    { "name": "Inn", "parent": "Town", "revealed": true }
  ],
  "players": [
    { "name": "Hero", "race": "Human", "class_key": "srd-2024_wizard", "subclass": "", "level": 1,
      "background": "Sage", "backstory": "", "notes": "",
      "features": [{ "name": "My feature", "desc": "What it does", "source": "homebrew" }] }
  ],
  "npcs": [
    { "name": "Innkeeper", "race": "Human", "gender": "f", "role": "Innkeeper", "faction": "",
      "disposition": "friendly", "challenge_rating": "0", "appearance": "", "personality": "", "voice": "",
      "goals": "", "secrets": "DM only.", "alignment": "", "tags": ["status:alive"],
      "revealed": true, "location": "Inn", "source": "" }
  ],
  "items": [
    { "name": "Old Key", "type": "Gear", "rarity": "", "requires_attunement": false, "description": "", "owner": "Hero" }
  ],
  "story_notes": [{ "date": "2026-01-01", "title": "Session 1", "summary": "What happened." }],
  "open_items": ["Things still to decide."]
}
```

- **Players** and **NPCs** accept every field the app's character editors use (ability scores, HP, AC, skills,
  attacks and so on). Any field you leave out gets the editor's default. `class_key` must be an SRD class key such
  as `srd-2024_fighter`. Race, subclass and background are free text.
- **Locations** link to their `parent` by name. NPCs link to their `location` by name. `source` is added to the
  location's DM notes, or to an NPC's tags as `source:...`.
- **Items** go to the `owner`'s inventory (a player or NPC name). Without an `owner`, an item goes to the person
  named after "Gift to" or "Owner:" in its description, if that name is a character in the file. Anything else
  goes to the party fund. Every item gets an "Imported" ledger entry.
- A player's `notes` go into that character's **DM notes** (`dm_notes`), which players never see, because
  campaign notes are usually written for the DM. Players write their own notes in the app.
- **story_notes** and **open_items** are added to the campaign notes as "Session log" and "Open items".
- Keys starting with `_` at the top level (such as `_format`) are ignored, so you can leave comments there.

Your campaign file is your own data. Keep it out of the repository: if you put it inside the project folder, use
`backend/var/`, which git ignores.

## Exported files

**Campaign settings → Export campaign** writes the same format with `"format": "character-tablet-campaign/1"` and a
few extra keys, so an export imports back as the same campaign:

- `current_location`: the name of the location where the party is.
- `currencies`: custom (non-standard) currencies, `{ "name", "abbreviation", "value_in_copper", "convertible" }`.
- `party_fund_coins` and each character's `coins`: `{ "gp": 12, "sp": 3 }`, by currency abbreviation. Imported
  coins get an "Imported" ledger entry.
- Players and NPCs: `location` (a location name).
- Locations: `loot_coins`, coins lying there for players to claim, `{ "gp": 6 }`.
- Items: `location` (lying at that location instead of carried), `shared`, `magic_properties`,
  `found_at` (the location where a player first obtained it), `claimable` (with `location`: loot players there may claim).
- `lore`: lore documents, `{ "title", "description", "body", "font", "background" }`. Fonts: `garamond`,
  `caveat`, `dancing`, `homemade`, `kalam`, `patrick`, `fell`. Backgrounds: `parchment`, `paper`, `stone`, `wood`,
  `leather`, `night`. Imported documents start unshared.
- With `format` set, a character's `notes` are the player's own notes and `dm_notes` the DM's. Without it (a
  hand-written file), `notes` are treated as DM notes, as described above.
- `ledger`: the coin history, oldest first. Each entry is
  `{ "date": "2025-06-28", "from": "Oska", "to": "party fund", "coins": { "gp": 4 }, "reason": "..." }`. A holder
  is a player or NPC name, `"party fund"`, or `"world"` (coins coming into or leaving the game; the default for a
  missing `from` or `to`). Amounts are positive. `date` is a date (taken as midday UTC) or an ISO date and time.
  An entry that takes coins a holder doesn't have stops the import. After the history, characters' `coins` and
  `party_fund_coins` are the balances they end on: any difference gets one "Imported" entry. An export writes the
  vault, shops and deleted characters as `"world"`.
- `calendar`: the Calendar add-on, switched on and shown to players on import.
  `{ "kind": "custom" | "pack" | "real", "name", "months": [{ "name", "days" }], "year_label", "source",
  "pack_key", "date": { "year", "month", "day" }, "holidays": [{ "month", "day", "name" }],
  "events": [{ "year", "month", "day", "title", "note", "hidden" }] }`. A pack calendar keeps its own months, so it
  works without the pack. `holidays` come round every year; `events` happen once (players don't see `hidden`
  ones). Months and days count from 1.
- `packs`: content packs bundled whole (the `pack.json` format), so the file carries everything the campaign runs
  on. On import each is installed on your account, unless your account already has a pack of that name (yours is
  kept), and the campaign runs on it. Pictures, maps and trackers of a pack can't travel this way: an export only
  names such a pack, in `uses_packs`.
- `uses_packs`: names of packs the campaign runs on that aren't bundled. Linked if your account has them, so upload
  those packs first.
- `addons`: add-ons switched on in the campaign, `[{key, visible_to_players}]` (the Calendar has its own `calendar`
  block). An add-on that comes with a content pack is switched on only if one of the campaign's packs unlocks it.
  What an add-on holds (shops, found shards, orders) isn't carried.
- `players[].portrait` (only in a `.tablet` file): the character's picture, a file such as `portraits/01-name.jpg`
  next to `campaign.json` (PNG, JPEG, GIF or WebP). A `.tablet` export writes these; a bare JSON file has no pictures.

Names must be unique in an import, so an export adds " (2)", " (3)"… to repeated names. Not exported: who lore
documents and notes are shared with, notifications, the item history and loot log, maps and pins (a `.tablet` file
carries maps and character pictures), encounters, accounts and access, and players' notes on NPCs. Items inside containers that
nobody carries (a chest in a cellar, say) come back in the party fund.
