# Map packs (`map-pack/1`)

A map pack is a ZIP that adds a campaign map with pins to your own account. Maps are **your data**, not app
content: Character Tablet ships no maps, and a pack you add is stored privately on the server you use, under your
account and campaign. Players see a map only after the DM ticks **Players can see this map**, and each pin can be
hidden from them too.

Add one from **Notes › Maps › Add map** or **Map › Add map**. You can also add a single picture (PNG, JPEG, GIF or
WebP) or a picture link; both give a map with no pins. A link is downloaded once and kept on the server; the app
never loads it from the other site again.

## What's in the ZIP

```
manifest.json      required
map.png            the pictures the manifest names (PNG, JPEG, GIF or WebP)
map-labeled.png
README.txt         optional, ignored
```

The files may also sit in one top-level folder. Anything not named in the manifest is ignored.

## manifest.json

```json
{
  "schema": "map-pack/1",
  "id": "thistlewick-village",
  "name": "Thistlewick Village",
  "images": {
    "base":    { "file": "map.png",         "width": 1500, "height": 1000, "role": "unlabeled base map" },
    "labeled": { "file": "map-labeled.png", "width": 750,  "height": 500,  "role": "copy with printed labels" }
  },
  "aspectRatio": 1.5,
  "markers": [
    { "id": "mossford-mill",   "label": "Mossford Mill",   "type": "farm",   "x": 0.25, "y": 0.40, "confidence": "high" },
    { "id": "the-gilded-newt", "label": "The Gilded Newt", "type": "tavern", "x": 0.60, "y": 0.55 },
    { "id": "north-road",      "label": "To the North Road", "type": "exit", "x": 0.50, "y": 0.00, "confidence": "low" }
  ]
}
```

(The names above are invented.)

| Field | Rules |
| --- | --- |
| `schema` | exactly `"map-pack/1"` |
| `id` | letters, digits, `.`, `_`, `-`; up to 100 characters |
| `name` | 1-200 characters |
| `images` | 1-8 entries; must include `base` (shown by default). Keys: letters, digits, `_`, `-`. `width` and `height` must match the real picture; every picture must have the base picture's proportions (within 2%). `file` is a plain path inside the ZIP (no `..`, no leading `/`, no `\`). |
| `aspectRatio` | optional; if given, must match the base picture |
| `markers` | up to 2000; `id` unique; `label` up to 200 characters |
| `markers[].type` | `home`, `shop`, `inn`, `tavern`, `shrine`, `farm`, `civic`, `landmark` or `exit` (sets the pin icon) |
| `markers[].x`, `y` | numbers from 0 to 1: fractions of the picture's width and height, origin top-left. The same values fit every picture in the pack. |
| `markers[].confidence` | optional `high`, `medium` or `low` (shown to the DM only) |

Other fields are allowed and ignored.

## Limits and safety

The ZIP may be at most 80 MB with 64 files; each picture at most 25 MB and 100 megapixels (20,000 px a side).
ZIPs with absolute paths, `..`, backslashes, drive letters, links or encryption are refused. Pictures are
recognised from their bytes; SVG is not accepted.

## Getting packs out again

- **Map › More map actions › Download as map pack** gives one map as a pack, with every pin as it is now.
- **Account settings › Your data › Export my data** gives one ZIP with your campaigns, characters, notes and every
  map as a pack folder. **Import an export** on any install restores them. Maps may contain copyrighted artwork;
  keep exports for personal use.
