"""Encounter builder: both sides, planned compendium creatures, the SRD 5.2.1 difficulty, edit, play and delete.
Original placeholder names only; the worked examples are SRD 5.2.1 › Gameplay Toolbox › Combat Encounter
Difficulty › Step 3."""

from app.domain import encounter
from app.srd import catalog
from tests.conftest import new_client, sign_in


def test_budget_table_parses_from_the_srd_extract():
    t = catalog.encounter_xp_budget()
    assert sorted(t) == list(range(1, 21))
    assert t[1] == {"low": 50, "moderate": 75, "high": 100}
    assert t[20] == {"low": 6400, "moderate": 13200, "high": 22000}


def test_srd_worked_examples():
    # Example 1: four level 1 characters, low budget 200; one Bugbear Warrior (200 XP) is Low.
    d = encounter.rate([1] * 4, [catalog.creature_xp("srd-2024_bugbear-warrior")])
    assert d.budgets["low"] == 200 and d.enemy_xp == 200 and d.rating == "low"
    # Example 2: five level 3 characters, moderate budget 1,125; 2 Druids and 9 Stirges spend it exactly.
    xps = [catalog.creature_xp("srd-2024_druid")] * 2 + [catalog.creature_xp("srd-2024_stirge")] * 9
    d = encounter.rate([3] * 5, xps)
    assert d.budgets["moderate"] == 1125 and d.enemy_xp == 1125 and d.rating == "moderate"
    # Over the High budget, and no enemies.
    assert encounter.rate([1], [5000]).rating == "over"
    assert encounter.rate([1], []).rating == "none"
    # Mixed levels add each character's own row.
    assert encounter.party_budget([1, 3])["low"] == 50 + 150


def test_xp_from_challenge_rating_when_no_stat_block():
    assert catalog.creature_xp(None, "1/4") == catalog.creature_xp("srd-2024_goblin-warrior")
    assert catalog.creature_xp(None, None) is None


def _setup():
    dm = new_client()
    dm.__enter__()
    sign_in(dm, "dm@example.com")
    cid = dm.post("/api/campaigns", json={"name": "Fen Road"}).json()["id"]
    wren = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Wren", "max_hp": 12}).json()["id"]
    ash = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Ash", "max_hp": 10}).json()["id"]
    guide = dm.post(f"/api/campaigns/{cid}/npcs", json={"name": "Marsh Guide", "disposition": "friendly"}).json()["id"]
    loc = dm.post(f"/api/campaigns/{cid}/locations", json={"name": "The Ford"}).json()["id"]
    return dm, cid, wren, ash, guide, loc


def test_build_edit_play_and_delete(db):
    dm, cid, wren, ash, guide, loc = _setup()
    try:
        roster = {
            "friendly": {"creature_ids": [wren, ash, guide], "statblocks": []},
            "enemy": {"creature_ids": [], "statblocks": [{"statblock_key": "srd-2024_goblin-warrior", "count": 3}]},
        }
        preview = dm.post(f"/api/campaigns/{cid}/encounter-difficulty", json=roster).json()
        # Two level 1 characters: Low 100, Moderate 150, High 200. Three Goblin Warriors are 150 XP.
        assert preview["characters"] == 2 and preview["allies"] == 1
        assert preview["budgets"] == {"low": 100, "moderate": 150, "high": 200}
        assert preview["enemy_xp"] == 150 and preview["rating"] == "moderate"
        assert preview["plan"][0]["name"] == "Goblin Warrior" and preview["plan"][0]["xp"] == 50

        enc = dm.post(
            f"/api/campaigns/{cid}/encounters", json={"name": "Ford ambush", "location_id": loc, "roster": roster}
        ).json()
        assert enc["location_name"] == "The Ford" and enc["updated_at"]
        assert {p["creature_id"] for p in enc["participants"]} == {wren, ash, guide}
        assert enc["plan"][0]["count"] == 3 and enc["difficulty"]["rating"] == "moderate"
        # Nothing was added to the campaign's NPCs yet.
        assert len(dm.get(f"/api/campaigns/{cid}/npcs").json()) == 1

        # Edit: Ash leaves, a fourth goblin joins, no location.
        roster["friendly"]["creature_ids"] = [wren, guide]
        roster["enemy"]["statblocks"] = [{"statblock_key": "srd-2024_goblin-warrior", "count": 4}]
        enc = dm.put(f"/api/encounters/{enc['id']}", json={"name": "Ford ambush II", "roster": roster}).json()
        assert enc["name"] == "Ford ambush II" and enc["location_id"] is None
        assert {p["creature_id"] for p in enc["participants"]} == {wren, guide}
        assert enc["difficulty"]["rating"] == "over"  # 200 XP against one level 1 character's High of 100

        # A creature on both sides, or a stat block that doesn't exist, is refused.
        bad = {"friendly": {"creature_ids": [wren]}, "enemy": {"creature_ids": [wren]}}
        assert dm.post(f"/api/campaigns/{cid}/encounter-difficulty", json=bad).status_code == 422
        bad = {"enemy": {"statblocks": [{"statblock_key": "nope"}]}}
        assert dm.post(f"/api/campaigns/{cid}/encounter-difficulty", json=bad).status_code == 422

        # Play: the goblins become NPCs in initiative, on the enemy side, and the plan empties.
        played = dm.post(f"/api/encounters/{enc['id']}/play").json()
        assert played["plan"] == []
        gob = [p for p in played["participants"] if p["creature"]["name"].startswith("Goblin Warrior")]
        assert sorted(p["creature"]["name"] for p in gob) == [f"Goblin Warrior {i}" for i in range(1, 5)]
        assert all(p["side"] == "enemy" for p in gob)
        assert played["difficulty"]["enemy_xp"] == 200
        assert played["status"] == "planned"  # Initiative and Start stay with the DM

        assert dm.delete(f"/api/encounters/{enc['id']}").status_code == 204
        assert dm.get(f"/api/campaigns/{cid}/encounters").json() == []
    finally:
        dm.__exit__(None, None, None)


def test_optional_loot(db):
    dm, cid, wren, ash, guide, loc = _setup()
    try:
        roster = {"friendly": {"creature_ids": [wren]}, "enemy": {}}
        plain = dm.post(f"/api/campaigns/{cid}/encounters", json={"name": "No loot", "roster": roster}).json()
        assert plain["loot"]["items"] == []
        loot = {"items": [{"srd_key": "srd-2024_rope", "quantity": 2}, {"name": "Owl-crest key"}], "coins": {"gp": 15}}
        enc = dm.post(
            f"/api/campaigns/{cid}/encounters", json={"name": "Ford ambush", "roster": roster, "loot": loot}
        ).json()
        names = sorted((i["name"], i["quantity"]) for i in enc["loot"]["items"])
        assert names == [("Owl-crest key", 1), ("Rope", 2)]
        assert enc["loot"]["coins"]["gp"] == 15
        # Editing adds more loot.
        more = {"items": [{"name": "Torn map"}], "coins": {}}
        enc = dm.put(
            f"/api/encounters/{enc['id']}", json={"name": "Ford ambush", "roster": roster, "loot": more}
        ).json()
        assert len(enc["loot"]["items"]) == 3
        bad = {"items": [{"name": " "}]}
        r = dm.put(f"/api/encounters/{enc['id']}", json={"name": "Ford ambush", "roster": roster, "loot": bad})
        assert r.status_code == 422
    finally:
        dm.__exit__(None, None, None)


def test_noncombatants_are_not_counted_or_in_initiative(db):
    dm, cid, wren, ash, guide, loc = _setup()
    try:
        roster = {
            "friendly": {"creature_ids": [wren, ash]},
            "enemy": {"statblocks": [{"statblock_key": "srd-2024_goblin-warrior", "count": 2}]},
            "noncombatant": {
                "creature_ids": [guide],
                "statblocks": [{"statblock_key": "srd-2024_bugbear-warrior", "count": 1}],
            },
        }
        preview = dm.post(f"/api/campaigns/{cid}/encounter-difficulty", json=roster).json()
        assert preview["enemy_xp"] == 100 and preview["allies"] == 0
        assert str(guide) in preview["creature_xp"]
        enc = dm.post(f"/api/campaigns/{cid}/encounters", json={"name": "Watched duel", "roster": roster}).json()
        assert [n["creature_id"] for n in enc["noncombatants"]] == [guide]
        assert {p["creature_id"] for p in enc["participants"]} == {wren, ash}
        assert enc["difficulty"]["enemy_xp"] == 100
        # On a second side too is refused.
        bad = {**roster, "enemy": {"creature_ids": [guide]}}
        assert dm.post(f"/api/campaigns/{cid}/encounter-difficulty", json=bad).status_code == 422
        played = dm.post(f"/api/encounters/{enc['id']}/play").json()
        names = sorted(n["name"] for n in played["noncombatants"])
        assert names == ["Bugbear Warrior", "Marsh Guide"]
        assert "Bugbear Warrior" not in {p["creature"]["name"] for p in played["participants"]}
        assert played["difficulty"]["enemy_xp"] == 100
    finally:
        dm.__exit__(None, None, None)
