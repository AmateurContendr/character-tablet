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
- **Parts of `go-online.sh` haven't met the real services**: the whole initial setup worked on real Cloudflare on
  2026-12-28, but replacing a tunnel token has only run against a stand-in for its API and `cloudflared`.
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
- **My books** keeps text only, no pictures. A PDF uploaded on its own loses its headings, and tables or columns can come
  out jumbled. Books aren't in "Export my data"; download each one as a book pack.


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
  rather than silently changing the requested difficulty.

- Campaign import provenance is tracked only for imports made after the Content page update; older campaigns
  remain listed as exportable without an inferred import date.

- Play uses existing character fields. Languages can be entered with proficiencies; there are not yet separate structured player-language, appearance, personality or characteristics fields.

- Character edit requests are campaign-local and are not carried to newly imported campaign copies; resolved change events remain in the exported note history. Spell casting in Exploration records the selected slot (or cantrip); it does not automate spell effects or concentration, and encounter action/slot tracking remains manual in Combat. Existing free-text notes without timestamps are shown as Undated.

## Cloudflare Access allow list

- Friend invites don't go through the join page, so a friend whose email was taken off the gate's list (they left their
  last campaign) needs an invite link to get back in.
- Someone taken off the list keeps their gate session until it ends (a month at most). They can open their own account,
  but no campaign they were removed from.
- One sign-in has been tried against a stand-in for Cloudflare, not yet on a real gate (2026-12-28).
- The join page's rate limit is kept in memory, so it resets when the server restarts.
- Sign in on dragontablet.com only finds servers with https whose host allowed it (`FRONT_PAGE_SIGN_IN`). Home network addresses have to be
  opened directly.
- Server names on dragontablet.com are first come, first served, and anyone who guesses a name can see the address behind
  it. A name is only re-checked when its server or someone who wants the name asks, so one can outlive its server.
