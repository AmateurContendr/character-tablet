"""Sample campaign: 3 players, 5 NPCs, 3 locations on a sample map, containers, items, an encounter.

The campaign, characters, places and story are original. Game content (classes, stat blocks, items, spells) is
SRD 5.2.1 and referenced by Open5e key. Run: `uv run python -m app.seed` (add --reset to wipe the database first).
"""

from __future__ import annotations

import sys
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import schemas as S
from app.api import dm
from app.db import Base, SessionLocal, engine, init_db
from app.models import (
    NPC,
    Campaign,
    Container,
    Currency,
    Encounter,
    Item,
    Location,
    LootLogEntry,
    Map,
    Participant,
    Pin,
    Player,
)
from app.services import maps, money, npcgen
from app.services.mappack import check_image

SEED_DIR = Path(__file__).resolve().parent / "data" / "seed"
CAMPAIGN_NAME = "The Gullwater Reach"


def _srd_item(
    db: Session, cid: int, key: str, container: Container | None, qty: int = 1, location: Location | None = None
):
    i = Item(
        campaign_id=cid,
        quantity=qty,
        container_id=container.id if container else None,
        location_id=location.id if location else None,
        **dm.srd_item_fields(key),
    )
    db.add(i)
    db.flush()
    dm._log_item_arrival(db, i, "Starting gear")
    return i


def _npc(db: Session, cid: int, statblock: str, location: Location, **fields) -> NPC:
    base = npcgen.statblock_fields(statblock)
    n = NPC(campaign_id=cid, location_id=location.id, **{**base, **fields})
    db.add(n)
    db.flush()
    money.inventory_container(db, n)
    return n


def seed(db: Session) -> Campaign:
    c = dm.create_campaign(
        db,
        S.CampaignIn(
            name=CAMPAIGN_NAME,
            description="A river village, a ruined keep, and something stirring in the old well in the Thornwood.",
            notes="Session 1: the party arrived in Fernbridge after the bridge toll-keeper vanished.\n"
            "Next: follow the muddy tracks east toward the Hollow Well.",
        ),
    )
    cid = c.id

    # Custom currency (DM-created, not SRD): river-guild tokens worth 5 sp each.
    db.add(
        Currency(
            campaign_id=cid,
            name="Guild token",
            abbreviation="tok",
            value_in_copper=50,
            standard=False,
            convertible=False,
        )
    )

    # --- locations -------------------------------------------------------------------------------------------
    fernbridge = Location(
        campaign_id=cid,
        name="Fernbridge",
        revealed=True,
        details="A fishing village where the Gull River meets the sea. Timber houses on stilts, a "
        "rope ferry, and a market every third day.",
        dm_notes="The toll-keeper was taken by the cult; his ledger is hidden at the inn.",
    )
    keep = Location(
        campaign_id=cid,
        name="Cragwatch Keep",
        revealed=True,
        details="A half-ruined watchtower guarding the western road. A handful of militia hold it.",
        dm_notes="The armoury chest still has a few useful things in it.",
    )
    well = Location(
        campaign_id=cid,
        name="The Hollow Well",
        revealed=False,
        details="A dry stone well deep in the Thornwood that opens into a cave below.",
        dm_notes="The cult meets in the cave under the well on moonless nights.",
    )
    db.add_all([fernbridge, keep, well])
    db.flush()
    inn = Location(
        campaign_id=cid,
        name="The Drowsy Heron",
        parent_id=fernbridge.id,
        revealed=True,
        details="Fernbridge's only inn: smoky, loud, and cheap.",
    )
    db.add(inn)
    db.flush()

    m = Map(campaign_id=cid, name="The Gullwater Reach", visible_to_players=True)
    db.add(m)
    db.flush()
    maps.store_image(db, m, "base", check_image((SEED_DIR / "sample_map.png").read_bytes()), "Original sample map")
    db.add_all(
        [
            Pin(map_id=m.id, x=0.475, y=0.47, label="Fernbridge", location_id=fernbridge.id, type="civic"),
            Pin(map_id=m.id, x=0.158, y=0.36, label="Cragwatch Keep", location_id=keep.id, type="landmark"),
            Pin(map_id=m.id, x=0.833, y=0.27, label="The Hollow Well", location_id=well.id, type="shrine"),
        ]
    )

    # --- players ---------------------------------------------------------------------------------------------
    brisa = Player(
        campaign_id=cid,
        name="Brisa Tamsworth",
        player_name="Player 1",
        race="Human",
        class_key="srd-2024_fighter",
        subclass="Champion",
        level=3,
        background="Soldier (user-created)",
        strength=16,
        dexterity=12,
        constitution=15,
        intelligence=10,
        wisdom=13,
        charisma=8,
        max_hp=28,
        current_hp=28,
        armor_class=18,
        speed=30,
        skill_proficiencies=["athletics", "perception", "intimidation"],
        proficiencies=["All armor", "Shields", "Simple weapons", "Martial weapons"],
        attacks=[
            {
                "name": "Longsword",
                "ability": "strength",
                "proficient": True,
                "damage_dice": "1d8",
                "damage_type": "slashing",
                "magic_bonus": 0,
                "notes": "Versatile (1d10)",
            }
        ],
        backstory="Former river-patrol sergeant who quit after her captain took bribes.",
        notes="Owes Pipkin two silver for a broken stool.",
        location_id=fernbridge.id,
    )
    corvin = Player(
        campaign_id=cid,
        name="Corvin Ashfall",
        player_name="Player 2",
        race="Tiefling",
        class_key="srd-2024_wizard",
        subclass="School of Evocation",
        level=3,
        background="Acolyte",
        strength=8,
        dexterity=14,
        constitution=13,
        intelligence=16,
        wisdom=12,
        charisma=10,
        max_hp=17,
        current_hp=17,
        armor_class=12,
        speed=30,
        skill_proficiencies=["arcana", "history", "insight", "religion"],
        proficiencies=["Daggers", "Darts", "Slings", "Quarterstaffs", "Light crossbows"],
        attacks=[
            {
                "name": "Quarterstaff",
                "ability": "strength",
                "proficient": True,
                "damage_dice": "1d6",
                "damage_type": "bludgeoning",
                "magic_bonus": 0,
                "notes": "",
            }
        ],
        spells=[
            {
                "name": "Fire Bolt",
                "level": 0,
                "srd_key": "srd-2024_fire-bolt",
                "prepared": True,
                "concentration": False,
            },
            {
                "name": "Mage Hand",
                "level": 0,
                "srd_key": "srd-2024_mage-hand",
                "prepared": True,
                "concentration": False,
            },
            {
                "name": "Magic Missile",
                "level": 1,
                "srd_key": "srd-2024_magic-missile",
                "prepared": True,
                "concentration": False,
            },
            {"name": "Shield", "level": 1, "srd_key": "srd-2024_shield", "prepared": True, "concentration": False},
            {"name": "Sleep", "level": 1, "srd_key": "srd-2024_sleep", "prepared": True, "concentration": True},
            {
                "name": "Misty Step",
                "level": 2,
                "srd_key": "srd-2024_misty-step",
                "prepared": True,
                "concentration": False,
            },
        ],
        spell_slots_used=[1, 0, 0, 0, 0, 0, 0, 0, 0],
        backstory="Raised in a lighthouse temple; left to find the book his mentor burned.",
        location_id=fernbridge.id,
    )
    hollis = Player(
        campaign_id=cid,
        name="Hollis Underbough",
        player_name="Player 3",
        race="Halfling",
        class_key="srd-2024_rogue",
        subclass="Thief",
        level=3,
        background="Urchin (user-created)",
        strength=8,
        dexterity=17,
        constitution=12,
        intelligence=13,
        wisdom=14,
        charisma=12,
        max_hp=21,
        current_hp=15,
        armor_class=14,
        speed=25,
        skill_proficiencies=["acrobatics", "insight", "investigation", "sleight_of_hand"],
        skill_expertise=["stealth", "perception"],
        proficiencies=[
            "Light armor",
            "Simple weapons",
            "Hand crossbows",
            "Longswords",
            "Rapiers",
            "Shortswords",
            "Thieves' tools",
        ],
        attacks=[
            {
                "name": "Shortsword",
                "ability": "dexterity",
                "proficient": True,
                "damage_dice": "1d6",
                "damage_type": "piercing",
                "magic_bonus": 0,
                "notes": "Finesse, light",
            },
            {
                "name": "Shortbow",
                "ability": "dexterity",
                "proficient": True,
                "damage_dice": "1d6",
                "damage_type": "piercing",
                "magic_bonus": 0,
                "notes": "Range 80/320",
            },
        ],
        conditions=["Poisoned"],
        backstory="Grew up running messages along the docks; knows every rooftop in Fernbridge.",
        location_id=fernbridge.id,
    )
    db.add_all([brisa, corvin, hollis])
    db.flush()
    inv = {p.id: money.inventory_container(db, p) for p in (brisa, corvin, hollis)}

    for key, qty in (
        ("srd-2024_longsword", 1),
        ("srd-2024_chain-mail", 1),
        ("srd-2024_shield", 1),
        ("srd-2024_rations", 5),
    ):
        _srd_item(db, cid, key, inv[brisa.id], qty)
    backpack = Container(
        campaign_id=cid, name="Backpack", type="bag", owner_creature_id=corvin.id, parent_id=inv[corvin.id].id
    )
    db.add(backpack)
    db.flush()
    for key, qty, cont in (
        ("srd-2024_quarterstaff", 1, inv[corvin.id]),
        ("srd-2024_book", 1, inv[corvin.id]),
        ("srd-2024_component-pouch", 1, inv[corvin.id]),
        ("srd-2024_torch", 3, backpack),
        ("srd-2024_rope", 1, backpack),
    ):
        _srd_item(db, cid, key, cont, qty)
    for key, qty in (
        ("srd-2024_shortsword", 1),
        ("srd-2024_shortbow", 1),
        ("srd-2024_leather-armor", 1),
        ("srd-2024_thieves-tools", 1),
        ("srd-2024_potion-of-healing", 1),
    ):
        _srd_item(db, cid, key, inv[hollis.id], qty)

    for p, coins in (
        (brisa, {"gp": 12, "sp": 4}),
        (corvin, {"gp": 8, "sp": 15, "cp": 30}),
        (hollis, {"gp": 3, "sp": 22, "cp": 47, "tok": 2}),
    ):
        money.transfer_coins(db, cid, "world", f"creature:{p.id}", coins, reason="Starting money")
    fund = money.party_fund(db, cid)
    money.transfer_coins(
        db, cid, "world", f"container:{fund.id}", {"gp": 40, "sp": 20}, reason="Reward from the Fernbridge elders"
    )
    money.transfer_coins(db, cid, f"creature:{brisa.id}", "world", {"sp": 2}, reason="Paid Pipkin for the stool")

    # --- NPCs ------------------------------------------------------------------------------------------------
    _npc(
        db,
        cid,
        "srd-2024_noble",
        fernbridge,
        name="Odile Brightwater",
        race="Human",
        gender="female",
        role="Noble",
        alignment="lawful neutral",
        disposition="friendly",
        revealed=True,
        active=True,
        appearance="Grey braid, ink-stained cuffs, the village seal on a chain.",
        faction="Fernbridge elders",
        voice="Brisk and precise; never raises her voice.",
        mannerisms="Counts things on her fingers while talking.",
        goals="Keep the ferry running and the market open.",
        secrets="Has been paying the cult to leave the village alone.",
        personality="Practical; proud of her town.",
        tags=["noble", "fernbridge", "quest giver"],
    )
    _npc(
        db,
        cid,
        "srd-2024_commoner",
        inn,
        name="Pipkin Goodbarrel",
        race="Halfling",
        gender="male",
        role="Innkeeper",
        alignment="neutral good",
        disposition="friendly",
        revealed=True,
        active=True,
        appearance="Round cheeks, flour on the sleeves, a waistcoat full of pockets.",
        faction="",
        voice="Warm, low chuckle after most sentences.",
        mannerisms="Polishes the same mug during every talk.",
        goals="Pay off the inn's mortgage before winter.",
        secrets="Found the toll-keeper's ledger and hid it under the cellar stairs.",
        personality="Hospitable; cheerfully nosy.",
        tags=["innkeeper", "fernbridge"],
    )
    _npc(
        db,
        cid,
        "srd-2024_warrior-veteran",
        keep,
        name="Kethra Coalbrow",
        race="Dwarf",
        gender="female",
        speed=25,
        role="Guard",
        npc_class="Fighter",
        alignment="lawful good",
        disposition="neutral",
        revealed=True,
        appearance="Iron-grey hair tied in three knots; a burn-scarred hand.",
        faction="Cragwatch militia",
        voice="Slow and gravelly, pausing before every answer.",
        mannerisms="Taps walls to judge the stone.",
        goals="Get proper soldiers sent to the keep.",
        secrets="Deserted from a lowland army under another name.",
        personality="Holds grudges; values a well-made tool.",
        tags=["guard", "cragwatch", "militia"],
    )
    snikka = _npc(
        db,
        cid,
        "srd-2024_bandit",
        well,
        name="Snikka Knifeear",
        race="Goblin",
        gender="female",
        role="Criminal",
        npc_class="Rogue",
        alignment="neutral evil",
        disposition="hostile",
        appearance="Huge ears pierced with nails; a stolen noble's hat.",
        faction="Cult of the Hollow",
        voice="Breathless and eager; talks over people.",
        mannerisms="Hoards spoons.",
        goals="Get paid and get out alive.",
        secrets="Would sell out the cult for ten gold.",
        personality="Cowardly but cunning.",
        tags=["cult", "goblin", "enemy"],
    )
    veshra = _npc(
        db,
        cid,
        "srd-2024_cultist-fanatic",
        well,
        name="Veshra Duskmere",
        race="Tiefling",
        gender="female",
        role="Cultist",
        npc_class="Warlock",
        alignment="chaotic evil",
        disposition="hostile",
        appearance="Plum-coloured skin, silver eyes, horns hung with tiny bells.",
        faction="Cult of the Hollow",
        voice="Soft and singsong; drops to a whisper for important words.",
        mannerisms="Lights candles in every room.",
        goals="Wake whatever sleeps under the well.",
        secrets="Is Odile Brightwater's estranged daughter.",
        personality="Dryly witty; utterly certain.",
        tags=["cult", "leader", "enemy"],
    )

    # --- containers at locations -------------------------------------------------------------------------------
    chest = Container(campaign_id=cid, name="Armoury chest", type="chest", owner_location_id=keep.id)
    stash = Container(
        campaign_id=cid, name="Cult stash", type="stash", owner_location_id=well.id, hidden_from_players=True
    )
    db.add_all([chest, stash])
    db.flush()
    _srd_item(db, cid, "srd-2024_shortbow", chest, 2)
    _srd_item(db, cid, "srd-2024_dagger", chest, 4)
    money.transfer_coins(db, cid, "world", f"container:{chest.id}", {"sp": 30}, reason="Keep stores")
    _srd_item(db, cid, "srd-2024_cloak-of-protection", stash)
    _srd_item(db, cid, "srd-2024_potion-of-healing", stash, 2)
    money.transfer_coins(db, cid, "world", f"container:{stash.id}", {"gp": 55, "ep": 10}, reason="Cult tithes")
    ledger = Item(
        campaign_id=cid,
        name="Toll-keeper's ledger",
        type="Document",
        weight=1,
        value_cp=0,
        description="A water-stained book of bridge tolls. The last pages list payments to 'the Hollow'.",
        source="custom",
        location_id=inn.id,
    )
    fragment = Item(
        campaign_id=cid,
        name="Weathered map fragment",
        type="Document",
        weight=0,
        value_cp=0,
        description="Half a hand-drawn map with a well marked in red.",
        source="custom",
        location_id=fernbridge.id,
    )
    db.add_all([ledger, fragment])

    # --- an encounter ready to run -----------------------------------------------------------------------------
    loot = Container(
        campaign_id=cid,
        name="Loot: Ambush at the Hollow Well",
        type="loot",
        owner_location_id=well.id,
        hidden_from_players=True,
    )
    db.add(loot)
    db.flush()
    enc = Encounter(campaign_id=cid, name="Ambush at the Hollow Well", location_id=well.id, loot_container_id=loot.id)
    db.add(enc)
    db.flush()
    for cr, init, visible in (
        (brisa, 14, True),
        (corvin, 9, True),
        (hollis, 19, True),
        (snikka, 16, True),
        (veshra, 12, False),
    ):
        db.add(Participant(encounter_id=enc.id, creature_id=cr.id, initiative=init, visible_to_players=visible))
    db.add(LootLogEntry(campaign_id=cid, text="Found 40 gp and 20 sp reward from the Fernbridge elders."))
    db.flush()
    return c


def main(argv: list[str]) -> None:
    if "--reset" in argv:
        Base.metadata.drop_all(engine)
    init_db()
    with SessionLocal() as db:
        existing = db.scalar(select(Campaign).where(Campaign.name == CAMPAIGN_NAME))
        if existing and "--reset" not in argv:
            print(f"Sample campaign already exists (id {existing.id}). Use --reset to rebuild.")
            return
        c = seed(db)
        db.commit()
        print(f"Seeded campaign {c.id}: {c.name}")


if __name__ == "__main__":
    main(sys.argv[1:])
