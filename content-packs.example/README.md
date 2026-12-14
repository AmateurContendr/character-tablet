# Personal content packs

Content packs let you add your own spells, weapons and items, for example from books you own, without putting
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

Unknown fields are rejected so typos get caught. If a pack has a mistake, the Compendium page lists the file
and the error; the other packs still load.

## Keep your packs private

Material from books you own is for your own use. Don't commit pack files, put them in a public repository,
or host the app on the internet with them loaded for other people.
