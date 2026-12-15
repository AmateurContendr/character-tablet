# Add-ons

Add-ons are optional tools a DM switches on per campaign from **Add-ons** in the side menu (a small built-in
marketplace). A switched-on add-on gets its own entry in the side menu, for the DM and, once the DM ticks
**Enable for Players**, for the players too: it appears in their menu by itself (within about 30 seconds, or at
once on reload) and each player gets a notification. New add-ons start with players off, so the DM can set one up
first.

The add-ons are part of the app. Apart from the shard tracker's built-in obelisk, what they show is **your own upload**, stored with the campaign under
`backend/var/uploads/campaign_<id>/addons/` (or in the database), never in this repository. Don't commit adventure
artwork, price lists or other third-party material; keep it as your private upload.

## Shard tracker

An artifact broken into pieces. The DM marks each piece found or lost; players see the base and the pieces the party
holds (a missing piece's picture is never sent to players) and get a notification when one is found or lost.

It comes with a **built-in obelisk**: seven shards on a pedestal (artwork provided by the project owner, see
`CREDITS.md`), ready as soon as the add-on is switched on. To track something else, upload a **tracker pack**: a ZIP of PNG/WebP/GIF/JPEG images that all share one canvas size, so they stack into the
whole artifact (transparent everywhere except their own piece).

Without a manifest the images are found by name:

- if there is a folder named `aligned`, only it is used;
- an image whose name contains `base`, `pedestal`, `background`, `stand` or `frame` is the base layer (always shown);
- names containing `full`, `original`, `reference`, `preview`, `complete` or `thumb` are previews and are skipped;
- every other image is a piece, in name order, labelled from its file name (`Shard-01.png` → "Shard 01").

Or add a `manifest.json`:

```json
{
  "schema": "tracker-pack/1",
  "title": "The Lantern of Seven Panes",
  "base": "frame.png",
  "pieces": [
    { "id": "p1", "label": "Red pane", "file": "pane-1.png" },
    { "id": "p2", "label": "Blue pane", "file": "pane-2.png" }
  ]
}
```

Replacing the pack keeps "found" for pieces whose ids are unchanged. "Use the built-in obelisk" goes back to it
and removes the uploaded images.

**Scrambled** (a checkbox on the DM page) is for before the players know how many pieces there are. Players then see
only the pieces they hold, as loose, tilted fragments labelled "Shard 1", "Shard 2"… in the order found: no base, no
outline, no total ("3 shards recovered"). The server hides the count too: it sends no base, no total and opaque piece
ids, and notifications say "recovered a shard (N found)". Untick it to show the whole artifact again.

## Item commissions

Players order custom-made items from a **commission menu**. It comes with a built-in menu, **the Spell Forge**
(written by the project owner for this app: weapons, armor and accessories, materials, enchantments, an
improvement and detailing styles), in `backend/app/data/addons/item-commission/menu.json`. The DM can edit it in the
app (menu name, currency, rules, rarity order, steps, and each option: add, edit, remove), which gives the campaign
its own copy; download it as JSON; replace it with an upload; start a blank menu; or go back to the built-in one. The add-on's page has tabs: **Options** (the rules and a searchable compendium of every option, by step),
**Orders** (a player sees their order history; the DM sees "Awaiting approval" and every order) and, for the DM,
**Edit options**. "Start an order" opens the order form: one page per menu step plus a final Submit page, under a
numbered progress bar (steps 1 to N, N = Submit). Finished steps in the bar are links back; a running total sits at
the bottom; the draft is kept in the browser tab until it is sent. The order form walks through the menu's
steps; the server checks the order and adds up cost and days. A player's order waits for the DM, who approves it
(with a "Charge the total to this character" box, ticked by default) or turns it down. The DM can also order items
directly (approved at once, never charged). An approved order is then named, by the player or the DM, and becomes an
item in the character's inventory (or the party inventory for a DM order with no character), logged as a transaction.

A menu file is one JSON file (`commission-menu/1`). This example is original placeholder content:

```json
{
  "schema": "commission-menu/1",
  "title": "The Copper Kettle Workshop",
  "currency": "gp",
  "rules": ["One charm per item.", "Payment is due when you order."],
  "rarities": ["Plain", "Fancy", "Grand"],
  "steps": [
    {
      "key": "base", "title": "Choose item", "required": true,
      "options": [
        { "id": "ladle", "name": "Ladle", "group": "Tools", "cost": 2, "days": 1, "tags": ["tool", "metal"], "item_type": "gear" },
        { "id": "scarf", "name": "Scarf", "group": "Clothes", "cost": 3, "days": 1, "tags": ["cloth"], "item_type": "gear" }
      ]
    },
    {
      "key": "material", "title": "Material",
      "options": [
        { "id": "tin", "name": "Tin", "cost": 0 },
        { "id": "brass", "name": "Polished brass", "cost": 15, "days": 2, "requires_any": ["metal"], "restriction": "Metal items only" }
      ]
    },
    {
      "key": "charm", "title": "Charm", "max": 1,
      "options": [
        { "id": "warm", "name": "Ever-warm", "cost": 50, "days": 3, "rarity": "Fancy", "effect": "Stays pleasantly warm.", "attunement": true }
      ]
    },
    {
      "key": "polish", "title": "Polish",
      "options": [ { "id": "shine", "name": "Shine", "cost": 10, "days": 1, "rarity_bonus": 1, "rarity_cap": "Grand" } ]
    }
  ]
}
```

- The first step is the base item and must be `required`. Its options carry `tags`; later options can say
  `requires_any` (the base item needs one of these tags) or `excludes`. Players can't pick an option that doesn't
  fit; the DM can, and sees it flagged as an exception.
- `cost` is in the menu's `currency` (an abbreviation the campaign has, e.g. `gp`); totals are stored in copper.
- The item's rarity is the highest `rarity` among the choices (ordered by `rarities`), raised by any
  `rarity_bonus`, up to `rarity_cap`. Any option with `attunement` makes the item require attunement.
- `item_type` on the base item becomes the item's type; `details`, `properties`, `effect` and the order notes go
  into the item's description and magic properties.

## Loot Drops

For the DM only (players never see it). It adds a new object, the **Loot Drop**: a table of Compendium items and
coins, mostly currency and mundane gear, sometimes potions, magic items, armor or weapons.

**Generate a Loot Drop** on the add-on's page, or in **Create Encounter › Loot (optional) › Loot Drop**. Choose:

- **Value in gold.** In Create Encounter it is suggested from the enemies' XP: enemy XP × gold per XP (0.2 by
  default, "1 gp per 5 XP"). This is a house formula, not from the SRD (the SRD has no treasure-by-XP table). Change
  the rate on the Loot Drops page, or type your own value before generating.
- **Faction type** (Military, Church, Village, Criminal, Noble, Arcane, Wilderness), **race** (SRD species, and
  creature types such as Undead or Beast) and **class**. In Create Encounter they are filled in from the enemies.

The generated table is shown first and is not saved. Change quantities, remove lines, add Library items or your own
(with a value), change the coins, or generate again; the total is worked out by the server. **Save** keeps it in
**Vault › Loot Drops** (shown while the add-on is on), where you can open, edit or delete it. In Create Encounter a
saved drop (new or picked from "Use a saved Loot Drop") goes into the encounter's loot when you save the encounter,
ready to hand out from the encounter's preview. The manual loot fields stay available alongside it.

The built-in loot tables (`backend/app/data/addons/loot-drops/tables.json`) are original to this app; every item in
them is an SRD 5.2.1 Compendium item. Prices come from the Compendium; magic items are priced with the SRD 5.2.1
"Magic Item Rarities and Values" table (halved for consumables, plus the base armor or weapon's cost). Items from
your content packs can be mixed in ("Mix in my content-pack items"); they are labelled User-created.

