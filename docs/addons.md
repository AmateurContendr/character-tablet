# Add-ons

Add-ons are optional tools a DM switches on per campaign from **Add-ons** in the side menu (a small built-in
marketplace). A switched-on add-on gets its own entry in the side menu, for the DM and, once the DM ticks
**Enable for Players**, for the players too: it appears in their menu by itself (within about 30 seconds, or at
once on reload) and each player gets a notification. New add-ons start with players off, so the DM can set one up
first.

The add-ons are part of the app. Apart from the shard tracker's built-in obelisk, what they show is **your own content** (from your private content packs, or made in the app), stored with the campaign under
`backend/var/uploads/campaign_<id>/addons/` (or in the database), never in this repository. Don't commit adventure
artwork, price lists or other third-party material; keep it as your private upload.

## Categories

The Add-ons page and side menu group the tools by category. These labels do not govern permissions or enablement.

Each category on the page opens and closes. It lists active add-ons (switched on in this campaign) first, then inactive
ones, then coming soon ones, each by name. The **Active**, **Inactive** and **Coming soon** checkboxes at the top filter
the page. The browser remembers closed categories and the filter.

| Category | Tools | Coming soon |
| --- | --- | --- |
| Scheduling | | Session Manager |
| Time | Calendar | Downtime Manager |
| World & Exploration | Loot Drops, Shops | Travel, Faction reputation, Bastion, Battle map, Currency |
| Story | Shard tracker | |
| Notes & Trackers | Journal (core) | Relationship map |
| Items | | Item commissions, Scroll scribe, Sending stones |
| DM Tools | Encounters, Scrying, Vault | |
| Misc. | Future uncategorized add-ons | |

**Coming soon** add-ons are listed last in their category, but disabled: they can't be switched on, and they are off
(menus, Combat, players, API) even in campaigns that used them. What those campaigns made with them is kept. Their sections
below describe how they work once they are back.
To bring one back, take its key out of `COMING_SOON` in `backend/app/services/addons.py`.

Combat is a permanent campaign feature, outside the add-on catalog. Old Combat settings are ignored.
Journal remains core and is also linked in the side menu. Vault stays on by default and DM-only.
Pack-only add-ons continue to appear only when available to the campaign (or while they are coming soon). Empty categories are hidden.

## Shard tracker

An artifact broken into pieces. The DM marks each piece found or lost; players see the base and the pieces the party
holds (a missing piece's picture is never sent to players) and get a notification when one is found or lost.

It comes with a **built-in obelisk**: seven shards on a pedestal (artwork provided by the project owner, see
`CREDITS.md`), ready as soon as the add-on is switched on. To track something else, use a **tracker** from a content pack (a `trackers` folder in a `.tabletpack`, imported in Account settings › Import & export; then **Use your own images**): PNG/WebP/GIF/JPEG images that all share one canvas size, so they stack into the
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

The display is titled **Shards** when scattered and **Obelisk** when assembled. Both views have a table of shards
below the artwork, with the DM's existing inventory, weight, found and lost controls. **Assemble** asks for
confirmation; the eye button opens a DM-only **Preview assembled** without changing the campaign. **Shatter**
returns to loose recovered fragments without changing the found items. The buttons sit at the artwork's bottom right.

While scattered, players see only pieces they hold, with loose, tilted images and labels "Shard 1", "Shard 2"…
and no base, outline or total ("3 shards recovered"). The server hides the count too: it sends no base, no total
and opaque piece ids, and notifications say "recovered a shard (N found)". The DM retains a full inventory table;
the preview and assembly use the same artwork and missing-piece treatment as before.

## Item commissions

Players order custom-made items from a **commission menu**. It comes with a built-in menu, **the Spell Forge**
(written by the project owner for this app: weapons, armor and accessories, materials, enchantments, an
improvement and detailing styles), in `backend/app/data/addons/item-commission/menu.json`. The DM can edit it in the
app (menu name, currency, rules, rarity order, steps, and each option: add, edit, remove), which gives the campaign
its own copy; download it as JSON; replace it with a menu from a content pack (`commission_menus` in a `.tabletpack`); start a blank menu; or go back to the built-in one. The add-on's page has tabs: **Options** (the rules and a searchable compendium of every option, by step),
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

**Roll a Loot Drop** asks for each roll on the loot tables: the item, then which magic item or how many (see Roll
prompts). Stop at any item to turn the rest of the value into coins. The table is shown first and is not saved.
Change quantities, remove lines, add Library items or your own (with a value), change the coins, or roll again; the total is worked out by the server. **Save** keeps it in
**Vault › Loot Drops** (shown while the add-on is on), where you can open, edit or delete it. In Create Encounter a
saved drop (new or picked from "Use a saved Loot Drop") goes into the encounter's loot when you save the encounter,
ready to hand out from the encounter's preview. The manual loot fields stay available alongside it.

The built-in loot tables (`backend/app/data/addons/loot-drops/tables.json`) are original to this app; every item in
them is an SRD 5.2.1 Compendium item. Prices come from the Compendium; magic items are priced with the SRD 5.2.1
"Magic Item Rarities and Values" table (halved for consumables, plus the base armor or weapon's cost). Items from
your content packs can be mixed in ("Mix in my content-pack items"); they are labelled User-created.

## Scroll scribe

For the DM only (players never see it). Pick any spell the Library shows you (SRD 5.2.1, your homebrew or your
content packs, which are labelled User-created) and the page shows the **Spell Scroll** it makes:

- **Rarity, save DC and attack bonus** come from the SRD 5.2.1 Spell Scroll table (Magic Items A-Z › Spell Scroll,
  page 244). Pick **Scribed by** (a character or NPC with a spellcasting ability) to use their spell save DC and
  spell attack bonus instead, as the SRD's Scribing Spell Scrolls rules say.
- **Value.** The SRD line is double the scribing cost for the spell's level: SRD 5.2.1 › Equipment › Scribing Spell
  Scrolls, "Spell Scroll Costs" table (page 103: cantrip 15 GP up to level 9 50,000 GP), and the footnote of
  "Magic Item Rarities and Values" (page 205: "The value of a Spell Scroll is double what it costs to scribe the
  scroll"). So a cantrip scroll is worth 30 GP and a level 9 scroll 100,000 GP; the SRD's Equipment list agrees
  (Spell Scroll (Cantrip) 30 GP, (Level 1) 50 GP).
- **Consumed materials (App-made).** If the spell's Material component has a price and the spell consumes it (e.g.
  Revivify's diamond worth 300+ GP), that price is added once. The SRD makes the scribe supply those materials but
  doesn't add them to the scroll's value, so this line is the owner's choice (2026-12-16) and labelled App-made.
  Untick it, or type a different amount. Parts the spell doesn't consume (Clone's vessel, Identify's pearl) aren't
  counted; a price "for each of the spell's targets" is counted once.

Then name the scroll (default "Spell Scroll (spell name)"), choose how many, and put it in **a player's inventory**,
the **party inventory**, **a location** (lying there as an item of interest, or in one of its containers) or the
**Vault**. The item gets type Scroll, the rarity and value above, a description with the save DC, attack bonus and
the price breakdown, and the SRD Spell Scroll rules plus the spell's own text as its magic properties. Its move is
logged like any other item ("Scribed spell scroll"). The scribing time from the same SRD table is shown for
reference; the app doesn't charge anyone's coins or move the calendar.

The two SRD tables are read from the official SRD 5.2.1 PDF by `backend/scripts/extract_srd521_pdf.py` into
`srd521_toolbox.json` (Open5e's API doesn't serve them).

## Shops

Shop inventories that players can trade with. A **shop** has a name, a description (players see it), DM notes, an
optional **location**, optional **employees** picked from your NPCs, its **stock** (items with quantities and a price
each), its **coins on hand**, and an optional **buy list**: what it buys from players, and for how much. Make shops on
the Shops page; each shop has tabs **Stock**, **Buys**, **Trade**, **Orders** and **Details**.

- **Stock**: add Library items (SRD 5.2.1 or your content packs; their cost is the default price) or your own
  (User-created), edit quantities and prices, set the coins on hand, or **generate an inventory** (below).
- **Buys**: the buy list. A player selling something on it is offered that price; anything else the DM prices.
- **Trade**: the DM's barter screen. Pick a character (or the party fund) and trade; it goes through at once.
- **Orders**: players' orders awaiting you, and the trade history.
- **Details**: name, location, employees, description, notes; "Players can see this shop" (off by default) and
  "Players can see its coins on hand". Players see the location only once it's revealed, and only employees they
  have met.

**The barter screen** has four lists: the merchant's goods, **Buy**, **Sell** and the character's items (on phones Buy
and Sell come first). Tap an item to move one into Buy or Sell; tap it there to put it back. The total at the top
shows the difference: negative means the character pays, positive means they receive. **Confirm trade** asks for
confirmation before anything is sent. A player's order goes to the DM even if they can't afford it; the DM sees it
flagged in bold ("NOT ENOUGH MONEY") and can approve it with "Move the coins" unticked as an exception. If the
merchant can't pay for everything the player sells, the player can accept whatever coins the merchant has. Every
item and coin movement is logged as a transaction; items the shop buys join a matching stack in its stock.

**Generate inventory** (Stock tab) fills the shop from the built-in shop tables:

- **Shop type**: general store, healer, bar or tavern, inn, gunsmith, armorsmith, blacksmith or weaponsmith, fletcher
  or bowyer, alchemist, arcane shop, library or scriptorium, farmer or market stall, curio vendor, temple shop,
  stable, outfitter, jeweler, tailor or clothier. Each has a few staples it always stocks.
- **Location type** (hamlet to capital): scales the value of stock and coins, and moves rarity access a step.
- **Shop wealth** (Poor, Modest, Comfortable, Wealthy, Aristocratic): the coins on hand and the min/max gold value of
  the stock, and a step of rarity access.
- **Culture** (optional): Desert, Coastal, Barbarian, Arctic or tundra, Woodland, Mountain, Cosmopolitan. It changes
  both how likely items are to be stocked and their price: in the desert, camels are common and cheaper, horses are
  rare and dearer, sleds and boats never appear, and waterskins and tents cost more; a coastal shop carries nets,
  boats and sea gear, and boosts fish and other seafood from your content packs (the SRD has no fish); a barbarian
  shop favors hide, bone and hand-made goods, has city wares and advanced weapons (firearms, hand crossbows, plate)
  only now and then and at a higher price. The preview shows the Library price next to the culture's price.
- **Rarity access**: Auto (the type's usual access, e.g. Common for a general store, Rare for an arcane shop or a
  curio vendor, which keeps Rare even when poor) or a cap you choose; "No magic items" turns magic off.

Look the list over, change quantities or leave lines out, then **Stock the shop** (add to or replace the stock, and
optionally set the coins on hand). The shop tables (`backend/app/data/addons/shop/tables.json`) are original to this
app, like the loot tables; every item in them is an SRD 5.2.1 Compendium item, priced from the Compendium (magic items
from the SRD 5.2.1 "Magic Item Rarities and Values" table, as in Loot Drops). The SRD has no drinks, so add your own
as content-pack items and tick "Mix in my content-pack items".


## Battle map

The virtual tabletop. While it is on, Combat gets **Battle map** and **Split view** layouts next to the Tracker,
the add-on has its own page in the side menu, and once you tick **Enable for Players** players see the board on
their Combat page and in their menu. With it off, Combat is the initiative tracker alone; your scenes are kept and
come back when you switch it on again.

The Battle map page fills the screen and never scrolls, so dragging and the mouse wheel always move and zoom the
map. **+ New scene** at the top opens a new scene's own page: name it, pick or upload its map and players, then
**Create and set the scale**, which opens the scene's tabletop with the **Scale** panel. Set the square size in
pixels, or count the map's own squares and enter **Squares across the map**, then shift the grid until the lines
match; the board updates as you go. **Scale** on any scene opens the panel again.

A **scene** is one map (one of the campaign's maps or a new upload) with a square grid you line up with the picture,
tokens, fog of war, and the players who may view it. Add the running encounter's combatants in one tap, measure
distances, and select a token to see what its attacks and spells can reach. The distances and ranges follow the SRD
5.2.1 grid rules (5-foot squares, a diagonal counts as one square) and are worked out on the server. **Present on
another screen** opens a page with no menus that shows exactly what players see, for a TV or a stream.

Players see their own token, other tokens that aren't hidden or under fog, and no numbers but their own; NPCs they
haven't met show as "Unknown creature". They can move their own token, measure, check their ranges and end their
turn.

## Bastion

Strongholds the characters own. A bastion has **one or more owners** (or none: the party); the **highest-level owner**
sets how many special facilities it can have. The page shows, per bastion, the slots used, the turn count and length,
defenders, and (with the Calendar add-on on) how many turns are due since the last one.

- **Special facilities**: "Add a special facility" lists the facilities in the rules, with the level each needs; adding
  one also adds its hirelings as unnamed staff. "Write your own" adds one you describe; it still takes a slot.
- **Basic facilities**: "Buy a basic facility" shows the purchase menu (size, squares, cost, build days). Pick who pays
  (a character or the party fund; it is logged as a transaction) or take one of the free starting facilities. Ready
  facilities can be **enlarged** for the rules' price.
- **Orders**: a special facility takes one of its orders, with an option and a note; it runs for the option's days.
  Owners can give orders from their own view.
- **Take a turn**: building and orders move on by the turn length and what finished goes in the event log. Tick the
  whole-bastion order to keep things running instead (orders pause). **Take turn** then asks for
  your roll on the events die and shows the event before anything changes; go Back to correct it, or skip the event.

### Bastion rules

The numbers and lists come from a rules file (`bastion-rules/1`). The add-on ships **App-made** rules written for this
app (not SRD content). If your campaign uses a content pack with `bastion_rules`, its rules are the campaign's
defaults. **Set your limits** lets the DM change the turn length, sizes, prices and build days, the free starting
facilities and the slots by level; **Reset to defaults** goes back to the pack's (or the App-made) rules.

A pack carries rules like this (original placeholder content):

```json
{
  "name": "My pack",
  "bastion_rules": [{
    "name": "Lantern rules",
    "rules": {
      "schema": "bastion-rules/1", "name": "Lantern rules", "currency": "gp", "turn_days": 7,
      "sizes": [{ "key": "small", "name": "Small", "squares": 8 }],
      "build": [{ "size": "small", "cost": 300, "days": 10 }],
      "enlarge": [], "starting_basic": ["small"],
      "special_slots": [{ "level": 3, "slots": 1 }],
      "basic_facilities": [{ "name": "Hall", "description": "" }],
      "orders": [
        { "key": "make", "name": "Make", "description": "Make goods." },
        { "key": "rest", "name": "Rest", "description": "Keep things running.", "whole_bastion": true }
      ],
      "special_facilities": [{
        "name": "Candle works", "level": 3, "size": "small", "hirelings": 1, "orders": ["make"],
        "description": "Vats of wax.", "options": [{ "order": "make", "name": "Candles", "days": 7, "cost": 0, "text": "Twenty candles." }]
      }],
      "events": { "die": "d6", "rows": [{ "min": 1, "max": 6, "name": "Quiet week", "text": "" }] }
    }
  }]
}
```

## Sending stones

Linked pairs of items that carry a short message once a day.

- **Making stones (DM).** **Add a linked pair to the Vault** makes two new items called "Sending stone", already
  linked. **Make an item a stone** turns any single item (not a stack) into one. **Link** lists every unlinked stone,
  grouped by where it is: player inventories, locations, containers (and NPCs), and the DM Vault. **Unlink** frees
  both stones; **No longer a sending stone** leaves the item where it is. Deleting the item removes the stone.
- **Once a day.** A stone sends one message a day. Receiving a message is automatic and also uses the day; the stone
  that received it may send **one free reply** before the next dawn. A reply doesn't earn another free reply, so a
  day's exchange is a message and an answer.
- **Dawn.** With the Calendar add-on on, every stone resets when the calendar moves to a new day. The DM's **Dawn**
  button resets them too (for a campaign without the calendar, or a dawn the calendar doesn't show). The DM can also
  mark one stone used, or give back its use.
- **Messages.** Up to 25 words, the limit of the SRD 5.2.1 Sending spell (read from the snapshot by
  `catalog.sending_word_limit`). Whoever holds the other stone gets a notification with the message: the player
  whose inventory (or a bag they carry) holds it, or every DM when it is anywhere else. The DM sends with stones no
  player carries. Messages are stamped with the calendar date when the Calendar add-on is on.
- **Players** (with Enable for Players) see only the stones they carry, can give each a name and description, send,
  and see the messages they sent or received. They never see where the other stone is or who holds it.

The once-a-day use and the free reply are the owner's rules for these stones: the SRD 5.2.1 has no sending stone item.

## Scrying

The DM's look at what a player sees. While it is on, the side menu has **Scrying**: pick a character to open their
player view, which stays on as you move around until **Stop scrying** (or you open another campaign), and read or
delete the notifications that player has had in this campaign. With it off, the Scrying page and the DM's player views
are gone (the server refuses a player's notifications too). Campaigns that existed before Scrying became an add-on
keep it switched on, for the DM only.

Tick **Enable for Players** and each player gets a **Scrying** page of their own: a read-only look at a teammate's
character, so players can help each other strategize or troubleshoot. It shows stats, HP, conditions, concentration,
spell slots left, attacks, spells, features, proficiencies and the items that teammate has shared. It never shows
their notes, backstory, coins, items they haven't shared, or faction standing: the server builds the page from a
list of allowed fields (`app/services/scrying.py`), so nothing else can reach the browser. Nothing on it can be
changed.


## Currency

Pick which standard coins the campaign uses, add your own currencies (each worth so much of a coin, changeable or
not), and convert any amount into every other currency. Players see the currencies in use and the converter.

## Add-ons that come with a content pack

The Shard tracker and Item commissions are listed only when one of the campaign's content packs unlocks them
(`addons` in pack.json). The Shard tracker's shards are items: marking a shard found puts it, at its weight (20 to
40 lb), in the inventory or container you choose, and moving or removing that item moves or loses the shard.

## Session Manager and Calendar Timeline
The Session Manager is optional. Schedule a session using your group's local time, record character attendance,
prepare private DM notes and write a shared recap. Use **Add recap to Calendar Timeline** (when Calendar is enabled)
to publish it on the current in-game date. The Calendar's Timeline lists dated events; secret events stay DM-only.
The Journal's Quests tab is available without an add-on.

## Downtime Manager
The DM starts a number of days; each character selects a work action, optional leisure and optional overtime.
Complete each day once every character has a plan. These are User-created rules: overtime adds 3 levels of
downtime exhaustion, Relax removes 3, and the required long rest removes 1. Unrecovered levels remain on the
character sheet. Downtime advances a configured Calendar by one day at a time. Bastion turns become due on
calendar week boundaries, but are resolved manually. The default week is 10 days.

## Encounters
Optional and DM-only. It filters campaign creatures by type, creature, CR and environment; the App-made habitat filters are suggestions, not official rules.
Combat difficulty comes from the existing SRD party XP budget. **Roll for an encounter** asks
for your rolls (which creature, how many, the situation; see Roll prompts). Preview the encounter, edit individual names,
and save to the existing Combat list or save noncombat NPCs to the campaign.

## Roll prompts
The app never rolls dice. Where an add-on needs a roll (Loot Drops, Encounters, Bastion events) it asks the DM for it,
one step at a time: which die, what it is for, and what the number came to. **Back** and **Next** go through the rolls
entered, and tapping one in the list jumps to it. Changing a roll keeps the later ones that still answer the same
question and asks again for the rest. **Change rolls** reopens them for a new Loot Drop or encounter until it is saved.
Lists use the smallest die that divides evenly, otherwise a d100, or a d1,000 (three d10s) for long lists. This is the
app's own method, not an SRD rule. Combat's "Enter rolls" for Initiative works as before.
