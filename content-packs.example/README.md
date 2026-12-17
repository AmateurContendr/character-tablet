# Personal content packs

Content packs let you add your own spells, weapons, items and creatures, for example from books you own, without putting
them in this repository. Everything in a pack shows up in the app labelled **User-created** with the pack's name.

## Adding a pack

The easy way: **Account settings › Import & export › Import a file**, and choose a `.tabletpack` file (or an older
pack `.json`). Any DM can add packs; a pack with the same name replaces the earlier one. **Export** in the same
place downloads a pack again as a `.tabletpack`, to take it to another device.

## Where packs live

Packs are kept in **`backend/var/packs/`**: you can also put pack files there yourself (create the folder if it isn't there). That folder is ignored by git,
so your packs never get committed or pushed. To keep them somewhere else, set the `CONTENT_PACKS_DIR`
environment variable to that folder before starting the back end.

Packs are read when the back end starts. After editing a pack, restart the back end, or press **Reload packs**
on the Compendium page as the DM.

## Format

A pack is one JSON file (start from `example-pack.json` in this folder), or a `.tabletpack` file: a ZIP with that
JSON named `pack.json` at the top, next to the pictures, maps and trackers it names (see below). Every list is
optional.

| Field | Spells | Weapons | Items |
|---|---|---|---|
| Required | `name`, `level` (0 for cantrips, 1-9) | `name` | `name` |
| Optional | `school`, `classes` (list), `casting_time`, `range`, `components` (e.g. `"V, S, M (a feather)"`), `duration`, `concentration`, `ritual`, `description`, `higher_levels`, `damage`, `damage_types` (list), `saving_throw`, `attack_roll` | `category` (`simple`/`martial`), `kind` (`melee`/`ranged`), `damage` (e.g. `1d8`), `damage_type`, `properties` (list, e.g. `"Versatile (1d10)"`), `mastery`, `range` (e.g. `"80/320"`), `cost_gp`, `weight`, `description` | `type`, `rarity`, `requires_attunement`, `cost_gp`, `weight`, `description` |

### Potions

Add a potion as an item with `"type": "Potion"` (see the example pack). It appears under Potions in the Compendium
and can be added to characters like any other item.

### Creatures

Only `name` is required. Write the numbers as printed in the stat block you are copying.

- `size` (`tiny` … `gargantuan`), `type`, `alignment`, `armor_class`, `armor_detail`, `hit_points`, `hit_dice`
- `speed`: walk, burrow, climb, fly, swim in feet, e.g. `{"walk": 30, "fly": 60}`; `hover`: true/false
- `challenge_rating` (`"0"`, `"1/8"`, `"1/4"`, `"1/2"`, `"1"` … `"30"`), `experience_points`
- `abilities`: the six scores by full name (missing ones are 10)
- `saving_throws` and `skills`: total bonuses, e.g. `{"dexterity": 5}`, `{"perception": 4, "sleight_of_hand": 6}`;
  anything left out uses the ability modifier. `initiative`: total bonus (default: Dexterity modifier)
- `senses`: blindsight, darkvision, tremorsense, truesight in feet; `languages`
- `damage_vulnerabilities`, `damage_resistances`, `damage_immunities`, `condition_immunities`: text, comma-separated
- `traits`: list of `{name, description}`; `actions`: list of `{name, description, kind}` where `kind` is
  `action`, `bonus_action`, `reaction` or `legendary_action`

The app works out ability modifiers and passive Perception. A DM can add a pack creature to a campaign as an NPC
from the Compendium.

### Full stat blocks (`statblocks`)

A creature pack can instead carry complete stat blocks in the shape the app uses internally (Open5e v2 creatures):
each needs a `key` (lower case, like `srd-2024_goblin-warrior`; kept as written, so NPCs and encounters that used
that key find it), `name`, `challenge_rating`, `type` and `size` (`{"name": ..., "key": ...}`), `hit_points`,
`armor_class` and all six `ability_scores`; `actions` (with structured `attacks` for reach and range), `traits`,
`initiative_bonus`, senses and the rest are used when present. One with the key of a built-in SRD 5.2.1 creature is
skipped (the built-in one shows). `backend/scripts/creature_pack.py` writes such a pack from a JSON list.

### Calendars

A calendar shows up as a choice in the **Calendar** add-on, next to the real-world calendar and "Custom calendar".

- `name` (required), `months` (required): a list of `{name, days}` in order, 1-40 months of 1-400 days each
- `default_year`: the year the Calendar add-on suggests when the DM picks this calendar (default 1)
- `year_label`: text written after the year, e.g. `"LC"` gives "1 Thaw, 312 LC"
- `holidays`: named days that come round every year, `{month, day, name}` (month and day count from 1), shown on
  the Calendar. The campaign's own one-off events are added on the Calendar page.

A setting's calendar from a book you own belongs in a pack (or is typed in as a custom calendar), never in this
repository. The example pack's calendar is invented.

### Pictures, maps, trackers, factions and commission menus (`.tabletpack` only)

These need files, so they come in a `.tabletpack`. Paths are inside the ZIP, with `/` between folders.

```
pack.json
pictures/lantern.png          an item's "picture"
portraits/warden.png          a creature's "portrait"
creatures/goblin-warrior.webp a picture for any other Library creature ("creature_pictures")
maps/coast/manifest.json      a map pack (map-pack/1): manifest.json plus its images
maps/coast/coast.png
trackers/panes/Base.png       a shard tracker: a base image and one image per shard
trackers/panes/Pane-01.png
```

- Items: `picture`, shown with the item in the Library. Creatures: `portrait`, shown with the stat block; an NPC
  made from the creature gets a copy as its picture (players see it once they've met the NPC).
- `creature_pictures`: your own pictures for creatures the pack doesn't define, such as SRD stat blocks, keyed by
  the creature's name in lower case with dashes (`{"goblin-warrior": "creatures/goblin-warrior.webp"}`, which fits
  every creature called Goblin Warrior, from any pack) or by one creature's Library key (the end of its Library
  address, e.g. `srd-2024_goblin-warrior`). Shown in the Library to anyone who sees the pack, and copied to NPCs made from
  that creature (from the Library or a played encounter) in a campaign that runs on the pack. A creature's own
  `portrait` wins; otherwise the first of the campaign's packs (by name) that has one.
- `maps`: a list of `{name, folder}`; each folder is a map pack. A DM adds one to a campaign from **Map › Add map ›
  From a content pack** (with its pins; hidden from players until shown).
- `trackers`: a list of `{name, folder}`; each folder holds a tracker's images, the same as a tracker ZIP. Kept for
  older packs: the Shard tracker now always shows its built-in obelisk (owner's choice, no image upload).
- `factions`: a list in the Faction reputation add-on's format (`name`, `summary`, `alignment`, `values`,
  `methods`, `ranks` of `{title, renown, requirements, perks}`, `enemy_names`). Added from **Factions from a
  content pack**; a faction with the same name is updated.
- `commission_menus`: a list of `{name, menu}`, where `menu` is a `commission-menu/1` menu. Used from the Item
  commissions add-on's menu setup.
- `includes`: names of other packs this one is built on. A `.tabletpack` can carry them inside as
  `includes/<name>.tabletpack` (one upload installs them all; downloading a pack puts them there); otherwise they must
  already be on your account. A campaign that runs on the pack runs on the included packs too.
- `addons`: add-on keys the pack unlocks. The Shard tracker (`shard-tracker`) and Item commissions
  (`item-commission`) can only be switched on in a campaign that runs on a pack that unlocks them.
- `coins`: the standard coins a new campaign on the pack uses, e.g. `["pp", "gp", "ep", "sp", "cp"]`. Without a pack
  a new campaign uses gold only.
- `locations`: places the pack can add to a campaign: `{name, details, dm_notes, parent, nicknames, population,
  revealed}`; `parent` names another location of the same pack.
- `templates`: campaign templates offered at **Create New Campaign › Start from**: `{name, description, addons:
  [{key, visible_to_players}], calendar, calendar_year, coins, locations}`. Choosing one runs the campaign on the pack
  (and its included packs), switches the add-ons on, picks the calendar by name (from the pack or a pack it includes),
  sets the coins (the template's, else the packs') and, unless `locations` is false, adds the pack's locations.

Pictures must be PNG, JPEG, GIF or WebP. Everything in a `.tabletpack` is checked before anything is saved: one
bad picture or map and nothing from the file is added. Older single map pack ZIPs, factions files and commission
menu files can be imported too: each becomes a small pack.

Unknown fields are rejected so typos get caught. If a pack has a mistake, the Compendium page lists the file
and the error; the other packs still load.

## Keep your packs private

Material from books you own is for your own use. Don't commit pack files or `.tabletpack` files, put them in a
public repository, or host the app on the internet with them loaded for other people. Maps and pictures may be
copyrighted artwork: keep them for personal use.
