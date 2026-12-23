"""Pydantic request models. Responses are built in app.services.views (stored fields + derived stats)."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.srd.catalog import ABILITIES

# SRD 5.2.1 › The Six Abilities › Ability Scores: "Each ability has a score from 1 to 20, although some monsters
# have a score as high as 30."
Score = Field(default=10, ge=1, le=30)
Disposition = Literal["friendly", "neutral", "hostile"]
ContainerType = Literal["bag", "chest", "stash", "inventory", "party_fund", "loot", "vault", "other"]


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CampaignIn(Model):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    notes: str = ""


class CampaignDeletion(Model):
    name: str


class CampaignNew(CampaignIn):
    """Create campaign: which of your installed content packs the campaign runs on (pack keys, "pack-<name>")."""

    packs: list[str] = Field(default_factory=list, max_length=200)
    # A campaign template from one of those packs ("<pack key>:<index>"); its pack is added to `packs`.
    template: str | None = Field(default=None, max_length=200)


class CampaignPacksIn(Model):
    packs: list[str] = Field(default_factory=list, max_length=200)


class CampaignPatch(Model):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    notes: str | None = None
    current_location_id: int | None = None


class CurrencyIn(Model):
    """A custom currency (Currency add-on). Its value is given in copper, or as an exchange rate: one of it is worth
    `rate` of the coin `rate_coin` (e.g. 2.5 gp); the rate must come to a whole number of copper pieces."""

    name: str = Field(min_length=1, max_length=80)
    abbreviation: str = Field(min_length=1, max_length=12, pattern=r"^[A-Za-z0-9]+$")
    value_in_copper: int | None = Field(default=None, ge=1)
    rate: float | None = Field(default=None, gt=0, le=10_000_000)
    rate_coin: str | None = Field(default=None, max_length=12)
    convertible: bool = True

    @model_validator(mode="after")
    def _value(self):
        if self.value_in_copper is None and (self.rate is None or not self.rate_coin):
            raise ValueError("Give the value in copper, or an exchange rate against a coin")
        return self


class CurrencyPatch(Model):
    name: str | None = None
    abbreviation: str | None = Field(default=None, min_length=1, max_length=12, pattern=r"^[A-Za-z0-9]+$")
    value_in_copper: int | None = Field(default=None, ge=1)
    rate: float | None = Field(default=None, gt=0, le=10_000_000)
    rate_coin: str | None = Field(default=None, max_length=12)
    convertible: bool | None = None
    active: bool | None = None  # whether the campaign uses the coin (shown in purses and money forms)


class LocationIn(Model):
    name: str = Field(min_length=1, max_length=200)
    details: str = ""
    dm_notes: str = ""
    parent_id: int | None = None
    revealed: bool = False
    nicknames: list[str] = []
    population: str = Field(default="", max_length=80)
    population_stats: str = ""


class LocationPatch(Model):
    name: str | None = None
    details: str | None = None
    dm_notes: str | None = None
    parent_id: int | None = None
    revealed: bool | None = None
    nicknames: list[str] | None = None
    population: str | None = Field(default=None, max_length=80)
    population_stats: str | None = None


class MapIn(Model):
    name: str = Field(min_length=1, max_length=200)
    location_id: int | None = None


class MapPatch(Model):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    location_id: int | None = None
    revealed: bool | None = None
    is_default: bool | None = None


# Map-pack marker types ("map-pack/1"); each has its own pin icon.
PIN_TYPES = ("home", "shop", "inn", "tavern", "shrine", "farm", "civic", "landmark", "exit")
PinType = Literal["home", "shop", "inn", "tavern", "shrine", "farm", "civic", "landmark", "exit"]


class PinIn(Model):
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    label: str = Field(default="", max_length=200)
    location_id: int | None = None
    type: PinType = "landmark"
    revealed: bool = True


class PinPatch(Model):
    x: float | None = Field(default=None, ge=0, le=1)
    y: float | None = Field(default=None, ge=0, le=1)
    label: str | None = Field(default=None, max_length=200)
    location_id: int | None = None
    type: PinType | None = None
    revealed: bool | None = None


class Attack(BaseModel):
    """An attack. Attack and damage bonuses are derived (ability modifier, proficiency, magic bonus)."""

    name: str
    ability: Literal["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"] = "strength"
    proficient: bool = True
    damage_dice: str = Field(default="", pattern=r"^$|^\d+d\d+$")
    damage_type: str = ""
    magic_bonus: int = 0
    notes: str = ""


class CreatureBase(Model):
    name: str = Field(min_length=1, max_length=200)
    strength: int = Score
    dexterity: int = Score
    constitution: int = Score
    intelligence: int = Score
    wisdom: int = Score
    charisma: int = Score
    max_hp: int = Field(default=1, ge=1)
    current_hp: int | None = Field(default=None, ge=0)
    temp_hp: int = Field(default=0, ge=0)
    armor_class: int = Field(default=10, ge=0)
    speed: int = Field(default=30, ge=0)
    conditions: list[str] = []
    concentrating_on: str | None = None
    save_proficiencies: list[str] | None = None
    skill_proficiencies: list[str] = []
    skill_expertise: list[str] = []
    spellcasting_ability: str | None = None
    location_id: int | None = None
    race: str = ""
    attacks: list[Attack] = []

    @field_validator("save_proficiencies")
    @classmethod
    def _saves(cls, v):
        if v is not None:
            bad = [a for a in v if a not in ABILITIES]
            if bad:
                raise ValueError(f"Unknown abilities {bad}")
        return v

    @field_validator("spellcasting_ability")
    @classmethod
    def _sa(cls, v):
        if v not in (None, "") and v not in ABILITIES:
            raise ValueError("Unknown ability")
        return v or None


class Spell(BaseModel):
    name: str
    level: int = Field(default=0, ge=0, le=9)
    srd_key: str | None = None
    prepared: bool = True
    concentration: bool = False


class Feature(BaseModel):
    name: str
    desc: str = ""
    source: str = "custom"


class PlayerIn(CreatureBase):
    downtime_exhaustion: int = Field(default=0, ge=0)
    player_name: str = ""
    gender: str = Field(default="", max_length=40)
    class_key: str | None = None
    subclass: str = ""
    level: int = Field(default=1, ge=1, le=20)
    background: str = ""
    proficiencies: list[str] = []
    spell_slots_used: list[int] = Field(default_factory=lambda: [0] * 9, min_length=9, max_length=9)
    pact_slots_used: int = 0
    spells: list[Spell] = []
    features: list[Feature] = []
    backstory: str = ""
    notes: str = ""
    dm_notes: str = ""


class PremadeIn(Model):
    premade_id: str = Field(min_length=1, max_length=40)
    name: str | None = Field(default=None, max_length=200)  # rename the character if you like
    player_name: str = ""


class NpcIn(CreatureBase):
    disposition: Disposition = "neutral"
    statblock_key: str | None = None
    challenge_rating: str = "0"
    actions: list[dict[str, Any]] = []
    traits: list[dict[str, Any]] = []
    appearance: str = ""
    faction: str = ""
    voice: str = ""
    mannerisms: str = ""
    goals: str = ""
    secrets: str = ""
    personality: str = ""
    gender: str = ""
    role: str = ""
    npc_class: str = ""
    alignment: str = ""
    tags: list[str] = []
    revealed: bool = False
    active: bool = False


def patch_of(model: type[BaseModel], name: str) -> type[BaseModel]:
    """A PATCH model: same fields, all optional, no defaults applied."""
    import copy

    from pydantic import create_model

    fields = {}
    for k, f in model.model_fields.items():
        fi = copy.copy(f)
        fi.default, fi.default_factory = None, None
        fields[k] = (f.annotation | None, fi)
    return create_model(name, __base__=Model, **fields)  # type: ignore[call-overload]


PlayerPatch = patch_of(PlayerIn, "PlayerPatch")
NpcPatch = patch_of(NpcIn, "NpcPatch")


class CharacterEditIn(Model):
    before: dict[str, Any]
    changes: dict[str, Any]


class CharacterEditDecision(Model):
    decision: Literal["approved", "rejected"]


class PlayerNoteIn(Model):
    kind: Literal["player_note", "dm_note", "message"]
    body: str = Field(min_length=1, max_length=20000)


class CastSpellIn(Model):
    spell_index: int = Field(ge=0)
    slot_level: int = Field(default=0, ge=0, le=9)
    pact: bool = False


class ContainerIn(Model):
    name: str = Field(min_length=1, max_length=200)
    type: ContainerType = "bag"
    owner_creature_id: int | None = None
    owner_location_id: int | None = None
    parent_id: int | None = None
    notes: str = ""
    hidden_from_players: bool = False


ContainerPatch = patch_of(ContainerIn, "ContainerPatch")


class ItemIn(Model):
    name: str = Field(min_length=1, max_length=200)
    type: str = "gear"
    quantity: int = Field(default=1, ge=1)
    weight: float = Field(default=0, ge=0)
    value_cp: int = Field(default=0, ge=0)
    rarity: str = ""
    description: str = ""
    magic_properties: str = ""
    requires_attunement: bool = False
    shared: bool = False
    attuned_to_id: int | None = None
    container_id: int | None = None
    location_id: int | None = None
    # Where a player first obtained it (optional).
    found_location_id: int | None = None
    # Loot lying at a location that players may claim.
    claimable: bool = False


ItemPatch = patch_of(ItemIn, "ItemPatch")


class ItemFromSrd(Model):
    srd_key: str
    quantity: int = Field(default=1, ge=1)
    container_id: int | None = None
    location_id: int | None = None


class TransactionIn(Model):
    """A manual ledger note. It records history only and does not change any balance."""

    kind: Literal["coin", "item"] = "coin"
    currency_abbr: str = ""
    item_name: str = ""
    amount: int = Field(ge=0)
    from_label: str = ""
    to_label: str = ""
    reason: str = ""


class TransactionPatch(Model):
    reason: str | None = None


class PlannedCreature(Model):
    statblock_key: str = Field(min_length=1, max_length=120)
    count: int = Field(default=1, ge=1, le=50)


class EncounterSide(Model):
    """One side of an encounter: campaign creatures (players and NPCs) and compendium creatures with counts."""

    creature_ids: list[int] = []
    statblocks: list[PlannedCreature] = []


class EncounterRoster(Model):
    friendly: EncounterSide = EncounterSide()
    enemy: EncounterSide = EncounterSide()
    # Present but not fighting (spectating or waiting): not in initiative, not counted for XP.
    noncombatant: EncounterSide = EncounterSide()


class LootItemIn(Model):
    """A loot item: from the Library (srd_key) or written by the DM (name)."""

    srd_key: str | None = None
    name: str = Field(default="", max_length=200)
    description: str = ""
    quantity: int = Field(default=1, ge=1, le=10000)
    # Value of one, in copper, for the DM's own items (Library items take the Compendium's price).
    value_cp: int = Field(default=0, ge=0)
    type: str = Field(default="", max_length=80)


class EncounterLoot(Model):
    """Loot added to the encounter's loot container (optional)."""

    items: list[LootItemIn] = []
    coins: dict[str, int] = {}


class EncounterIn(Model):
    name: str = Field(min_length=1, max_length=200)
    location_id: int | None = None
    loot_container_id: int | None = None
    creature_ids: list[int] = []
    roster: EncounterRoster | None = None
    loot: EncounterLoot | None = None
    # A saved Loot Drop (Loot Drops add-on) whose contents go in the encounter's loot.
    loot_drop_id: int | None = None


class EncounterEdit(Model):
    """The whole encounter as the Create Encounter pages edit it."""

    name: str = Field(min_length=1, max_length=200)
    location_id: int | None = None
    roster: EncounterRoster
    loot: EncounterLoot | None = None
    loot_drop_id: int | None = None


class EncounterPatch(Model):
    name: str | None = None
    location_id: int | None = None
    loot_container_id: int | None = None


class ParticipantIn(Model):
    creature_id: int
    initiative: int | None = None
    tiebreak: int = 0
    visible_to_players: bool = True


class ParticipantPatch(Model):
    initiative: int | None = Field(default=None, ge=-20, le=60)
    tiebreak: int | None = None
    visible_to_players: bool | None = None
    side: Literal["friendly", "enemy"] | None = None


class InitiativeEntryIn(Model):
    participant_id: int
    # The d20 rolled at the table (the app adds the creature's Initiative modifier), or the total already added up.
    roll: int | None = Field(default=None, ge=1, le=20)
    total: int | None = Field(default=None, ge=-20, le=60)


class InitiativeSetup(Model):
    mode: Literal["auto", "manual"]
    npc_mode: Literal["auto", "each", "group"] = "auto"
    group_roll: int | None = Field(default=None, ge=1, le=20)
    entries: list[InitiativeEntryIn] = []


class TurnOrderIn(Model):
    participant_ids: list[int]
    moved_id: int | None = None


class Amount(Model):
    amount: int = Field(ge=0)


class TempHp(Model):
    amount: int = Field(ge=0)
    keep_higher: bool = True


class ConditionChange(Model):
    add: list[str] = []
    remove: list[str] = []


class Concentration(Model):
    spell: str | None = None


class SlotChange(Model):
    level: int = Field(ge=1, le=9)
    delta: int = Field(description="+1 to spend a slot, -1 to restore one")


class PactSlotChange(Model):
    delta: int


class Transfer(Model):
    from_ref: str
    to_ref: str
    amounts: dict[str, float]  # a coin the campaign shows with decimals (e.g. 2.5 gp) becomes smaller coins
    reason: str = ""
    allow_change: bool = True


class Exchange(Model):
    holder: str
    from_abbr: str
    to_abbr: str
    amount: int = Field(ge=1)


class Split(Model):
    from_ref: str
    to_refs: list[str]
    amounts: dict[str, float]
    reason: str = ""


class TradeSide(Model):
    holder: str
    coins: dict[str, float] = {}
    items: list[tuple[int, int]] = []
    receive_container_id: int | None = None


class Trade(Model):
    a: TradeSide
    b: TradeSide
    reason: str = ""


class ItemMove(Model):
    to_container_id: int | None = None
    to_location_id: int | None = None
    quantity: int | None = Field(default=None, ge=1)
    reason: str = ""
    # With to_location_id: players there may claim it from the location's Loot section.
    claimable: bool = False


class ClaimIn(Model):
    quantity: int | None = Field(default=None, ge=1)


class ClaimCoinsIn(Model):
    # How much to take; leave out to take everything. Decimals as in Transfer.
    amounts: dict[str, float] | None = None


class DropLootIn(Model):
    coins_only: bool = False


class GenerateIn(Model):
    locks: dict[str, Any] = {}
    seed: int | None = None


class RerollIn(Model):
    npc: dict[str, Any]
    field: str
    locks: dict[str, Any] = {}
    seed: int | None = None


class SaveGenerated(Model):
    npc: dict[str, Any]
    location_id: int | None = None
    active: bool = False


class ShareIn(Model):
    shared: bool


class NoteIn(Model):
    text: str = ""


class LootLogIn(Model):
    text: str = Field(min_length=1)


# ---- Lore documents and note sharing ----

LORE_FONTS = ("garamond", "caveat", "dancing", "homemade", "kalam", "patrick", "fell")
LORE_BACKGROUNDS = ("parchment", "paper", "stone", "wood", "leather", "night")


class LoreIn(Model):
    title: str = Field(min_length=1, max_length=200)
    description: str = ""
    body: str = ""
    font: Literal["garamond", "caveat", "dancing", "homemade", "kalam", "patrick", "fell"] = "garamond"
    background: Literal["parchment", "paper", "stone", "wood", "leather", "night"] = "parchment"


class LorePatch(Model):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    body: str | None = None
    font: Literal["garamond", "caveat", "dancing", "homemade", "kalam", "patrick", "fell"] | None = None
    background: Literal["parchment", "paper", "stone", "wood", "leather", "night"] | None = None


class ShareWithIn(Model):
    """The player ids to share with (replaces the current list)."""

    player_ids: list[int] = []


# ---- Virtual tabletop ----------------------------------------------------------------------------------------


class SceneIn(Model):
    name: str = Field(min_length=1, max_length=200)
    map_id: int | None = None
    image_key: str = Field(default="base", pattern=r"^[A-Za-z0-9_-]{1,40}$")
    grid_px: float = Field(default=70, ge=8, le=2000)
    grid_x: float = Field(default=0, ge=-2000, le=2000)
    grid_y: float = Field(default=0, ge=-2000, le=2000)
    show_grid: bool = True
    encounter_id: int | None = None
    fog_on: bool = True
    player_ids: list[int] = []


class ScenePatch(Model):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    map_id: int | None = None
    image_key: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{1,40}$")
    grid_px: float | None = Field(default=None, ge=8, le=2000)
    grid_x: float | None = Field(default=None, ge=-2000, le=2000)
    grid_y: float | None = Field(default=None, ge=-2000, le=2000)
    show_grid: bool | None = None
    encounter_id: int | None = None
    fog_on: bool | None = None
    player_ids: list[int] | None = None


Cell = tuple[int, int]


class FogEdit(Model):
    """Reveal or hide squares, or the whole map ("all")."""

    reveal: list[Cell] = Field(default=[], max_length=20000)
    hide: list[Cell] = Field(default=[], max_length=20000)
    all: Literal["reveal", "hide"] | None = None


class TokenIn(Model):
    creature_id: int | None = None
    name: str = Field(default="", max_length=200)
    x: float = Field(default=0, ge=-500, le=5000)
    y: float = Field(default=0, ge=-500, le=5000)
    size: float | None = Field(default=None, gt=0, le=10)
    hidden: bool = False


class TokenPatch(Model):
    name: str | None = Field(default=None, max_length=200)
    x: float | None = Field(default=None, ge=-500, le=5000)
    y: float | None = Field(default=None, ge=-500, le=5000)
    size: float | None = Field(default=None, gt=0, le=10)
    hidden: bool | None = None
    dead: bool | None = None


class TokenMove(Model):
    x: float = Field(ge=-500, le=5000)
    y: float = Field(ge=-500, le=5000)


class Measure(Model):
    x0: float
    y0: float
    x1: float
    y1: float


class UseMove(BaseModel):
    """Take a move from the combat panel (its id from the panel's move list)."""

    move_id: str = Field(min_length=1, max_length=80)


class DrinkPotion(BaseModel):
    item_id: int


class EconomyEdit(BaseModel):
    """The DM restores (available=True) or removes an action, the Bonus Action or the Reaction."""

    kind: Literal["action", "bonus", "reaction"]
    slot: int = Field(default=0, ge=0, le=3)
    available: bool


class HasteIn(BaseModel):
    """Haste on for this many of the creature's turns (counting the current one), or until removed (turns null)."""

    on: bool
    turns: int | None = Field(default=None, ge=1, le=100)


class RollIn(BaseModel):
    """A roll the DM made at the table, for the prompt with this key (app.domain.tablerolls)."""

    key: str = Field(min_length=1, max_length=300)
    value: int = Field(ge=0, le=1_000_000)
