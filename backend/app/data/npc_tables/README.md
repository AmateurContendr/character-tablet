# NPC generator tables

These JSON files are **original, user-editable content written for this project**. They are not SRD text and
not taken from any published book. Edit them freely; the generator reloads them on each request.

- `races.json`: one entry per race the generator offers. `srd_key` must be an SRD 5.2.1 species (Open5e `species`)
  or an SRD 5.2.1 creature key (used for its walking speed); the test suite checks this. Each race has its own given names (by gender),
  family names, a name pattern, appearance details, traits, and quirks. An orc gets an orc name.
- `roles.json`: NPC roles. Each maps to SRD 5.2.1 stat blocks (Open5e `creatures` keys) and to
  SRD class keys that fit the role.
- `common.json`: shared pools (genders, dispositions, voices, mannerisms, goals, secrets, extra traits
  and quirks) used for every race.

Name patterns can use `{given}`, `{family}`.
