# KNOWN_LIMITATIONS.md

Things the app cannot do automatically because the content is not in the SRD 5.2.1 snapshot (or
because of scope). Per CLAUDE.md rule 3, nothing here is filled in from memory; the app supports
manual entry instead.

## Missing from the SRD 5.2.1 snapshot (Open5e `srd-2024`)
- **Rules Glossary** is not in Open5e's `srd-2024` rules. Consequences:
  - **Carrying capacity** formula is not available. The sheet shows total carried weight and lets
    the user enter their carrying capacity manually.
  - **Short/Long Rest procedures** (what a rest restores in general) are not available as text. Rest
    buttons only apply recoveries stated in snapshot text: class feature recharge sentences, spell
    slot / Pact Magic recharge sentences, Exhaustion ("Finishing a Long Rest removes 1 ... level"),
    and Temporary Hit Points ("last until ... you finish a Long Rest"). Restoring HP and Hit Point
    Dice on a rest is a user choice in the rest dialog (manual amounts), not an automatic rule.
  - Glossary definitions (e.g. "Unarmed Strike", "Speed") are not shown in the reference.
- **Skills, abilities, languages** exist only as tables inside rules text (parsed from there).
- **Spell lists per class** come from each spell's `classes` field (Open5e), not from a separate
  SRD "Spell Lists" section.
- **Weapon Mastery** properties are shown as text; the app doesn't track which masteries a character
  has chosen beyond a free-text note.
- **Images/illustrations**: none are included.
- **Multiclass proficiencies**: the "gain only some proficiencies" details per class are not in the
  snapshot. Saves and training come from the first class; add the rest under "Other proficiencies"
  or as custom effects.
- **Passive Insight / Investigation**: not computed (the snapshot only defines Passive Perception).
- **Unarmed Strike** and other Rules Glossary actions are not listed as attacks; add a custom weapon.
- **Currency**: only "GP" appears in the snapshot (item costs, starting equipment). Other coin types
  can be added as user-defined rows.
- **Armor penalties** (e.g. Strength requirement effects, untrained armor) are shown as warnings, not
  applied, because the Equipment rule text for them is not in the snapshot.
- **Attunement limit**: the number of items a creature can be attuned to isn't stated in the
  snapshot's magic item text, so the app counts attuned items but doesn't enforce a maximum.
- **Feat ability increases** are picked by the user (the feat picker offers +0/+1/+2 per ability for
  feats whose text grants increases); the engine doesn't check them against the feat's wording.
- **Prepared spell limits** come from the class table column; the app shows the count against the
  limit but doesn't block preparing more.

## Scope (Run A)
- No accounts, sync, campaigns, or DM view (planned for Run B, see `PLAN.md`).
- No dice rolling, virtual tabletop, or AI chat (by design).
- The source code URL in `src/config.ts` is a placeholder until `VITE_SOURCE_CODE_URL` is set at build time.
