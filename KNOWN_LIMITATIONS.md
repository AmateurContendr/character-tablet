# Known limitations (first draft)

## Rules / SRD data
- **Warlock Pact Magic slot level** isn't in the snapshot's class table data; the app tracks the number of pact
  slots only.
- **Open5e full-caster slot data has a gap** (see DECISIONS.md); handled with the SRD multiclass table.
- **8 of 325 SRD stat blocks** list a passive Perception that doesn't follow from their own scores and skills
  (e.g. black bear, blink dog). The app always recomputes, so those NPCs can differ from the printed number.
- **Race traits** (ability score increases, darkvision, resistances) aren't applied automatically; only walking
  speed is applied to generated NPCs.
- **The SRD 5.1 attribution text** isn't part of the Open5e snapshot; it's the wording Wizards publishes for
  SRD 5.1, stored in config.
- **Magic item prices**: SRD magic items have no prices, so their value is 0 unless the DM enters one.
- **Death**: instant death and dropping to 0 HP are reported, but there's no "dead" state or death-save tracker.
- **Exhaustion levels** aren't tracked; Exhaustion is a single condition.
- **AC isn't computed from armor**; it's entered.
- **Hit Dice and rest HP recovery** aren't modelled; "long rest" only restores spell slots.
- **Multiclassing** isn't supported (one class per player).

## App
- **No logins.** The role switcher is a convenience, not security; anyone on the network can open DM views.
- No real-time push: the player combat view polls every 4 seconds; other views refresh after your own changes.
- Currency values must be whole copper amounts.
- No dice rolling (by design); initiative is entered by hand.
- No database migrations yet: schema changes need `python -m app.seed --reset` or a fresh database.
- Item editing in the UI is limited (add from SRD via the API, move via trades); full item forms come next.
- Offline: the PWA shell opens offline, but campaign data needs the server.
