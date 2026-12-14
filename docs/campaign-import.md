# Campaign import format

**All campaigns → Import a campaign** loads a whole campaign from one JSON file. Whoever imports it becomes its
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
