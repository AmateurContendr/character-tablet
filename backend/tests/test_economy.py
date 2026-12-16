"""The combat panel: actions in halves (Multiattack), Bonus Action, Reaction, resets at the start of a creature's
turn, Haste, drinking a potion, the move list from the SRD, and who may do what. Original placeholder names only."""

import pytest

from app.domain import combat, rules
from app.models import Membership, Transaction
from app.srd import catalog
from tests.conftest import new_client, sign_in


def test_multiattack_spends_halves_and_uses_up_a_half_spent_action_first():
    assert combat.spend_action([2], True) == [1]
    assert combat.spend_action([1], True) == [0]
    # Two actions (Haste): a Multiattack attack finishes the half-spent one before starting the full one.
    assert combat.spend_action([2, 1], True) == [2, 0]
    assert combat.spend_action([2, 1], False) == [0, 1]
    with pytest.raises(combat.EconomyError, match="Multiattack"):
        combat.spend_action([1], False)
    with pytest.raises(combat.EconomyError, match="No action"):
        combat.spend_action([0], True)


def test_resize_actions_adds_a_fresh_slot_and_drops_the_most_used():
    assert combat.resize_actions([0], 2) == [0, 2]
    assert combat.resize_actions([2, 0], 1) == [2]
    assert combat.fresh_actions(1) == [2]


def test_action_rules_come_from_the_srd():
    r = catalog.action_rules()
    names = [a for a, _ in r.actions]
    assert names[0] == "Attack" and "Dodge" in names and "Utilize" in names and len(names) == 12
    assert dict(r.actions)["Dodge"].startswith("Until the start of your next turn")
    assert [o for o, _ in r.unarmed_options] == ["Damage", "Grapple", "Shove"]
    assert r.haste_extra_actions == 1 and r.haste_turns == 10
    assert "requires a Bonus Action" in r.using_a_potion
    assert "take a Reaction" in r.opportunity_attack
    pb = 3
    assert rules.unarmed_strike(2, pb) == {"to_hit": 5, "damage": r.unarmed_damage_base + 2, "dc": 8 + 2 + pb}


def _setup(db):
    dm, pl = new_client(), new_client()
    dm.__enter__()
    pl.__enter__()
    sign_in(dm, "dm@example.com")
    me = sign_in(pl, "wren@example.com")
    cid = dm.post("/api/campaigns", json={"name": "Fen Road"}).json()["id"]
    wren = dm.post(
        f"/api/campaigns/{cid}/players",
        json={
            "name": "Wren",
            "class_key": "srd-2024_fighter",
            "level": 5,
            "strength": 16,
            "attacks": [
                {"name": "Longsword", "ability": "strength", "damage_dice": "1d8", "damage_type": "slashing"},
                {"name": "Dagger", "ability": "dexterity", "damage_dice": "1d4", "damage_type": "piercing"},
            ],
            "spells": [{"name": "Shield", "level": 1, "srd_key": "srd-2024_shield"}],
        },
    ).json()["id"]
    sb = dm.post(
        f"/api/campaigns/{cid}/npcs/from-statblock", json={"statblock_key": "srd-2024_aboleth", "name": "Deep One"}
    ).json()["id"]
    db.add(Membership(campaign_id=cid, user_id=me["id"], role="player", player_id=wren))
    db.commit()
    enc = dm.post(f"/api/campaigns/{cid}/encounters", json={"name": "Ford", "creature_ids": [wren, sb]}).json()
    part = {p["creature_id"]: p["id"] for p in enc["participants"]}
    # Wren goes first.
    dm.put(f"/api/encounters/{enc['id']}/order", json={"participant_ids": [part[wren], part[sb]]})
    inv = dm.get(f"/api/creatures/{wren}").json()["inventory_container_id"]
    potion = dm.post(
        f"/api/campaigns/{cid}/items",
        json={"name": "Potion of Healing", "type": "potion", "quantity": 2, "container_id": inv},
    ).json()["id"]
    return dm, pl, cid, enc["id"], part[wren], part[sb], wren, potion


def _moves(card):
    return {m["name"]: m for m in card["moves"]}


def test_the_panel_lists_moves_and_numbers(db):
    dm, pl, cid, eid, pw, pn, wren, potion = _setup(db)
    try:
        card = dm.get(f"/api/participants/{pw}/card").json()
        moves = _moves(card)
        # Extra Attack makes the weapon attacks (and Unarmed Strike) Multiattack attacks.
        assert card["multiattack"] and moves["Longsword"]["multiattack"] and moves["Longsword"]["cost"] == "action"
        assert moves["Longsword"]["detail"].startswith("+6 to hit")  # Strength +3, Proficiency +3 at level 5
        assert moves["Unarmed Strike: Grapple"]["detail"].endswith("DC 14")  # 8 + 3 + 3
        assert moves["Dodge"]["cost"] == "action" and not moves["Dodge"]["multiattack"]
        assert "Attack" not in moves  # the attacks themselves are listed
        assert moves["Dagger (Light, extra attack)"]["cost"] == "bonus"
        assert moves["Shield"]["cost"] == "reaction" and moves["Opportunity Attack"]["cost"] == "reaction"
        assert moves["Second Wind"]["cost"] == "bonus"
        assert [p["name"] for p in card["potions"]] == ["Potion of Healing"]
        assert card["stats"]["speed"] == 30 and len(card["stats"]["skills"]) == len(catalog.rules().skills)
        assert card["economy"] == {
            "actions": [2],
            "bonus": True,
            "reaction": True,
            "hasted": False,
            "haste_turns": None,
        }

        npc = _moves(dm.get(f"/api/participants/{pn}/card").json())
        assert npc["Tentacle"]["multiattack"] and npc["Tentacle"]["group"] == "Stat block"
        assert "Multiattack" not in npc and "Lash" not in npc  # legendary actions are not on the turn's list
        assert "Unarmed Strike: Grapple" not in npc
    finally:
        dm.__exit__(None, None, None)
        pl.__exit__(None, None, None)


def test_player_spends_on_their_turn_and_everything_resets_when_their_turn_comes_back(db):
    dm, pl, cid, eid, pw, pn, wren, potion = _setup(db)
    base = f"/api/campaigns/{cid}/as-player/{wren}/encounters/{eid}"
    try:
        assert pl.post(f"{base}/use", json={"move_id": "std:dodge"}).status_code == 409  # not running
        dm.post(f"/api/encounters/{eid}/start")
        card = pl.get(f"{base}/card").json()
        assert card["is_current"] and card["economy"]["actions"] == [2]
        ids = {m["name"]: m["id"] for m in card["moves"]}

        card = pl.post(f"{base}/use", json={"move_id": ids["Longsword"]}).json()
        assert card["economy"]["actions"] == [1]  # half spent
        r = pl.post(f"{base}/use", json={"move_id": ids["Dodge"]})
        assert r.status_code == 409 and "Multiattack" in r.json()["detail"]
        card = pl.post(f"{base}/use", json={"move_id": ids["Unarmed Strike: Shove"]}).json()
        assert card["economy"]["actions"] == [0]
        assert pl.post(f"{base}/use", json={"move_id": ids["Longsword"]}).status_code == 409
        assert pl.post(f"{base}/use", json={"move_id": "std:made-up"}).status_code == 409

        # Drinking a potion takes the Bonus Action and uses one up, with a Transaction.
        card = pl.post(f"{base}/drink", json={"item_id": potion}).json()
        assert card["economy"]["bonus"] is False and card["potions"][0]["quantity"] == 1
        assert pl.post(f"{base}/drink", json={"item_id": potion}).status_code == 409
        tx = db.query(Transaction).filter(Transaction.to_ref == "used").one()
        assert tx.item_name == "Potion of Healing" and tx.amount == 1 and tx.to_label == "Used up"

        pl.post(f"/api/campaigns/{cid}/as-player/{wren}/encounters/{eid}/end-turn")
        # Not Wren's turn: no action, but a Reaction is fine.
        assert pl.post(f"{base}/use", json={"move_id": ids["Dodge"]}).status_code == 409
        card = pl.post(f"{base}/use", json={"move_id": ids["Opportunity Attack"]}).json()
        assert card["economy"]["reaction"] is False
        assert pl.post(f"{base}/use", json={"move_id": ids["Shield"]}).status_code == 409

        dm.post(f"/api/encounters/{eid}/next")  # round 2: Wren's turn again, all reset
        card = pl.get(f"{base}/card").json()
        assert card["economy"] == {
            "actions": [2],
            "bonus": True,
            "reaction": True,
            "hasted": False,
            "haste_turns": None,
        }

        # The player's encounter view carries only their own resources.
        enc = pl.get(f"/api/campaigns/{cid}/as-player/{wren}/combat").json()
        rows = {r["name"]: r for r in enc["encounter"]["order"]}
        assert "economy" in rows["Wren"] and "economy" not in rows["Deep One"]
        assert enc["card"]["participant_id"] == pw
        # Another combatant's panel is not reachable from the player view.
        assert pl.get(f"/api/participants/{pn}/card").status_code in (403, 404)
        log = pl.get(f"/api/campaigns/{cid}/as-player/{wren}/encounters/{eid}/events").json()["events"]
        assert any(e["text"] == "Wren: Longsword" for e in log)
    finally:
        dm.__exit__(None, None, None)
        pl.__exit__(None, None, None)


def test_dm_records_moves_toggles_resources_and_hastes(db):
    dm, pl, cid, eid, pw, pn, wren, potion = _setup(db)
    try:
        dm.post(f"/api/encounters/{eid}/start")
        # The DM may record an NPC's move even when it's not its turn.
        card = dm.post(f"/api/participants/{pn}/use", json={"move_id": "statblock:5"}).json()
        tentacle = next(m for m in card["moves"] if m["id"] == "statblock:5")
        assert tentacle["name"] == "Tentacle" and card["economy"]["actions"] == [1]

        card = dm.put(f"/api/participants/{pn}/economy", json={"kind": "action", "slot": 0, "available": False}).json()
        assert card["economy"]["actions"] == [0]
        card = dm.put(f"/api/participants/{pn}/economy", json={"kind": "reaction", "available": False}).json()
        assert card["economy"]["reaction"] is False
        card = dm.put(f"/api/participants/{pn}/economy", json={"kind": "action", "slot": 0, "available": True}).json()
        assert card["economy"]["actions"] == [2]
        assert (
            dm.put(f"/api/participants/{pn}/economy", json={"kind": "action", "slot": 1, "available": True}).status_code
            == 422
        )

        # Haste for one turn on Wren, during her turn: a second action now, gone when her turn ends.
        card = dm.put(f"/api/participants/{pw}/haste", json={"on": True, "turns": 1}).json()
        assert card["economy"]["actions"] == [2, 2] and card["economy"]["haste_turns"] == 1
        dm.post(f"/api/encounters/{eid}/next")
        card = dm.get(f"/api/participants/{pw}/card").json()
        assert card["economy"]["hasted"] is False and card["economy"]["actions"] == [2]
        # Until removed.
        dm.put(f"/api/participants/{pw}/haste", json={"on": True})
        dm.post(f"/api/encounters/{eid}/next")
        card = dm.get(f"/api/participants/{pw}/card").json()
        assert card["economy"]["actions"] == [2, 2] and card["economy"]["haste_turns"] is None
        card = dm.put(f"/api/participants/{pw}/haste", json={"on": False}).json()
        assert card["economy"]["actions"] == [2]

        enc = dm.get(f"/api/encounters/{eid}").json()
        assert all("economy" in p for p in enc["participants"])
        events = [e["text"] for e in dm.get(f"/api/encounters/{eid}/events").json()["events"]]
        assert "Deep One: Tentacle" in events and "Wren is Hasted" in events
        # Players don't see an NPC's moves in the log.
        log = pl.get(f"/api/campaigns/{cid}/as-player/{wren}/encounters/{eid}/events").json()["events"]
        assert not any("Tentacle" in e["text"] for e in log)
    finally:
        dm.__exit__(None, None, None)
        pl.__exit__(None, None, None)
