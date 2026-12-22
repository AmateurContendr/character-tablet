"""Where items come from, and a location's Loot section: what lies there to claim, and what players got."""

from __future__ import annotations

from typing import Any

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.models import Campaign, Container, Creature, Encounter, Item, Location, LootClaim, Player
from app.services import money


def player_holding(db: Session, container_id: int | None) -> Player | None:
    """The player character carrying a container (walking up nested bags), if one does."""
    seen: set[int] = set()
    while container_id and container_id not in seen:
        seen.add(container_id)
        c = db.get(Container, container_id)
        if c is None:
            return None
        if c.owner_creature_id:
            owner = db.get(Creature, c.owner_creature_id)
            return owner if isinstance(owner, Player) else None
        container_id = c.parent_id
    return None


def _hidden(db: Session, container_id: int | None) -> bool:
    """Whether a container is out of its owner's sight (hidden itself, or inside a hidden one)."""
    seen: set[int] = set()
    while container_id and container_id not in seen:
        seen.add(container_id)
        c = db.get(Container, container_id)
        if c is None:
            return False
        if c.hidden_from_players:
            return True
        container_id = c.parent_id
    return False


def current_location_id(db: Session, campaign_id: int) -> int | None:
    campaign = db.get(Campaign, campaign_id)
    return campaign.current_location_id if campaign else None


def obtained(db: Session, item: Item, how: str | None = None) -> None:
    """An item has just come into a player character's hands from outside the party. Where that happened (the party's
    current location, if set) becomes its first location unless it already has one. With `how` ("claimed" or
    "given") it is also listed as loot claimed there; purchases and commissions aren't loot."""
    player = player_holding(db, item.container_id)
    here = current_location_id(db, item.campaign_id)
    if player is None or here is None:
        return
    if item.found_location_id is None:
        item.found_location_id = here
    if how and not _hidden(db, item.container_id):
        # The same item handed out twice here (given back in between) is listed once.
        db.execute(delete(LootClaim).where(LootClaim.item_id == item.id, LootClaim.location_id == here))
        db.add(
            LootClaim(
                campaign_id=item.campaign_id,
                location_id=here,
                player_id=player.id,
                item_id=item.id,
                name=item.name,
                type=item.type,
                quantity=item.quantity,
                weight=item.weight,
                value_cp=item.value_cp,
                how=how,
            )
        )
    db.flush()


def returned(db: Session, item: Item) -> None:
    """A whole item went from a character back to the DM (the Vault or a location): it is no longer claimed."""
    db.execute(delete(LootClaim).where(LootClaim.item_id == item.id))


def place(db: Session, item: Item, for_player: bool = False) -> str | None:
    """The item's location in words: where it was first obtained or, if no player has had it yet, where it is now (a
    location, or the Vault). Players only get the names of revealed locations."""

    def name(location_id: int | None) -> str | None:
        loc = db.get(Location, location_id) if location_id else None
        return loc.name if loc and (loc.revealed or not for_player) else None

    if item.found_location_id:
        return name(item.found_location_id)
    if item.container_id is None:
        return name(item.location_id)
    c, seen = db.get(Container, item.container_id), set()
    while c is not None and c.id not in seen:
        seen.add(c.id)
        if c.type == "vault":
            return None if for_player else "Vault"
        if c.owner_location_id:
            return name(c.owner_location_id)
        c = db.get(Container, c.parent_id) if c.parent_id else None
    return None


def claims(db: Session, location_id: int, player_id: int | None = None) -> list[dict[str, Any]]:
    """Loot claimed at a location, newest first: everyone's for the DM, or one player's own."""
    q = select(LootClaim).where(LootClaim.location_id == location_id)
    if player_id is not None:
        q = q.where(LootClaim.player_id == player_id)
    out = []
    for c in db.scalars(q.order_by(LootClaim.created_at.desc(), LootClaim.id.desc())):
        player = db.get(Player, c.player_id)
        out.append(
            {
                **{k: getattr(c, k) for k in ("id", "name", "type", "quantity", "weight", "value_cp", "how")},
                "player_id": c.player_id,
                "player_name": player.name if player else "",
                "created_at": c.created_at,
            }
        )
    return out


def available(db: Session, location_id: int) -> list[Item]:
    """Loot lying at a location that players may claim."""
    q = select(Item).where(Item.location_id == location_id, Item.container_id.is_(None), Item.claimable.is_(True))
    return list(db.scalars(q.order_by(Item.name, Item.id)))


def drop_item(
    db: Session, item: Item, location_id: int, quantity: int | None = None, reason: str = ""
) -> Item:
    """Leave (part of) an item at a location for players to claim."""
    moved = money.move_item(db, item.campaign_id, item, None, location_id, quantity, reason)
    moved.claimable = True
    db.flush()
    return moved


def drop_encounter(db: Session, e: Encounter) -> int:
    """Drop every item of an encounter's loot (bags' contents too) at the party's current location. Returns how many
    stacks were dropped. Coins stay in the encounter's loot: a location has no purse."""
    here = current_location_id(db, e.campaign_id)
    if here is None:
        raise money.MoneyError("Set the party's current location first")
    todo = [e.loot_container_id] if e.loot_container_id else []
    n = 0
    while todo:
        box = todo.pop()
        for item in list(db.scalars(select(Item).where(Item.container_id == box))):
            drop_item(db, item, here, reason=f"Loot from {e.name}")
            n += 1
        todo += db.scalars(select(Container.id).where(Container.parent_id == box))
    if not n:
        raise money.MoneyError("There are no loot items to drop")
    return n


def claim(db: Session, player: Player, item_id: int, quantity: int | None = None) -> Item:
    """A player takes loot from the party's current location into their inventory."""
    here = current_location_id(db, player.campaign_id)
    loc = db.get(Location, here) if here else None
    gone = money.MoneyError("That loot isn't here any more")
    if loc is None or not loc.revealed:
        raise gone
    # Writing first takes the database's write lock, so when two players claim the same thing at once the second one
    # sees that it's gone instead of taking it from the first.
    held = db.execute(
        update(Item)
        .where(
            Item.id == item_id,
            Item.campaign_id == player.campaign_id,
            Item.location_id == loc.id,
            Item.container_id.is_(None),
            Item.claimable.is_(True),
        )
        .values(claimable=True)
        .execution_options(synchronize_session=False)
    )
    if not held.rowcount:
        raise gone
    item = db.get(Item, item_id, populate_existing=True)
    box = money.inventory_container(db, player)
    return money.move_item(
        db, player.campaign_id, item, box.id, quantity=quantity, reason=f"Claimed at {loc.name}", loot="claimed"
    )
