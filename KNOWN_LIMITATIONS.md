# Known limitations (first draft)

## Rules / SRD data
- **Open5e's SRD 5.2.1 copy has no Rules Glossary and no coin table.** Coin exchange rates and the concentration
  save rule come from the SRD 5.1 instead (`srd51_supplement.json`); the 2024 maximum concentration DC isn't
  sourced, so none is applied.
- **Proficiency bonus by CR** isn't a table in the snapshot; it's read back from the stat blocks (save minus
  modifier). A CR with no stat block uses the nearest lower CR.
- **Creatures beyond the SRD** come from content packs. NPCs made from a pack creature keep their numbers if the
  pack is removed; only the full stat block (size, attacks, ranges, printed Initiative) goes until it's back, and a
  planned encounter using it can't be played until then.
- **Passive Insight and Investigation** use the Passive Perception formula from Character Creation.
- **A few SRD stat blocks** list a passive Perception or spell save DC that doesn't follow from their own scores
  (e.g. the adult bronze dragon's spell DC). The app always recomputes, so those NPCs can differ from print.
- **NPC alignment** from the generator is a free choice; the stat block's printed alignment is only a default.
- **Race traits** (ability score increases, darkvision, resistances) aren't applied automatically; only walking
  speed is applied to generated NPCs.
- **The SRD attribution texts** aren't part of the Open5e snapshot; they're the wording Wizards publishes for
  SRD 5.2.1 and SRD 5.1, stored in config.
- **Magic item prices**: SRD magic items have no prices, so their value is 0 unless the DM enters one.
- **Death**: instant death and dropping to 0 HP are reported, but there's no "dead" state or death-save tracker.
- **Exhaustion levels** aren't tracked; Exhaustion is a single condition.
- **AC isn't computed from armor**; it's entered.
- **Hit Dice and rest HP recovery** aren't modelled; "long rest" only restores spell slots.
- **Multiclassing** isn't supported (one class per player).

## App
- **Potion prices**: Open5e's `srd-2024` copy lists no price for most magic potions (stored as 0), so the
  Compendium shows none; Potion of Giant Strength and Potions of Healing have no rarity there (it varies by type
  and is given in their tables).
- **Creature stat blocks** in the Compendium show what Open5e's `srd-2024` copy has. It has no "Legendary Action
  Uses" count, lair notes or Gear line, so those are missing; legendary actions themselves are listed.
- **Sign-in email** needs your own SMTP server; without one, links are printed in the back-end console.
- **Homebrew** uses the content-pack fields: creature attacks are text (no structured to-hit or damage for combat
  tools), and a homebrew entry copied from the SRD keeps only those fields. Deleting homebrew that a campaign uses
  (an NPC's stat block, an item) leaves that link pointing nowhere, and so does moving a campaign to another
  install. Export my data includes your homebrew as a content pack you can add there, but its entries get pack keys,
  so links from imported campaigns are not reconnected.
- **`/api/srd/statblocks`** (Create NPC › From a creature's stat block, the encounter builder's search) lists every
  creature on the server, including packs and homebrew the asking account can't see in the Library.
- **Content packs** cover spells, weapons, items and creatures (not classes, species or rules), and pack files
  are trusted: anyone who can write to `backend/var/packs/` controls what they contain.
- No HTTPS of its own: put it behind a TLS proxy before exposing it to the internet. The cookie gets the Secure
  flag only when the app sees the request as HTTPS (run uvicorn with `--proxy-headers` behind the proxy).
- **Campaign import** creates a new campaign each time; there's no export or merge into an existing campaign yet.
  Imported characters get default scores, HP 1 and level 1 unless the file sets them.
- **Maps**: pins can't be dragged; use Move pin, then tap the new spot. Images are not resized or tiled, so very
  large maps load whole. Image addresses are fetched by the server once (http/https, public addresses only); a
  site that blocks automated downloads won't work: download the image and add the file instead.
- **Export my data** restores each campaign you run, and your characters from other people's campaigns as
  one-character campaigns you run (their DM's campaign itself isn't yours to export). Ledger, loot log,
  encounters, access lists and bookmarks aren't included.
- **Encounter history** starts with this version: encounters ended before it have no log or end summary. Only
  changes made while an encounter is running are logged, and turn-by-turn order isn't (rounds are).
- **Item kinds** follow the categories in Open5e's `srd-2024` copy: "Mundane" is the SRD equipment list, "Wondrous"
  is the "Wondrous Item" category (which also files an Airship and the Ioun Stone among equipment), and magic
  weapons and armor appear once per variant (for example each +1 weapon).
- No real-time push: the player combat view polls every 4 seconds; other views refresh after your own changes.
- Currency values must be whole copper amounts.
- No combat dice rolling (by design); initiative is entered by hand. Optional DM world rolls use the Dice Roller add-on.
- Only additive database upgrades: new columns are added automatically on start-up, but renamed or removed
  columns would still need `python -m app.seed --reset` or a fresh database.
- The player Map page is read-only and shows pins only; pins don't open a location panel for players yet.
- Item editing in the UI is limited (add from SRD via the API, move via trades); full item forms come next.
- Offline: the PWA shell opens offline, but campaign data needs the server.
- Losing access to your email means losing that account; recovery gets you back into campaigns (as DM, with a
  recovery key or a co-DM), not into the old account. A player's access is restored by a DM giving their new
  account access to the character.
- The sign-in form reveals whether an email or user name has an account (the owner's choice; see DECISIONS).
- Campaign export leaves out the ledger, loot log, maps, encounters, access and players' NPC notes; items in
  containers nobody carries come back in the party fund.
- Premade characters start without armor or equipment (AC shown is unarmored) and without spells chosen.
- Notifications appear in the app only (checked every 30 seconds); there are no push or email notifications.
- Players share their whole Notes text, not single notes.
- Add-ons: one shard tracker and one commission menu per campaign. Campaign export and "Export my data" leave out
  add-on settings, tracker images and commissions. Deleting a campaign leaves its add-on image files on disk (as for
  map images).
- Library › Food: the SRD 5.2.1 has only Rations as a food item, plus the Food, Drink, and Lodging price table (ale,
  bread, cheese, meals, wine). The other 100 foods and drinks are the app's own (labelled App-made): their weights,
  storage and attributes, and the prices of anything not in that table, are house numbers. Spoilage isn't tracked;
  "Perishable" and the rest are labels for the DM. Inn stays are in the table but not sold as items.
- Player views don't show character pictures yet; only the DM views do.
- The SRD 5.2.1 snapshot has no fixed Initiative score for creatures, so "Automatic" Initiative uses 10 + the
  Initiative modifier (the passive-check formula; see DECISIONS). Surprise (Disadvantage on the roll) is applied at
  the table: enter the roll you kept.
- Encounter difficulty follows the SRD 5.2.1 budget only: it does not adjust for allies, mixed levels (each
  character's own budget is added), or the SRD's troubleshooting advice (many creatures, CR 0, powerful creatures).
  Player characters placed on the enemy side have no XP value and are not counted.
- Loot Drops: the SRD 5.2.1 has no treasure tables or treasure-by-XP guidance, so the loot tables and the gold
  suggestion are this app's own (labelled as such). Loot Drops don't generate spell scrolls; make them with the
  Scroll scribe add-on, which prices them from the SRD scribing costs. Editing a Loot Drop after it was used in an encounter does
  not change that encounter's loot.
- Scroll scribe: the consumed-materials price is read from each spell's Material text; a price per target or per
  use is counted once, and the DM can type another amount. Scribing time is shown, not tracked (no coins are taken
  and the calendar doesn't move).
- Shops: campaign export leaves out shop stock (like the other add-ons' data). Bars, inns, farmers, general stores and
  the Grocer, Bakery and Butcher shop types stock the app's built-in food and drink (App-made). The generator's ranges are house numbers, not SRD rules.
- Tabletop fog of war is drawn in the browser: a player's browser downloads the whole map image, so someone who
  opens the image file directly can see under the fog. Tokens under fog are never sent to players.
- Tabletop: no walls or line of sight, no area-of-effect templates (only the range of a spell), no difficult
  terrain cost in the ruler. Player character spaces are one square (SRD species are Small or Medium). Spells with
  a range of Self or Touch show their range text but no overlay.
- Scenes and their tokens are not part of "Export my data" or campaign export yet.
- The tabletop updates by polling every 2–3 seconds, not instantly.
- Combat moves: the app has no "equipped" flag, so the weapon attacks offered are the character's Attacks list. A
  move spends the action but not a spell slot, Focus Point or other limited use (spend those on the sheet). Haste's
  limit on what its extra action can do, Action Surge, and legendary actions are not tracked; the DM can restore an
  action by tapping its circle. Class features are sorted by the words in their text, so a feature that only
  mentions a Bonus Action or Reaction can show up in that list. Potions are found by SRD key, the item type
  "potion", or "Potion" in the name.


- Calendar and Travel: custom and content-pack calendars have no weekdays, leap years, holidays or intercalary
  days beyond what the DM enters as months; there is no time of day. Travel uses the three SRD paces only: no
  mounts, vehicles, terrain, forced march or a party's slower members; distances are typed in by the DM, not
  measured on a map. Removing a journey from the log does not move the calendar back.

- Faction reputation: renown is per character (no party-wide standing); the app doesn't check rank requirements other
  than renown, nor apply perks (quartermaster discounts, stipends) automatically. Neither add-on is in the campaign
  export, like the other add-ons.
- Relationship map: no automatic layout beyond placing new people apart; links are straight lines; NPCs' free-text
  faction field is not turned into map links.

- Bastion: the SRD has no Bastion rules, so the built-in rules are App-made (original names and numbers); book rules
  only arrive through a private content pack. The add-on doesn't pay wages itself (pay them from the Vault), doesn't
  apply event effects (lost defenders, gold, damaged facilities: the DM edits those) and isn't in the campaign export.

- Import & export: a `.tablet` doesn't include the add-ons' data (factions, bastions, calendar, trackers and so on),
  the ledger, encounters or people's access. Content packs are shared by everyone on the server; there are no
  per-user packs. NPC pictures come only from content-pack creatures (there is no NPC picture upload). Item pictures
  are shown in the Library, not on items in a character's inventory.

- Account characters (Home › Characters) carry the sheet only: items and coins stay with each campaign copy, and
  Save back doesn't bring them. Accepting a campaign invite doesn't yet offer to bring an account character; join,
  then use Characters › Play this character. A campaign imported from a `.tablet` starts on no content packs; tick
  them in Campaign settings. Generators (Loot Drops, shop stock, encounter search) still read every pack on the
  server, not only the campaign's.

## Sending stones

- Inventory lists don't mark which items are sending stones yet; the Sending stones page lists them.
- Stones and their messages aren't in `.tablet` campaign files (like other add-on data).

## Loot at a location

- Splitting a location's coins leaves out coins with no exchange value; any odd coppers stay at the location.
- The claimed list isn't in campaign files (like the item log); an item's own first location is.

## Sign in with Google

- Needs an `https://` domain address (or `localhost`); a plain-HTTP IP address can't use it. See `docs/google-sign-in.md`.
- There is no "unlink Google" button yet; a server owner can clear `users.google_sub`.
- On some phones an installed (home-screen) app opens Google in a separate browser, and the sign-in then fails with
  "started in another browser". Email sign-in links still work there.

## Journal and planning tools
- Quest, session and downtime history are not yet included in campaign exports (same existing limitation as
  other add-ons); downtime exhaustion itself is included with the character sheet. Keep server backups.
- Sessions use the group's manually entered local date/time, not RSVP or external calendar sync.
- The Timeline uses manual Calendar events and published session recaps (first 2,000 recap characters).
- Downtime activities log the plan but do not automatically craft items, transfer money, or resolve checks.
  Downtime exhaustion's disadvantage is a reminder, since manual dice are used for ability checks. Long
  rests restore spell slots; HP and Hit Dice are still manual. Older downtime periods are retained in the
  database; the add-on displays the latest period only.
- Random encounters generate one creature species per group, with distinct individual names. Location matching
  is a broad App-made suggestion, not official creature habitat data; an impossible combination returns an error
  rather than silently changing the requested difficulty. World dice results on the standalone page are temporary.

- Campaign import provenance is tracked only for imports made after the Content page update; older campaigns
  remain listed as exportable without an inferred import date.

- Play uses existing character fields. Languages can be entered with proficiencies; there are not yet separate structured player-language, appearance, personality or characteristics fields.

- Character edit requests are campaign-local and are not carried to newly imported campaign copies; resolved change events remain in the exported note history. Spell casting in Exploration records the selected slot (or cantrip); it does not automate spell effects or concentration, and encounter action/slot tracking remains manual in Combat. Existing free-text notes without timestamps are shown as Undated.
