"""Initiative tracking: automatic (dice-free) and entered rolls, NPC modes, tie order, hand-arranged turn order with
the out-of-place mark, sides, and the player's filtered view. Original placeholder names only."""

import random

from app.domain import combat, rules
from app.domain.combat import InitiativeEntry as E
from app.models import Membership
from app.srd import catalog
from tests.conftest import new_client, sign_in


def test_ties_put_players_first_then_tiebreak():
    order = combat.initiative_order(
        [E(1, 12, 0, False), E(2, 12, 0, True), E(3, 15, 0, False), E(4, None, 0, True), E(5, 12, 5, False)]
    )
    assert order == [3, 2, 5, 1, 4]


def test_turn_order_slots_newcomers_where_initiative_puts_them():
    entries = [E(1, 20), E(2, 15), E(3, 10), E(4, 5)]
    # The DM put 4 first; 2 is not in the hand-arranged order (added later): it goes straight after 1.
    assert combat.turn_order(entries, [4, 1, 3]) == [4, 1, 2, 3]
    assert combat.turn_order(entries, None) == [1, 2, 3, 4]


def test_out_of_place_marks_only_moved_creatures_out_of_initiative_order():
    init = {1: 12, 2: 2, 3: 12, 4: 7}
    # 2 (Initiative 2) was dragged ahead of 1 and 3 (12): marked. They were not moved, so they are not.
    assert combat.out_of_place([2, 3, 1, 4], init, [2]) == {2}
    # 3 ties 1, so moving 3 ahead of 1 is not out of place.
    assert combat.out_of_place([3, 1, 4, 2], init, [3]) == set()
    # Moved back where it belongs: no mark.
    assert combat.out_of_place([1, 3, 4, 2], init, [2]) == set()


def test_shuffle_tiebreaks_is_a_permutation():
    t = combat.shuffle_tiebreaks([7, 8, 9], random.Random(1))
    assert sorted(t) == [7, 8, 9] and sorted(t.values()) == [0, 1, 2]


def test_passive_initiative_uses_the_snapshot_passive_formula():
    assert combat.passive_initiative(3) == catalog.rules().passive_base + 3 == rules.passive_score(3)


def _setup(db):
    dm, pl = new_client(), new_client()
    dm.__enter__()
    pl.__enter__()
    sign_in(dm, "dm@example.com")
    me = sign_in(pl, "wren@example.com")
    cid = dm.post("/api/campaigns", json={"name": "Fen Road"}).json()["id"]
    wren = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Wren", "dexterity": 16}).json()["id"]
    tam = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Tam", "dexterity": 10}).json()["id"]
    bog = dm.post(f"/api/campaigns/{cid}/npcs", json={"name": "Bog Lurker", "dexterity": 14}).json()["id"]
    reed = dm.post(f"/api/campaigns/{cid}/npcs", json={"name": "Reed Imp", "dexterity": 14}).json()["id"]
    pal = dm.post(f"/api/campaigns/{cid}/npcs", json={"name": "Ferryman", "disposition": "friendly"}).json()["id"]
    sb = dm.post(
        f"/api/campaigns/{cid}/npcs/from-statblock", json={"statblock_key": "srd-2024_aboleth", "name": "Deep One"}
    ).json()["id"]
    db.add(Membership(campaign_id=cid, user_id=me["id"], role="player", player_id=wren))
    db.commit()
    ids = dict(wren=wren, tam=tam, bog=bog, reed=reed, pal=pal, sb=sb)
    enc = dm.post(f"/api/campaigns/{cid}/encounters", json={"name": "Ford", "creature_ids": list(ids.values())}).json()
    by_creature = {p["creature_id"]: p["id"] for p in enc["participants"]}
    return dm, pl, cid, enc["id"], {k: by_creature[v] for k, v in ids.items()}, ids


def _by_name(enc):
    return {p["creature"]["name"]: p for p in enc["participants"]}


def test_automatic_initiative_sides_and_modifiers(db):
    dm, pl, cid, eid, part, _ = _setup(db)
    try:
        enc = dm.post(f"/api/encounters/{eid}/initiative", json={"mode": "auto"}).json()
        rows = _by_name(enc)
        base = catalog.rules().passive_base
        assert rows["Wren"]["initiative"] == base + 3 and rows["Wren"]["roll"] is None
        assert rows["Bog Lurker"]["initiative"] == base + 2
        # A stat-block NPC uses the Initiative modifier printed in its SRD stat block, not just its Dexterity.
        printed = catalog.creatures()["srd-2024_aboleth"]["initiative_bonus"]
        assert rows["Deep One"]["initiative_modifier"] == printed
        assert rows["Deep One"]["initiative"] == base + printed
        assert rows["Wren"]["side"] == "friendly" and rows["Ferryman"]["side"] == "friendly"
        assert rows["Bog Lurker"]["side"] == "enemy"
        # Bog Lurker and Reed Imp tie: both NPCs, in some order, after any player at the same Initiative.
        names = [p["creature"]["name"] for p in enc["participants"]]
        assert abs(names.index("Bog Lurker") - names.index("Reed Imp")) == 1
        assert names.index("Wren") < names.index("Bog Lurker") and names.index("Tam") < names.index("Ferryman")

        enc = dm.patch(f"/api/participants/{part['pal']}", json={"side": "enemy"}).json()
        assert _by_name(enc)["Ferryman"]["side"] == "enemy"
    finally:
        dm.__exit__(None, None, None)
        pl.__exit__(None, None, None)


def test_manual_rolls_and_npc_modes(db):
    dm, pl, cid, eid, part, _ = _setup(db)
    try:
        url = f"/api/encounters/{eid}/initiative"
        players = [{"participant_id": part["wren"], "roll": 9}, {"participant_id": part["tam"], "total": 14}]
        # Group: one roll for every NPC, each adds its own modifier.
        enc = dm.post(url, json={"mode": "manual", "npc_mode": "group", "group_roll": 10, "entries": players}).json()
        rows = _by_name(enc)
        assert rows["Wren"]["initiative"] == 12 and rows["Wren"]["roll"] == 9
        assert rows["Tam"]["initiative"] == 14 and rows["Tam"]["roll"] is None
        assert rows["Bog Lurker"]["initiative"] == 12 and rows["Reed Imp"]["initiative"] == 12
        assert rows["Ferryman"]["initiative"] == 10 and rows["Ferryman"]["roll"] == 10
        assert enc["npc_mode"] == "group" and enc["npc_group_roll"] == 10
        names = [p["creature"]["name"] for p in enc["participants"]]
        # Wren ties the two NPCs at 12 and goes first (players before NPCs).
        assert names.index("Wren") < names.index("Bog Lurker") and names.index("Wren") < names.index("Reed Imp")

        assert dm.post(url, json={"mode": "manual", "npc_mode": "group", "entries": players}).status_code == 422
        assert (
            dm.post(url, json={"mode": "manual", "entries": [{"participant_id": 99999, "roll": 3}]}).status_code == 422
        )
        assert (
            dm.post(url, json={"mode": "manual", "entries": [{"participant_id": part["wren"], "roll": 21}]}).status_code
            == 422
        )

        # Each NPC on its own; one left out keeps no Initiative and goes last.
        each = players + [
            {"participant_id": part["bog"], "roll": 20},
            {"participant_id": part["reed"], "total": 3},
            {"participant_id": part["sb"], "roll": 1},
        ]
        enc = dm.post(url, json={"mode": "manual", "npc_mode": "each", "entries": each}).json()
        rows = _by_name(enc)
        assert rows["Bog Lurker"]["initiative"] == 22 and rows["Reed Imp"]["initiative"] == 3
        assert rows["Ferryman"]["initiative"] is None
        assert enc["participants"][-1]["creature"]["name"] == "Ferryman"

        # NPCs automatic, players as rolled.
        enc = dm.post(url, json={"mode": "manual", "npc_mode": "auto", "entries": players}).json()
        assert _by_name(enc)["Bog Lurker"]["initiative"] == catalog.rules().passive_base + 2
    finally:
        dm.__exit__(None, None, None)
        pl.__exit__(None, None, None)


def test_drag_order_marks_out_of_place_and_players_see_it(db):
    dm, pl, cid, eid, part, ids = _setup(db)
    try:
        entries = [
            {"participant_id": part["wren"], "total": 2},
            {"participant_id": part["tam"], "total": 12},
            {"participant_id": part["bog"], "total": 8},
            {"participant_id": part["reed"], "total": 5},
            {"participant_id": part["pal"], "total": 4},
            {"participant_id": part["sb"], "total": 1},
        ]
        enc = dm.post(
            f"/api/encounters/{eid}/initiative", json={"mode": "manual", "npc_mode": "each", "entries": entries}
        ).json()
        order = [p["id"] for p in enc["participants"]]
        assert order == [part[k] for k in ("tam", "bog", "reed", "pal", "wren", "sb")]
        dm.post(f"/api/encounters/{eid}/start")
        dm.post(f"/api/encounters/{eid}/next")  # Bog Lurker's turn

        # Wren (2) is dragged ahead of Tam (12).
        new = [part["wren"]] + [i for i in order if i != part["wren"]]
        bad = dm.put(f"/api/encounters/{eid}/order", json={"participant_ids": new[:-1], "moved_id": part["wren"]})
        assert bad.status_code == 422
        enc = dm.put(f"/api/encounters/{eid}/order", json={"participant_ids": new, "moved_id": part["wren"]}).json()
        assert [p["id"] for p in enc["participants"]] == new and enc["hand_ordered"]
        rows = _by_name(enc)
        assert rows["Wren"]["out_of_place"] and not rows["Tam"]["out_of_place"]
        assert enc["current_participant_id"] == part["bog"]  # the turn stays with the same creature

        dm.patch(f"/api/participants/{part['reed']}", json={"visible_to_players": False})
        seen = pl.get(f"/api/campaigns/{cid}/as-player/{ids['wren']}/combat").json()
        cur = seen["encounter"]
        text = str(cur)
        assert "Reed Imp" not in text
        me = next(o for o in cur["order"] if o["is_me"])
        assert me["out_of_place"] and me["side"] == "friendly"
        assert set(me) == {
            "participant_id",
            "name",
            "kind",
            "initiative",
            "side",
            "out_of_place",
            "is_me",
            "is_current",
            "economy",  # your own action, Bonus Action and Reaction (other rows never carry it)
        }
        assert all("economy" not in o for o in cur["order"] if not o["is_me"])

        # A new Initiative for Wren puts them back where it belongs and clears the mark.
        enc = dm.patch(f"/api/participants/{part['wren']}", json={"initiative": 3}).json()
        assert not _by_name(enc)["Wren"]["out_of_place"]
        assert [p["creature"]["name"] for p in enc["participants"]].index("Wren") == 4

        enc = dm.delete(f"/api/encounters/{eid}/order").json()
        assert not enc["hand_ordered"]
    finally:
        dm.__exit__(None, None, None)
        pl.__exit__(None, None, None)


def test_player_can_end_only_their_own_turn(db):
    dm, pl, cid, eid, part, ids = _setup(db)
    try:
        entries = [{"participant_id": part["wren"], "total": 30}]
        dm.post(f"/api/encounters/{eid}/initiative", json={"mode": "manual", "npc_mode": "auto", "entries": entries})
        url = f"/api/campaigns/{cid}/as-player/{ids['wren']}/encounters/{eid}/end-turn"
        assert pl.post(url).status_code == 409  # not running yet
        dm.post(f"/api/encounters/{eid}/start")
        view = pl.post(url).json()
        assert not next(o for o in view["order"] if o["is_me"])["is_current"]
        assert pl.post(url).status_code == 409  # no longer their turn
        texts = [e["text"] for e in dm.get(f"/api/encounters/{eid}/events").json()["events"]]
        assert "Wren ends their turn" in texts
        # Another player's character: refused by the router.
        assert pl.post(f"/api/campaigns/{cid}/as-player/{ids['tam']}/encounters/{eid}/end-turn").status_code == 403
    finally:
        dm.__exit__(None, None, None)
        pl.__exit__(None, None, None)
