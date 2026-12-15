"""Encounter history: the log written while an encounter runs, the end summary, and the player's filtered view.
Original placeholder names only."""

from app.models import Membership
from tests.conftest import new_client, sign_in


def _setup(db):
    dm, pl = new_client(), new_client()
    dm.__enter__()
    pl.__enter__()
    sign_in(dm, "dm@example.com")
    me = sign_in(pl, "wren@example.com")
    cid = dm.post("/api/campaigns", json={"name": "Fen Road"}).json()["id"]
    wren = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Wren", "max_hp": 12}).json()["id"]
    bog = dm.post(f"/api/campaigns/{cid}/npcs", json={"name": "Bog Lurker", "max_hp": 20}).json()["id"]
    lurk = dm.post(f"/api/campaigns/{cid}/npcs", json={"name": "Hidden Watcher", "max_hp": 9}).json()["id"]
    db.add(Membership(campaign_id=cid, user_id=me["id"], role="player", player_id=wren))
    db.commit()
    return dm, pl, cid, wren, bog, lurk


def test_encounter_log_summary_and_history(db):
    dm, pl, cid, wren, bog, lurk = _setup(db)
    try:
        enc = dm.post(
            f"/api/campaigns/{cid}/encounters", json={"name": "Ambush at the ford", "creature_ids": [wren, bog]}
        )
        enc = enc.json()
        # Nothing is logged before the encounter runs.
        dm.post(f"/api/creatures/{bog}/damage", json={"amount": 1})
        assert dm.get(f"/api/encounters/{enc['id']}/events").json()["events"] == []

        dm.post(f"/api/encounters/{enc['id']}/start")
        dm.post(f"/api/encounters/{enc['id']}/participants", json={"creature_id": lurk, "visible_to_players": False})
        dm.post(f"/api/creatures/{bog}/damage", json={"amount": 7})
        dm.post(f"/api/creatures/{wren}/damage", json={"amount": 12})
        dm.post(f"/api/creatures/{lurk}/damage", json={"amount": 2})
        for _ in range(3):
            dm.post(f"/api/encounters/{enc['id']}/next")
        dm.post(f"/api/creatures/{wren}/heal", json={"amount": 5})
        dm.post(f"/api/creatures/{bog}/conditions", json={"add": ["Prone"], "remove": []})
        ended = dm.post(f"/api/encounters/{enc['id']}/end").json()
        assert ended["status"] == "ended" and ended["started_at"] and ended["ended_at"]
        assert dm.post(f"/api/encounters/{enc['id']}/end").status_code == 409

        log = dm.get(f"/api/encounters/{enc['id']}/events").json()
        texts = [e["text"] for e in log["events"]]
        assert texts[0] == "Encounter started" and texts[-1].startswith("Encounter ended in round")
        assert "Bog Lurker takes 7 damage (12/20 HP)" in texts
        assert "Wren drops to 0 hit points" in texts
        assert "Hidden Watcher joins the encounter" in texts
        assert "Round 2 begins" in texts
        assert "Bog Lurker is now Prone" in texts
        bog_row = next(x for x in log["summary"] if x["name"] == "Bog Lurker")
        assert bog_row["current_hp"] == 12 and bog_row["conditions"] == ["Prone"]

        # The player: history lists the encounter; the log hides NPC numbers and creatures they can't see.
        base = f"/api/campaigns/{cid}/as-player/{wren}"
        combat = pl.get(f"{base}/combat").json()
        assert [h["name"] for h in combat["history"]] == ["Ambush at the ford"]
        plog = pl.get(f"{base}/encounters/{enc['id']}/events").json()
        ptexts = [e["text"] for e in plog["events"]]
        assert "Bog Lurker is hurt" in ptexts and "Wren takes 12 damage (0/12 HP)" in ptexts
        assert not any("Hidden Watcher" in t for t in ptexts)
        assert not any("12/20" in t or "7 damage" in t for t in ptexts)
        assert {x["name"] for x in plog["summary"]} == {"Wren", "Bog Lurker"}
        assert set(plog["events"][0]) == {"id", "created_at", "round", "text"}
    finally:
        dm.__exit__(None, None, None)
        pl.__exit__(None, None, None)


def test_players_cannot_read_other_encounters(db):
    dm, pl, cid, wren, bog, _ = _setup(db)
    try:
        other = dm.post(f"/api/campaigns/{cid}/encounters", json={"name": "Without Wren", "creature_ids": [bog]}).json()
        dm.post(f"/api/encounters/{other['id']}/start")
        dm.post(f"/api/encounters/{other['id']}/end")
        base = f"/api/campaigns/{cid}/as-player/{wren}"
        assert pl.get(f"{base}/encounters/{other['id']}/events").status_code == 404
        assert pl.get(f"/api/encounters/{other['id']}/events").status_code == 403
        assert pl.get(f"{base}/combat").json()["history"] == []
    finally:
        dm.__exit__(None, None, None)
        pl.__exit__(None, None, None)
