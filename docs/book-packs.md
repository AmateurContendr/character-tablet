# Book packs (`.bookpack`)

A book pack is one book you own, for your own use in the app: the text of the book, and Library entries for the
creatures, items, spells and other things that book introduces. Everything in the example here is invented.

**Keep book packs private.** They hold the text of a book you bought. Never commit one, or any part of one, to this
repository (`*.bookpack` is ignored by git, but the folder you build it from is not), and don't share them.

## What happens to it in the app

Upload it under **Library › My books**, or anywhere the app imports files.

- **The text** is on your account only. Nobody else can open, search or list it: not players, co-DMs or friends.
- **The Library entries** show in your Library with the book's title as their source. To use them in a campaign, tick the
  book under the campaign's content packs. Its DMs then see the entries; players never do. What you make from an entry,
  such as an NPC or an item you give a player, is part of the campaign like any other.
- **Campaign files** (`.tablet`) name the book but never carry any of it.
- **Uploading the same book again** (same `id`) asks first, then replaces its text and entries. That is how you add
  chapters as you convert them. Chapters you added or edited in the app are lost, so download the book first if you
  want to keep them.
- **Download book pack** in the book writes the whole file again, so you don't need to keep the original.

## What is in the file

A ZIP, ending in `.bookpack`:

```
book.json                     the title and the chapters, in order
chapters/01-the-ferry.md      the text of each chapter
chapters/02-the-mill.md
pack.json                     optional: the Library entries
pictures/bell.png             optional: pictures and maps that pack.json names
```

Text files are UTF-8. A file can hold at most 300 chapters and 400 files, and be at most 80 MB.

### `book.json`

```json
{
  "format": "dungeon-tablet-book/1",
  "title": "The Lantern Road",
  "id": "lantern-road",
  "chapters": [
    { "title": "Chapter 1: The Ferry", "file": "chapters/01-the-ferry.md" },
    { "title": "Chapter 2: The Mill", "file": "chapters/02-the-mill.md" }
  ]
}
```

`id` (lower-case letters, digits and dashes) is what makes a later file a new version of the same book. Choose one and
keep it. Left out, it comes from the title. Unknown fields are refused, here and in `pack.json`.

### Chapters

Markdown, with only what the app's reader shows:

- `##` to `####` headings, paragraphs, `**bold**`, `*italic*`
- `- ` and `1. ` lists, one level deep
- tables: `| d4 | Sound |` with a `| --- | --- |` line under the header row; no `|` inside a cell
- `> ` for boxed text and sidebars. Start each line of the box with `>`.

There are no pictures or links in the text, and HTML shows as plain characters. Put a blank line between paragraphs.
The chapter's title comes from `book.json`, so don't repeat it as the first heading. All headings look alike, so keep
their wording clear ("Area 5: Kitchen").

```markdown
The ferryman **Oswin** waits at the dock.

### The dock

> Fog rolls over the water. A bell rings twice.

- A coil of wet rope
- A lamp with no oil
```

### `pack.json`

The content-pack format, described field by field in
[`content-packs.example/README.md`](../content-packs.example/README.md): `creatures`, `items` (potions and magic items
too), `weapons`, `spells`, `locations`, `maps`, `factions`, `commission_menus`, `bastion_rules` and `creature_pictures`.
`name` is required but replaced by the book's title. A book pack can't use `includes`, `addons`, `templates` or
`calendars`.

```json
{
  "name": "The Lantern Road",
  "creatures": [
    {
      "name": "Lantern Wisp", "size": "tiny", "type": "Fey", "alignment": "neutral",
      "armor_class": 14, "hit_points": 9, "hit_dice": "2d4 + 4", "speed": { "walk": 0, "fly": 40 }, "hover": true,
      "challenge_rating": "1/4", "abilities": { "dexterity": 18, "constitution": 14 },
      "traits": [{ "name": "Glow", "description": "The wisp sheds dim light." }],
      "actions": [{ "name": "Singe", "description": "Melee attack: +6 to hit, 3 (1d6) fire damage.", "kind": "action" }]
    }
  ],
  "items": [
    { "name": "Oswin's Bell", "type": "Wondrous item", "rarity": "Uncommon", "description": "Rings twice when fog is near." }
  ]
}
```

- Add only what the book itself introduces. The SRD's creatures, items and spells are already in every Library, and so
  are entries from your other packs.
- Copy numbers as printed. If something can't be read, leave the field out and tell the owner; never fill it in from
  memory.
- Names must be unique within `creatures`, and across `spells`, `weapons` and `items` together.

## Making one

Lay the files out in a folder **outside this repository**, then:

```
cd backend
uv run python scripts/book_pack.py /path/to/folder /path/to/lantern-road.bookpack
```

It checks everything the app checks on upload and says what is wrong, or writes the file and lists what is in it.

To convert a book from PDFs a chapter at a time, keep the folder: add the new chapter to `chapters/`, list it in
`book.json`, add its new entries to `pack.json`, run the script and upload the result over the last one.

A PDF, saved web page, Markdown or text file can also go straight into **My books**. That gives you the text only, with
no Library entries, and a PDF's headings, tables and columns often come out rough.
