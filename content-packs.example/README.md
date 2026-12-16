# Personal content packs

Content packs let you add your own spells, weapons, items and creatures, for example from books you own, without putting
them in this repository. Everything in a pack shows up in the app labelled **User-created** with the pack's name.

## Where packs live

Put pack files in **`backend/var/packs/`** (create the folder if it isn't there). That folder is ignored by git,
so your packs never get committed or pushed. To keep them somewhere else, set the `CONTENT_PACKS_DIR`
environment variable to that folder before starting the back end.

Packs are read when the back end starts. After editing a pack, restart the back end, or press **Reload packs**
on the Compendium page as the DM.

## Format

One JSON file per pack. Start from `example-pack.json` in this folder. Every list is optional.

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
from the Compendium, the same way as an SRD creature.

### Calendars

A calendar shows up as a choice in the **Calendar** add-on, next to the real-world calendar and "Custom calendar".

- `name` (required), `months` (required): a list of `{name, days}` in order, 1-40 months of 1-400 days each
- `default_year`: the year the Calendar add-on suggests when the DM picks this calendar (default 1)
- `year_label`: text written after the year, e.g. `"LC"` gives "1 Thaw, 312 LC"

A setting's calendar from a book you own belongs in a pack (or is typed in as a custom calendar), never in this
repository. The example pack's calendar is invented.

Unknown fields are rejected so typos get caught. If a pack has a mistake, the Compendium page lists the file
and the error; the other packs still load.

## Keep your packs private

Material from books you own is for your own use. Don't commit pack files, put them in a public repository,
or host the app on the internet with them loaded for other people.
