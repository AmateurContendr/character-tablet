"""SQLAlchemy tables for the campaign object model.

Creature is the base class; Player and NPC extend it (single-table inheritance on `kind`). Only stored inputs
live here. Derived stats are computed in app.domain.rules and attached by app.services.views.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


def now() -> datetime:
    return datetime.now(UTC)


class Campaign(Base):
    __tablename__ = "campaigns"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    # Provenance for campaign-file imports and restores; unknown for campaigns predating this field.
    imported_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Last change to anything in the campaign (set by app.services.touch); None on old rows = never since then.
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Where the party is now. Players see it (and what's there) only while the location is revealed.
    current_location_id: Mapped[int | None] = mapped_column(
        ForeignKey("locations.id", ondelete="SET NULL", use_alter=True), nullable=True
    )

    currencies: Mapped[list[Currency]] = relationship(back_populates="campaign", cascade="all, delete-orphan")


class PendingCampaign(Base):
    __tablename__ = "pending_campaigns"
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), primary_key=True)
    token: Mapped[str] = mapped_column(String(32))


class CampaignBackup(Base):
    __tablename__ = "campaign_backups"
    __table_args__ = (UniqueConstraint("campaign_id", "activity_at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"))
    activity_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    saved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    archive: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)


class Currency(Base):
    __tablename__ = "currencies"
    __table_args__ = (
        UniqueConstraint("campaign_id", "abbreviation"),
        CheckConstraint("value_in_copper >= 1", name="currency_value_positive"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(80))
    abbreviation: Mapped[str] = mapped_column(String(12))
    value_in_copper: Mapped[int] = mapped_column(Integer)
    standard: Mapped[bool] = mapped_column(Boolean, default=False)
    convertible: Mapped[bool] = mapped_column(Boolean, default=True)
    # Whether the campaign uses this coin: shown in purses and money forms. A coin it doesn't use but that is smaller
    # than every coin it does still holds small change, shown as decimals (12.5 gp). NULL (older rows) = used.
    active: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=True)
    campaign: Mapped[Campaign] = relationship(back_populates="currencies")


class Location(Base):
    __tablename__ = "locations"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(200))
    details: Mapped[str] = mapped_column(Text, default="")
    dm_notes: Mapped[str] = mapped_column(Text, default="")
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    revealed: Mapped[bool] = mapped_column(Boolean, default=False)
    # Location › Info. Free text written by the DM (population statistics are optional notes, not computed).
    nicknames: Mapped[list[str] | None] = mapped_column(JSON, nullable=True, default=list)
    population: Mapped[str | None] = mapped_column(String(80), nullable=True, default="")
    population_stats: Mapped[str | None] = mapped_column(Text, nullable=True, default="")


class Map(Base):
    __tablename__ = "maps"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(200))
    # A sub-map belongs to a Location; a campaign's top-level map has no location.
    location_id: Mapped[int | None] = mapped_column(ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    image_filename: Mapped[str | None] = mapped_column(String(200), nullable=True)
    image_width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    image_height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Every image of the map ("map-pack/1"): {key: {file, width, height, role}}. The key "base" is the default
    # image; NULL on maps made before map packs, whose only image is image_filename.
    images: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    pack_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    # Whether players can see the map. NULL (maps made before this setting) means visible.
    revealed: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    # The map that opens first in the campaign.
    is_default: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    pins: Mapped[list[Pin]] = relationship(back_populates="map", cascade="all, delete-orphan")


class Pin(Base):
    __tablename__ = "pins"
    __table_args__ = (CheckConstraint("x >= 0 AND x <= 1 AND y >= 0 AND y <= 1", name="pin_in_bounds"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    map_id: Mapped[int] = mapped_column(ForeignKey("maps.id", ondelete="CASCADE"))
    # Fractions of image width/height, so pins survive image resizing.
    x: Mapped[float] = mapped_column(Float)
    y: Mapped[float] = mapped_column(Float)
    label: Mapped[str] = mapped_column(String(200), default="")
    location_id: Mapped[int | None] = mapped_column(ForeignKey("locations.id", ondelete="CASCADE"), nullable=True)
    # Map-pack marker fields. type picks the pin icon (NULL = landmark); confidence is informational.
    type: Mapped[str | None] = mapped_column(String(20), nullable=True)
    confidence: Mapped[str | None] = mapped_column(String(10), nullable=True)
    marker_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    # Whether players can see the pin (if they can see the map). NULL means visible.
    revealed: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    map: Mapped[Map] = relationship(back_populates="pins")


class Creature(Base):
    __tablename__ = "creatures"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(10))
    # Portrait image, stored under UPLOAD_DIR like map images. None = no picture. A player's is uploaded by the DM;
    # an NPC's is copied from the content-pack creature it was made from.
    portrait_file: Mapped[str | None] = mapped_column(String(200), nullable=True)
    name: Mapped[str] = mapped_column(String(200))
    strength: Mapped[int] = mapped_column(Integer, default=10)
    dexterity: Mapped[int] = mapped_column(Integer, default=10)
    constitution: Mapped[int] = mapped_column(Integer, default=10)
    intelligence: Mapped[int] = mapped_column(Integer, default=10)
    wisdom: Mapped[int] = mapped_column(Integer, default=10)
    charisma: Mapped[int] = mapped_column(Integer, default=10)
    max_hp: Mapped[int] = mapped_column(Integer, default=1)
    current_hp: Mapped[int] = mapped_column(Integer, default=1)
    temp_hp: Mapped[int] = mapped_column(Integer, default=0)
    armor_class: Mapped[int] = mapped_column(Integer, default=10)
    speed: Mapped[int] = mapped_column(Integer, default=30)
    conditions: Mapped[list[str]] = mapped_column(JSON, default=list)
    concentrating_on: Mapped[str | None] = mapped_column(String(200), nullable=True)
    save_proficiencies: Mapped[list[str]] = mapped_column(JSON, default=list)
    skill_proficiencies: Mapped[list[str]] = mapped_column(JSON, default=list)
    skill_expertise: Mapped[list[str]] = mapped_column(JSON, default=list)
    spellcasting_ability: Mapped[str | None] = mapped_column(String(20), nullable=True)
    location_id: Mapped[int | None] = mapped_column(ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    race: Mapped[str] = mapped_column(String(80), default="")
    # Shared by players and NPCs (was NPC-only; same column, so no data moves).
    gender: Mapped[str | None] = mapped_column(String(40), nullable=True, default="")
    attacks: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)

    __mapper_args__ = {"polymorphic_on": "kind", "polymorphic_identity": "creature"}


class Player(Creature):
    # User-created downtime exhaustion, independent of the SRD condition.
    downtime_exhaustion: Mapped[int] = mapped_column(Integer, default=0)
    player_name: Mapped[str | None] = mapped_column(String(120), nullable=True, default="")
    class_key: Mapped[str | None] = mapped_column(String(80), nullable=True)
    subclass: Mapped[str | None] = mapped_column(String(120), nullable=True, default="")
    level: Mapped[int | None] = mapped_column(Integer, nullable=True, default=1)
    background: Mapped[str | None] = mapped_column(String(120), nullable=True, default="")
    proficiencies: Mapped[list[str] | None] = mapped_column(JSON, nullable=True, default=list)
    spell_slots_used: Mapped[list[int] | None] = mapped_column(JSON, nullable=True, default=lambda: [0] * 9)
    pact_slots_used: Mapped[int | None] = mapped_column(Integer, nullable=True, default=0)
    spells: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON, nullable=True, default=list)
    features: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON, nullable=True, default=list)
    backstory: Mapped[str | None] = mapped_column(Text, nullable=True, default="")
    # notes: the player's own notes (they read and edit them). dm_notes: the DM's notes on this character, never
    # sent to player views.
    notes: Mapped[str | None] = mapped_column(Text, nullable=True, default="")
    dm_notes: Mapped[str | None] = mapped_column(Text, nullable=True, default="")
    # Player ids this player shares their notes with (they read them in Notes › Shared notes).
    notes_shared_with: Mapped[list | None] = mapped_column(JSON, nullable=True, default=list)
    # The account character this campaign copy was made from (Home › Characters). The copy is the campaign's own;
    # its owner can save its state back to the account character.
    account_character_id: Mapped[int | None] = mapped_column(
        ForeignKey("account_characters.id", ondelete="SET NULL"), nullable=True
    )
    __mapper_args__ = {"polymorphic_identity": "player"}


class PlayerNoteEntry(Base):
    """Timestamped notes about a player character; private DM notes never appear in player views."""

    __tablename__ = "player_note_entries"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    player_id: Mapped[int] = mapped_column(ForeignKey("creatures.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(30))
    body: Mapped[str] = mapped_column(Text)
    dm_only: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class CharacterEditRequest(Base):
    """A player-proposed sheet change, kept separate from the live character until a DM approves."""

    __tablename__ = "character_edit_requests"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    player_id: Mapped[int] = mapped_column(ForeignKey("creatures.id", ondelete="CASCADE"), index=True)
    before: Mapped[dict[str, Any]] = mapped_column(JSON)
    changes: Mapped[dict[str, Any]] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(String(20), default="pending")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class NPC(Creature):
    disposition: Mapped[str | None] = mapped_column(String(10), nullable=True, default="neutral")
    statblock_key: Mapped[str | None] = mapped_column(String(120), nullable=True)
    challenge_rating: Mapped[str | None] = mapped_column(String(10), nullable=True, default="0")
    actions: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON, nullable=True, default=list)
    traits: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON, nullable=True, default=list)
    # Description block
    appearance: Mapped[str | None] = mapped_column(Text, nullable=True, default="")
    faction: Mapped[str | None] = mapped_column(String(200), nullable=True, default="")
    # Roleplay block (DM only)
    voice: Mapped[str | None] = mapped_column(Text, nullable=True, default="")
    mannerisms: Mapped[str | None] = mapped_column(Text, nullable=True, default="")
    goals: Mapped[str | None] = mapped_column(Text, nullable=True, default="")
    secrets: Mapped[str | None] = mapped_column(Text, nullable=True, default="")
    personality: Mapped[str | None] = mapped_column(Text, nullable=True, default="")
    # Generator fields
    role: Mapped[str | None] = mapped_column(String(80), nullable=True, default="")
    npc_class: Mapped[str | None] = mapped_column(String(80), nullable=True, default="")
    alignment: Mapped[str | None] = mapped_column(String(40), nullable=True, default="")
    tags: Mapped[list[str] | None] = mapped_column(JSON, nullable=True, default=list)
    # Players see an NPC (name, appearance, faction, their own notes) only once the DM marks it met.
    revealed: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    active: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)

    __mapper_args__ = {"polymorphic_identity": "npc"}


class Container(Base):
    __tablename__ = "containers"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(200))
    # bag, chest, stash, inventory, party_fund, loot, vault, shop, other; and "location_coins", the coins lying at a
    # location for players to claim (made by app.services.loot, never listed as a container)
    type: Mapped[str] = mapped_column(String(20), default="bag")
    owner_creature_id: Mapped[int | None] = mapped_column(ForeignKey("creatures.id", ondelete="CASCADE"), nullable=True)
    owner_location_id: Mapped[int | None] = mapped_column(
        ForeignKey("locations.id", ondelete="SET NULL"), nullable=True
    )
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("containers.id", ondelete="CASCADE"), nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    hidden_from_players: Mapped[bool] = mapped_column(Boolean, default=False)


class Item(Base):
    __tablename__ = "items"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(200))
    type: Mapped[str] = mapped_column(String(80), default="gear")
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    weight: Mapped[float] = mapped_column(Float, default=0)
    value_cp: Mapped[int] = mapped_column(Integer, default=0)
    rarity: Mapped[str] = mapped_column(String(40), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    magic_properties: Mapped[str] = mapped_column(Text, default="")
    requires_attunement: Mapped[bool] = mapped_column(Boolean, default=False)
    attuned_to_id: Mapped[int | None] = mapped_column(ForeignKey("creatures.id", ondelete="SET NULL"), nullable=True)
    container_id: Mapped[int | None] = mapped_column(ForeignKey("containers.id", ondelete="CASCADE"), nullable=True)
    # Item of interest lying at a location (not in any container).
    location_id: Mapped[int | None] = mapped_column(ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    source: Mapped[str] = mapped_column(String(20), default="custom")  # "srd" or "custom"
    # Shared with the party: other players can see it while a player holds it.
    shared: Mapped[bool] = mapped_column(Boolean, default=False)
    srd_key: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # Where a player character first obtained it (optional; the DM can change or clear it). Until then the item's
    # shown location is where it lies: see app.services.loot.place.
    found_location_id: Mapped[int | None] = mapped_column(
        ForeignKey("locations.id", ondelete="SET NULL"), nullable=True
    )
    # Loot lying at a location that players there may claim. Other items at a location are the DM's to hand out.
    claimable: Mapped[bool] = mapped_column(Boolean, default=False)


class LootClaim(Base):
    """Loot a character got at a location: claimed by the player, or put in their inventory by the DM. Keeps the item's
    numbers as they were, so the list stays right after the item is used up, sold or changed."""

    __tablename__ = "loot_claims"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    location_id: Mapped[int] = mapped_column(ForeignKey("locations.id", ondelete="CASCADE"), index=True)
    player_id: Mapped[int] = mapped_column(ForeignKey("creatures.id", ondelete="CASCADE"), index=True)
    item_id: Mapped[int | None] = mapped_column(ForeignKey("items.id", ondelete="SET NULL"), nullable=True)
    name: Mapped[str] = mapped_column(String(200))
    type: Mapped[str] = mapped_column(String(80), default="gear")
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    weight: Mapped[float] = mapped_column(Float, default=0)
    value_cp: Mapped[int] = mapped_column(Integer, default=0)
    # Claimed coins, {abbreviation: amount}; NULL for an item.
    coins: Mapped[dict[str, int] | None] = mapped_column(JSON, nullable=True)
    how: Mapped[str] = mapped_column(String(10))  # "claimed" or "given"
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class CoinBalance(Base):
    """Coins held by a creature (its wallet) or by a container (chest, loot, party fund)."""

    __tablename__ = "coin_balances"
    __table_args__ = (
        UniqueConstraint("currency_id", "creature_id", "container_id"),
        CheckConstraint("amount >= 0", name="coins_not_negative"),
        CheckConstraint("(creature_id IS NULL) <> (container_id IS NULL)", name="coins_one_holder"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    currency_id: Mapped[int] = mapped_column(ForeignKey("currencies.id", ondelete="CASCADE"))
    creature_id: Mapped[int | None] = mapped_column(ForeignKey("creatures.id", ondelete="CASCADE"), nullable=True)
    container_id: Mapped[int | None] = mapped_column(ForeignKey("containers.id", ondelete="CASCADE"), nullable=True)
    amount: Mapped[int] = mapped_column(Integer, default=0)


class Transaction(Base):
    __tablename__ = "transactions"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(10))  # "coin" or "item"
    currency_id: Mapped[int | None] = mapped_column(ForeignKey("currencies.id", ondelete="SET NULL"), nullable=True)
    currency_abbr: Mapped[str] = mapped_column(String(12), default="")
    item_id: Mapped[int | None] = mapped_column(ForeignKey("items.id", ondelete="SET NULL"), nullable=True)
    item_name: Mapped[str] = mapped_column(String(200), default="")
    amount: Mapped[int] = mapped_column(Integer)
    # Holder refs: "creature:<id>", "container:<id>", or "world" (money/items entering or leaving the game).
    from_ref: Mapped[str] = mapped_column(String(40), default="world")
    to_ref: Mapped[str] = mapped_column(String(40), default="world")
    from_label: Mapped[str] = mapped_column(String(200), default="")
    to_label: Mapped[str] = mapped_column(String(200), default="")
    reason: Mapped[str] = mapped_column(Text, default="")
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    group_id: Mapped[str | None] = mapped_column(String(40), nullable=True)


class Encounter(Base):
    __tablename__ = "encounters"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(200))
    location_id: Mapped[int | None] = mapped_column(ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    status: Mapped[str] = mapped_column(String(12), default="planned")  # planned, active, ended
    round: Mapped[int] = mapped_column(Integer, default=0)
    turn_index: Mapped[int] = mapped_column(Integer, default=0)
    loot_container_id: Mapped[int | None] = mapped_column(
        ForeignKey("containers.id", ondelete="SET NULL"), nullable=True
    )
    participants: Mapped[list[Participant]] = relationship(
        back_populates="encounter", cascade="all, delete-orphan", order_by="Participant.id"
    )
    location: Mapped[Location | None] = relationship(foreign_keys=[location_id])
    # Compendium creatures planned for the fight, not yet in the campaign: [{statblock_key, count, side}]. Playing the
    # encounter turns each into campaign NPCs ("Goblin Warrior 1", ...) in initiative, and empties this list.
    plan: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON, nullable=True, default=list)
    # Campaign creatures present but not fighting (spectating or waiting): not in initiative, no XP.
    noncombatant_ids: Mapped[list[int] | None] = mapped_column(JSON, nullable=True, default=list)
    # Last edit by the DM (name, location, roster); NULL on older encounters (created_at is used instead).
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=now, nullable=True)
    # History. NULL on encounters made before these were recorded.
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=now, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # How everyone stood when the encounter ended: [{creature_id, name, kind, current_hp, max_hp, conditions,
    # visible_to_players}]. The creatures change afterwards; this keeps the record.
    summary: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON, nullable=True)
    # Turn order arranged by hand (participant ids), and who the DM moved; NULL = initiative order.
    manual_order: Mapped[list[int] | None] = mapped_column(JSON, nullable=True)
    moved: Mapped[list[int] | None] = mapped_column(JSON, nullable=True)
    # How initiative was last set: "auto" or "manual"; NPCs (manual only): "auto", "each" or "group".
    initiative_mode: Mapped[str | None] = mapped_column(String(10), nullable=True)
    npc_mode: Mapped[str | None] = mapped_column(String(10), nullable=True)
    npc_group_roll: Mapped[int | None] = mapped_column(Integer, nullable=True)
    events: Mapped[list[EncounterEvent]] = relationship(
        back_populates="encounter", cascade="all, delete-orphan", order_by="EncounterEvent.id"
    )


class EncounterEvent(Base):
    """One line of an encounter's log: started, a new round, damage, healing, conditions, joined/left, ended."""

    __tablename__ = "encounter_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    encounter_id: Mapped[int] = mapped_column(ForeignKey("encounters.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    round: Mapped[int] = mapped_column(Integer, default=0)
    kind: Mapped[str] = mapped_column(String(20))
    creature_id: Mapped[int | None] = mapped_column(ForeignKey("creatures.id", ondelete="SET NULL"), nullable=True)
    creature_name: Mapped[str] = mapped_column(String(200), default="")
    amount: Mapped[int | None] = mapped_column(Integer, nullable=True)
    detail: Mapped[str] = mapped_column(String(200), default="")
    # Hit points after the event (DM only; players never get NPC hit points).
    hp_after: Mapped[str] = mapped_column(String(40), default="")
    encounter: Mapped[Encounter] = relationship(back_populates="events")


class Participant(Base):
    __tablename__ = "participants"
    __table_args__ = (UniqueConstraint("encounter_id", "creature_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    encounter_id: Mapped[int] = mapped_column(ForeignKey("encounters.id", ondelete="CASCADE"))
    creature_id: Mapped[int] = mapped_column(ForeignKey("creatures.id", ondelete="CASCADE"))
    initiative: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Breaks ties as the DM decides (SRD 5.1 › Combat › Initiative): higher goes first.
    tiebreak: Mapped[int] = mapped_column(Integer, default=0)
    visible_to_players: Mapped[bool] = mapped_column(Boolean, default=True)
    # "friendly" or "enemy"; NULL = by kind (player characters and friendly NPCs are friendly).
    side: Mapped[str | None] = mapped_column(String(10), nullable=True)
    # The d20 the player or DM rolled at the table, when initiative was entered as a roll (the app never rolls).
    roll: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # This turn's resources (app.services.economy): each action in halves (2 unused, 1 half spent on a Multiattack
    # attack, 0 spent), and whether the Bonus Action and Reaction are used. NULL = all unused. They reset when the
    # creature's turn starts.
    actions_left: Mapped[list[int] | None] = mapped_column(JSON, nullable=True)
    bonus_used: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    reaction_used: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    # Haste (SRD 5.2.1 › Spells › Haste): an extra action each turn, for this many of the creature's turns (counting
    # the current one); haste_turns NULL = until removed.
    hasted: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    haste_turns: Mapped[int | None] = mapped_column(Integer, nullable=True)
    encounter: Mapped[Encounter] = relationship(back_populates="participants")
    creature: Mapped[Creature] = relationship()


class Scene(Base):
    """A tabletop scene: one map with a square grid, tokens, fog of war, and the players who may view it."""

    __tablename__ = "scenes"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(200))
    map_id: Mapped[int | None] = mapped_column(ForeignKey("maps.id", ondelete="SET NULL"), nullable=True)
    image_key: Mapped[str] = mapped_column(String(40), default="base")
    # Grid: the width of one square in image pixels, and where the first square starts.
    grid_px: Mapped[float] = mapped_column(Float, default=70)
    grid_x: Mapped[float] = mapped_column(Float, default=0)
    grid_y: Mapped[float] = mapped_column(Float, default=0)
    show_grid: Mapped[bool] = mapped_column(Boolean, default=True)
    # The encounter whose turn order runs along the bottom; NULL = the campaign's running encounter.
    encounter_id: Mapped[int | None] = mapped_column(ForeignKey("encounters.id", ondelete="SET NULL"), nullable=True)
    # Fog of war: when on, players see only the revealed squares ([[column, row], ...]).
    fog_on: Mapped[bool] = mapped_column(Boolean, default=True)
    revealed: Mapped[list[list[int]]] = mapped_column(JSON, default=list)
    # Player character ids who can open this scene.
    player_ids: Mapped[list[int]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    tokens: Mapped[list[Token]] = relationship(
        back_populates="scene", cascade="all, delete-orphan", order_by="Token.id"
    )


class Token(Base):
    """A creature (or a plain marker) on a scene. Position is the top-left square of its space, in squares."""

    __tablename__ = "tokens"
    id: Mapped[int] = mapped_column(primary_key=True)
    scene_id: Mapped[int] = mapped_column(ForeignKey("scenes.id", ondelete="CASCADE"))
    creature_id: Mapped[int | None] = mapped_column(ForeignKey("creatures.id", ondelete="CASCADE"), nullable=True)
    name: Mapped[str] = mapped_column(String(200), default="")
    x: Mapped[float] = mapped_column(Float, default=0)
    y: Mapped[float] = mapped_column(Float, default=0)
    # Width in squares; NULL = from the creature's size.
    size: Mapped[float | None] = mapped_column(Float, nullable=True)
    hidden: Mapped[bool] = mapped_column(Boolean, default=False)
    # The DM's call on death: NULL = by the rules (grid.is_dead), True/False to override.
    dead: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    scene: Mapped[Scene] = relationship(back_populates="tokens")
    creature: Mapped[Creature | None] = relationship()


class PlayerNpcNote(Base):
    __tablename__ = "player_npc_notes"
    __table_args__ = (UniqueConstraint("player_id", "npc_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    player_id: Mapped[int] = mapped_column(ForeignKey("creatures.id", ondelete="CASCADE"))
    npc_id: Mapped[int] = mapped_column(ForeignKey("creatures.id", ondelete="CASCADE"))
    text: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class LootLogEntry(Base):
    """Free-text party loot log (what was found where), alongside the Transaction ledger."""

    __tablename__ = "loot_log"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"))
    text: Mapped[str] = mapped_column(Text)
    timestamp: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


# --- Accounts and sign-in (magic links; no passwords) -------------------------------------------------------


class User(Base):
    """A person who signs in. The account counts as created once they have chosen a user name."""

    __tablename__ = "users"
    __table_args__ = (
        Index("ix_users_username_key", "username_key", unique=True),
        Index("ix_users_google_sub", "google_sub", unique=True),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(320), unique=True)  # stored lower-cased
    username: Mapped[str | None] = mapped_column(String(24), nullable=True)  # as typed
    username_key: Mapped[str | None] = mapped_column(String(24), nullable=True)  # lower-cased, unique
    display_name: Mapped[str] = mapped_column(String(120), default="")  # preferred name, shown in the profile menu
    # Profile picture, stored under UPLOAD_DIR/users. None = initials instead.
    avatar_file: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # "Delete my account" sets this (10 days ahead); signing in before then clears it, after it the account is deleted.
    delete_after: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # "Sign in with Google": the Google account's permanent ID ("sub"), set the first time it is used. Later Google
    # sign-ins find the account by this even if either email changes. None = never signed in with Google.
    google_sub: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # On this server (app/services/roles.py). Admins choose who may create campaigns; only the server tool makes Admins.
    is_admin: Mapped[bool] = mapped_column(Boolean, default=False)
    # The column kept its first name: DM is a role in a campaign (Membership), not on the account (owner, 2026-12-25).
    can_create: Mapped[bool] = mapped_column("is_dm", Boolean, default=False)


class LoginToken(Base):
    """A one-time sign-in link. Only a SHA-256 hash of the token is stored."""

    __tablename__ = "login_tokens"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # "Remember me" on the sign-in page: the kind of session this link starts (see AuthSession.remember).
    remember: Mapped[bool] = mapped_column(Boolean, default=True)
    # Set for an email-change link: opening it (sent to this address) moves the account to it.
    new_email: Mapped[str | None] = mapped_column(String(320), nullable=True)


class CampaignRecoveryKey(Base):
    """A DM recovery key for one campaign: whoever enters it becomes a DM of the campaign. Only a SHA-256 hash is
    stored, in its own table so it can never ride along with campaign data. Used once, then gone."""

    __tablename__ = "campaign_recovery_keys"
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), primary_key=True)
    key_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class AuthSession(Base):
    """A signed-in browser. The cookie holds the token; only its hash is stored."""

    __tablename__ = "auth_sessions"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    # True: stays signed in for SESSION_DAYS. False: until the browser closes, and SHORT_SESSION_HOURS at most.
    remember: Mapped[bool] = mapped_column(Boolean, default=True)


class Membership(Base):
    """Who may open a campaign: its DM, a Co-DM, or a player tied to one player character (app/services/roles.py)."""

    __tablename__ = "memberships"
    __table_args__ = (
        UniqueConstraint("campaign_id", "user_id"),
        CheckConstraint("role in ('dm', 'player')", name="membership_role"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    role: Mapped[str] = mapped_column(String(10))
    # With role "dm": a Co-DM, not the campaign's one DM.
    co_dm: Mapped[bool] = mapped_column(Boolean, default=False)
    player_id: Mapped[int | None] = mapped_column(ForeignKey("creatures.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Friendship(Base):
    """A friend request from one account to another; accepted, it makes the two friends. One row per pair (whoever
    asked first). Declining or removing a friend deletes the row."""

    __tablename__ = "friendships"
    __table_args__ = (
        UniqueConstraint("requester_id", "addressee_id", name="uq_friendship_pair"),
        CheckConstraint("status in ('pending', 'accepted')", name="friendship_status"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    requester_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    addressee_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(10), default="pending")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class CampaignInvite(Base):
    """An invitation to join a campaign, which the invited person accepts.

    Two kinds: a link (anyone who opens it can accept it once; the DM copies it or has it emailed; only a SHA-256
    hash of its token is stored) and a friend invite (to one account, accepted from their Friends page). The access
    is a DM, the player of one character, or a player who picks a character nobody plays yet (player_id None)."""

    __tablename__ = "campaign_invites"
    reusable: Mapped[bool] = mapped_column(Boolean, default=False)
    assign_later: Mapped[bool] = mapped_column(Boolean, default=False)
    __table_args__ = (CheckConstraint("role in ('dm', 'player')", name="invite_role"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    invited_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    role: Mapped[str] = mapped_column(String(10))
    player_id: Mapped[int | None] = mapped_column(ForeignKey("creatures.id", ondelete="CASCADE"), nullable=True)
    # A link invite: hash of its token, and the address it was emailed to (if any).
    token_hash: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    # A friend invite: the account it is for.
    invitee_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AccessGrant(Base):
    """An email the app put on the Cloudflare Access allow list (app/services/cf_access.py) when someone used an
    invite's join page. The app only ever removes emails listed here, so addresses the owner added by hand stay."""

    __tablename__ = "access_grants"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(320), unique=True)  # lower-cased
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class HomebrewEntry(Base):
    """A creature, spell, weapon or item the user made in the Library (blank or copied from an entry as a template).
    It belongs to the account; app/content/homebrew.py merges it into the Library labelled "User-created". `data`
    holds the content-pack shape (app/content/packs.py: PackCreature, PackSpell, PackWeapon or PackItem)."""

    __tablename__ = "homebrew_entries"
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20))  # creatures | spells | weapons | items
    name: Mapped[str] = mapped_column(String(200))
    data: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    based_on: Mapped[str | None] = mapped_column(String(200), nullable=True)  # Library key of the template, if any
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class Book(Base):
    """A book the user owns, put in the app as text for their own reading (Library › My books). Private to the
    account: unlike a content pack, no campaign, DM, player or friend ever sees it (app/api/books.py)."""

    __tablename__ = "books"
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    key: Mapped[str | None] = mapped_column(String(80), nullable=True)  # a book pack's id: a new version replaces it
    pack_key: Mapped[str | None] = mapped_column(String(120), nullable=True)  # its Library entries (a private pack)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class BookChapter(Base):
    __tablename__ = "book_chapters"
    id: Mapped[int] = mapped_column(primary_key=True)
    book_id: Mapped[int] = mapped_column(ForeignKey("books.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text, default="")  # Markdown


class PackInstall(Base):
    """A content pack installed on an account (Home › Upload content pack, or Import & export). Packs are kept once
    on the server (app/content/packs.py) under their key ("pack-<name>"); this row says whose they are."""

    __tablename__ = "pack_installs"
    __table_args__ = (UniqueConstraint("user_id", "pack_key", name="uq_pack_install"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    pack_key: Mapped[str] = mapped_column(String(120), index=True)
    disabled: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class AccountCharacter(Base):
    """A character that belongs to an account, outside any campaign (Home › Characters). `data` holds the
    character's sheet in the PlayerIn shape (app/schemas.py) without campaign-only fields. Bringing it into a campaign
    makes a copy there (Player.account_character_id); "Save back" copies a campaign copy's sheet into `data`
    (owner, 2026-12-16). `packs`: content packs the character is built with; a campaign is compatible when it runs on
    all of them."""

    __tablename__ = "account_characters"
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    data: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    packs: Mapped[list[str]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class CampaignPack(Base):
    """A content pack a campaign runs on, picked when the campaign is created (changeable in Campaign settings).
    Everyone in the campaign sees that pack's Library entries, even without installing it (owner, 2026-12-16)."""

    __tablename__ = "campaign_packs"
    __table_args__ = (UniqueConstraint("campaign_id", "pack_key", name="uq_campaign_pack"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    pack_key: Mapped[str] = mapped_column(String(120), index=True)


class CompendiumBookmark(Base):
    """A compendium entry (spell, weapon, creature, potion or condition) a user bookmarked. Bookmarks belong to the
    account, not a campaign, and show in the Bookmarks tab of Notes. The name is copied so the list still reads if a
    content pack is removed."""

    __tablename__ = "compendium_bookmarks"
    __table_args__ = (UniqueConstraint("user_id", "kind", "key", name="uq_bookmark_user_kind_key"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20))
    key: Mapped[str] = mapped_column(String(200))
    name: Mapped[str] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class LoreDocument(Base):
    """A lore document the DM writes (a letter, a legend, a wanted poster): title, a short description and the body,
    shown in a chosen handwriting font on a chosen background. The DM shares it with some or all players."""

    __tablename__ = "lore_documents"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    body: Mapped[str] = mapped_column(Text, default="")
    font: Mapped[str] = mapped_column(String(30), default="garamond")
    background: Mapped[str] = mapped_column(String(30), default="parchment")
    shared_with: Mapped[list] = mapped_column(JSON, default=list)  # player ids
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class Notification(Base):
    """Something that happened to you: invited to a campaign, something shared with you, an item or coins added to
    your inventory, levelled up by the DM. Shown under the bell."""

    __tablename__ = "notifications"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    campaign_id: Mapped[int | None] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), nullable=True)
    kind: Mapped[str] = mapped_column(String(30))
    text: Mapped[str] = mapped_column(String(500))
    link: Mapped[str] = mapped_column(String(300), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


# --- Add-ons (optional tools a DM switches on per campaign) ---------------------------------------------------


class CampaignAddon(Base):
    """An add-on switched on (or off) in a campaign, with its settings. The add-ons themselves are code
    (app.services.addons.CATALOG); their content (images, menus) is the user's own upload, stored per campaign."""

    __tablename__ = "campaign_addons"
    __table_args__ = (UniqueConstraint("campaign_id", "key", name="uq_campaign_addon"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    key: Mapped[str] = mapped_column(String(40))
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    # Whether players see the add-on in their menu (while it is enabled).
    visible_to_players: Mapped[bool] = mapped_column(Boolean, default=True)
    settings: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Commission(Base):
    """A custom item ordered from a commission menu (the Item commissions add-on). A player's request waits for the
    DM; the DM's own commissions start approved. Once approved it is named and becomes an Item in an inventory."""

    __tablename__ = "commissions"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    # The character who asked (NULL: the DM made it) and the character it is for (NULL: the party).
    requested_by_id: Mapped[int | None] = mapped_column(ForeignKey("creatures.id", ondelete="SET NULL"), nullable=True)
    for_player_id: Mapped[int | None] = mapped_column(ForeignKey("creatures.id", ondelete="SET NULL"), nullable=True)
    # [{step, step_title, option_id, name, group, cost, days, rarity, effect, ...}] copied from the menu, so the
    # order still reads if the menu changes later.
    selections: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    note: Mapped[str] = mapped_column(Text, default="")
    total_cp: Mapped[int] = mapped_column(Integer, default=0)
    total_days: Mapped[int] = mapped_column(Integer, default=0)
    rarity: Mapped[str] = mapped_column(String(40), default="")
    requires_attunement: Mapped[bool] = mapped_column(Boolean, default=False)
    # pending, approved, rejected, cancelled, completed
    status: Mapped[str] = mapped_column(String(12), default="pending")
    dm_note: Mapped[str] = mapped_column(Text, default="")
    charged: Mapped[bool] = mapped_column(Boolean, default=False)
    item_id: Mapped[int | None] = mapped_column(ForeignKey("items.id", ondelete="SET NULL"), nullable=True)
    item_name: Mapped[str] = mapped_column(String(200), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class LootDrop(Base):
    """A saved Loot Drop (the Loot Drops add-on): a table of Compendium items and coins, made by the generator and
    edited by the DM. Linked to an encounter once it is used there (its contents then go in the encounter's loot)."""

    __tablename__ = "loot_drops"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    # {races: [...], classes: [...], factions: [...], value_gp: int}: what it was generated from.
    attributes: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    # [{key, name, group, quantity, unit_value_cp, rarity, user_created, table, description}]; key NULL = DM's own.
    lines: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    coins: Mapped[dict[str, int]] = mapped_column(JSON, default=dict)
    tables: Mapped[list[str]] = mapped_column(JSON, default=list)
    notes: Mapped[str] = mapped_column(Text, default="")
    encounter_id: Mapped[int | None] = mapped_column(ForeignKey("encounters.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Shop(Base):
    """A shop (the Shop add-on). Its stock is the Items in its own Container (type "shop", hidden from players), each
    item's value_cp being the asking price per unit; its coins on hand are that container's CoinBalances. Employees
    are campaign NPCs; the location is optional. The buy list says what the shop buys from players and for how much:
    [{id, name, srd_key, price_cp, note}], each entry a Library item (srd_key) or a User-created name."""

    __tablename__ = "shops"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    dm_notes: Mapped[str] = mapped_column(Text, default="")
    location_id: Mapped[int | None] = mapped_column(ForeignKey("locations.id", ondelete="SET NULL"), nullable=True)
    employee_ids: Mapped[list[int]] = mapped_column(JSON, default=list)
    container_id: Mapped[int | None] = mapped_column(ForeignKey("containers.id", ondelete="SET NULL"), nullable=True)
    buy_list: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    # Players see the shop at all, and (separately) how many coins it has on hand.
    visible_to_players: Mapped[bool] = mapped_column(Boolean, default=False)
    show_coins: Mapped[bool] = mapped_column(Boolean, default=False)
    # The generator's last settings for this shop: {shop_type, wealth, location_type, max_rarity}.
    generator: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class ShopTrade(Base):
    """A trade with a shop, made on the barter screen: lines the character buys from the shop and lines they sell to
    it, settled as one net amount. A player's order waits for the DM (pending), even one they can't afford (then
    flagged, so the DM can make an exception); trades the DM makes go through at once (completed). Names and prices
    are copied into `lines` so the record still reads after the items move or change.

    lines: [{side: "buy"|"sell", item_id, name, quantity, unit_price_cp (None: a sale the DM must price)}]"""

    __tablename__ = "shop_trades"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    shop_id: Mapped[int] = mapped_column(ForeignKey("shops.id", ondelete="CASCADE"), index=True)
    # The character trading (NULL: the party fund, DM-made trades only).
    player_id: Mapped[int | None] = mapped_column(ForeignKey("creatures.id", ondelete="SET NULL"), nullable=True)
    requested_by_player: Mapped[bool] = mapped_column(Boolean, default=False)
    lines: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    # Net copper the character pays (negative: the shop pays them), once every line has a price.
    net_cp: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # How much the character was short when they placed the order (0: they could afford it).
    short_cp: Mapped[int] = mapped_column(Integer, default=0)
    # The character agreed to take whatever the shop has on hand when it can't pay the full amount.
    cap_to_shop: Mapped[bool] = mapped_column(Boolean, default=False)
    # Copper that actually changed hands (may be less than |net_cp| with cap_to_shop).
    settled_cp: Mapped[int] = mapped_column(Integer, default=0)
    paid: Mapped[bool] = mapped_column(Boolean, default=False)
    # pending, completed, rejected, cancelled
    status: Mapped[str] = mapped_column(String(12), default="pending")
    note: Mapped[str] = mapped_column(Text, default="")
    dm_note: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


# --- Faction reputation add-on ---------------------------------------------------------------------------------


class Faction(Base):
    """A faction (the Faction reputation add-on): the DM's own writing. `ranks` is the ladder members climb:
    [{id, title, renown, requirements, perks}] in order, `renown` being the renown a character needs for that rank.
    `enemy_ids` are other factions of this campaign it is hostile to. Players see a faction only once the DM shows it,
    and never `dm_notes`."""

    __tablename__ = "factions"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    summary: Mapped[str] = mapped_column(Text, default="")
    alignment: Mapped[str] = mapped_column(String(80), default="")
    values: Mapped[str] = mapped_column(Text, default="")
    methods: Mapped[str] = mapped_column(Text, default="")
    recruiter_npc_id: Mapped[int | None] = mapped_column(ForeignKey("creatures.id", ondelete="SET NULL"), nullable=True)
    recruiter_note: Mapped[str] = mapped_column(String(300), default="")
    enemy_ids: Mapped[list[int]] = mapped_column(JSON, default=list)
    ranks: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    dm_notes: Mapped[str] = mapped_column(Text, default="")
    visible_to_players: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class FactionStanding(Base):
    """A character's standing with a faction: renown, whether they are a member or an enemy, and their rank
    (an index into the faction's ladder; NULL = no rank)."""

    __tablename__ = "faction_standings"
    __table_args__ = (UniqueConstraint("faction_id", "player_id", name="uq_faction_standing"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    faction_id: Mapped[int] = mapped_column(ForeignKey("factions.id", ondelete="CASCADE"), index=True)
    player_id: Mapped[int] = mapped_column(ForeignKey("creatures.id", ondelete="CASCADE"), index=True)
    renown: Mapped[int] = mapped_column(Integer, default=0)
    # none, member, enemy
    status: Mapped[str] = mapped_column(String(10), default="none")
    rank: Mapped[int | None] = mapped_column(Integer, nullable=True)


class FactionLogEntry(Base):
    """One change to a character's standing, with the DM's reason. Players read their own entries."""

    __tablename__ = "faction_log"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    faction_id: Mapped[int] = mapped_column(ForeignKey("factions.id", ondelete="CASCADE"), index=True)
    player_id: Mapped[int] = mapped_column(ForeignKey("creatures.id", ondelete="CASCADE"), index=True)
    # renown, rank, status
    kind: Mapped[str] = mapped_column(String(10))
    change: Mapped[int] = mapped_column(Integer, default=0)
    text: Mapped[str] = mapped_column(String(300), default="")
    reason: Mapped[str] = mapped_column(String(500), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


# --- Relationship map add-on -----------------------------------------------------------------------------------


class Relationship(Base):
    """A link on the relationship map (the Relationship map add-on) between two of: an NPC ("npc:ID"), a player
    character ("pc:ID") or a faction ("faction:ID"). `note` is for players; `dm_note` never leaves the DM's view.
    A secret link is DM-only; otherwise players see it once they can see both ends (met NPCs, shown factions)."""

    __tablename__ = "relationships"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    a_ref: Mapped[str] = mapped_column(String(30))
    b_ref: Mapped[str] = mapped_column(String(30))
    kind: Mapped[str] = mapped_column(String(20), default="ally")
    label: Mapped[str] = mapped_column(String(120), default="")
    # True: one-way (a → b), e.g. "works for", "owes a debt to".
    directed: Mapped[bool] = mapped_column(Boolean, default=False)
    note: Mapped[str] = mapped_column(Text, default="")
    dm_note: Mapped[str] = mapped_column(Text, default="")
    secret: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


# --- Bastion add-on ----------------------------------------------------------------------------------------------


class Bastion(Base):
    """A bastion (the Bastion add-on): a stronghold a character or the party owns. All of it is the DM's (or
    players') own writing: the SRD 5.2.1 has no Bastion rules. Players see it only once the DM shows it, and never
    `dm_notes`."""

    __tablename__ = "bastions"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    # The first owner (NULL: the party). Kept for older data; `owner_ids` is the full list of owners.
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("creatures.id", ondelete="SET NULL"), nullable=True)
    # Player character ids that own the bastion (one or more; empty: the party). The highest level among them sets
    # the special facility slots.
    owner_ids: Mapped[list | None] = mapped_column(JSON, nullable=True, default=list)
    # Bastion turns taken, and the Calendar add-on's date of the last one ({"year", "month", "day"}) when it is on.
    turn: Mapped[int] = mapped_column(Integer, default=0)
    last_turn_date: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    schedule_start_date: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    defenders: Mapped[int] = mapped_column(Integer, default=0)
    location: Mapped[str] = mapped_column(String(200), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    dm_notes: Mapped[str] = mapped_column(Text, default="")
    visible_to_players: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class BastionFacility(Base):
    """A facility in a bastion: "special" or "basic", with its size, what it does, its current order and state."""

    __tablename__ = "bastion_facilities"
    id: Mapped[int] = mapped_column(primary_key=True)
    bastion_id: Mapped[int] = mapped_column(ForeignKey("bastions.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(10), default="basic")
    name: Mapped[str] = mapped_column(String(200))
    size: Mapped[str] = mapped_column(String(80), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    current_order: Mapped[str] = mapped_column(String(300), default="")
    # ready, building, damaged, closed
    state: Mapped[str] = mapped_column(String(10), default="ready")
    position: Mapped[int] = mapped_column(Integer, default=0)
    # The bastion rules this facility follows: its size key, and for a special facility the rules' facility name
    # ("" for one the DM wrote).
    size_key: Mapped[str] = mapped_column(String(40), default="")
    catalog: Mapped[str] = mapped_column(String(120), default="")
    # The order it is carrying out (an order key from the rules), the chosen option, and the days left on it.
    order_key: Mapped[str] = mapped_column(String(40), default="")
    order_option: Mapped[str] = mapped_column(String(120), default="")
    order_days_left: Mapped[int] = mapped_column(Integer, default=0)
    # Days of building or enlarging left (state "building"); `enlarging_to` is the size it grows to.
    build_days_left: Mapped[int] = mapped_column(Integer, default=0)
    enlarging_to: Mapped[str] = mapped_column(String(40), default="")
    # One of the free basic facilities a new bastion starts with.
    free: Mapped[bool] = mapped_column(Boolean, default=False)


class BastionHireling(Base):
    """Someone working at a bastion: name, specialty, wage per day (in copper), and the facility they staff."""

    __tablename__ = "bastion_hirelings"
    id: Mapped[int] = mapped_column(primary_key=True)
    bastion_id: Mapped[int] = mapped_column(ForeignKey("bastions.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    specialty: Mapped[str] = mapped_column(String(200), default="")
    wage_cp: Mapped[int] = mapped_column(Integer, default=0)
    facility_id: Mapped[int | None] = mapped_column(
        ForeignKey("bastion_facilities.id", ondelete="SET NULL"), nullable=True
    )
    notes: Mapped[str] = mapped_column(Text, default="")


class BastionEvent(Base):
    """Something that happened at a bastion. `when` is the in-game date as written (the Calendar add-on's date when
    it is on). A secret event is DM-only."""

    __tablename__ = "bastion_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    bastion_id: Mapped[int] = mapped_column(ForeignKey("bastions.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    text: Mapped[str] = mapped_column(Text, default="")
    when: Mapped[str] = mapped_column(String(120), default="")
    secret: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Quest(Base):
    __tablename__ = "quests"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(20), default="active")
    objectives: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    hidden: Mapped[bool] = mapped_column(Boolean, default=False)


class GameSession(Base):
    __tablename__ = "game_sessions"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    scheduled: Mapped[str] = mapped_column(String(80), default="")
    status: Mapped[str] = mapped_column(String(20), default="planned")
    preparation: Mapped[str] = mapped_column(Text, default="")
    summary: Mapped[str] = mapped_column(Text, default="")
    attendance: Mapped[dict[str, str]] = mapped_column(JSON, default=dict)


class DowntimePeriod(Base):
    __tablename__ = "downtime_periods"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    days: Mapped[int] = mapped_column(Integer)
    completed: Mapped[int] = mapped_column(Integer, default=0)
    ended: Mapped[bool] = mapped_column(Boolean, default=False)


class DowntimePlan(Base):
    __tablename__ = "downtime_plans"
    __table_args__ = (UniqueConstraint("period_id", "player_id", "day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    period_id: Mapped[int] = mapped_column(ForeignKey("downtime_periods.id", ondelete="CASCADE"), index=True)
    player_id: Mapped[int] = mapped_column(ForeignKey("creatures.id", ondelete="CASCADE"))
    day: Mapped[int] = mapped_column(Integer)
    action: Mapped[str] = mapped_column(String(40))
    bonus: Mapped[str] = mapped_column(String(40), default="")
    overtime: Mapped[str] = mapped_column(String(40), default="")
    note: Mapped[str] = mapped_column(Text, default="")
    exhaustion_after: Mapped[int | None] = mapped_column(Integer, nullable=True)


# --- Sending stones add-on -------------------------------------------------------------------------------------


class SendingStone(Base):
    """An inventory item the DM made a sending stone (the Sending stones add-on). Stones come in linked pairs:
    `partner_id` is the other stone (NULL: not linked yet). A stone sends once a day: `used_on` is the add-on's day
    key of its last use (sending or receiving), and `reply_on` the day key on which it may still send one free reply.
    `label` and `note` are the holder's own name and description for it."""

    __tablename__ = "sending_stones"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("items.id", ondelete="CASCADE"), unique=True)
    partner_id: Mapped[int | None] = mapped_column(ForeignKey("sending_stones.id", ondelete="SET NULL"), nullable=True)
    label: Mapped[str] = mapped_column(String(120), default="")
    note: Mapped[str] = mapped_column(Text, default="")
    used_on: Mapped[str] = mapped_column(String(80), default="")
    reply_on: Mapped[str] = mapped_column(String(80), default="")


class SendingMessage(Base):
    """A message sent through a pair of sending stones. The `*_player_id` columns are the player characters who held
    the stones then (NULL: the DM); players see only messages they sent or received. `when` is the Calendar
    add-on's date as written (or "")."""

    __tablename__ = "sending_messages"
    id: Mapped[int] = mapped_column(primary_key=True)
    campaign_id: Mapped[int] = mapped_column(ForeignKey("campaigns.id", ondelete="CASCADE"), index=True)
    from_stone_id: Mapped[int | None] = mapped_column(
        ForeignKey("sending_stones.id", ondelete="SET NULL"), nullable=True
    )
    to_stone_id: Mapped[int | None] = mapped_column(ForeignKey("sending_stones.id", ondelete="SET NULL"), nullable=True)
    from_player_id: Mapped[int | None] = mapped_column(ForeignKey("creatures.id", ondelete="SET NULL"), nullable=True)
    to_player_id: Mapped[int | None] = mapped_column(ForeignKey("creatures.id", ondelete="SET NULL"), nullable=True)
    from_name: Mapped[str] = mapped_column(String(200), default="")
    to_name: Mapped[str] = mapped_column(String(200), default="")
    text: Mapped[str] = mapped_column(Text)
    reply: Mapped[bool] = mapped_column(Boolean, default=False)
    when: Mapped[str] = mapped_column(String(120), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
