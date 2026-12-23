import pytest

from app.models import Membership
from tests.conftest import new_client, sign_in


def enabled(client, cid, key, shown=True):
    response = client.patch(f"/api/campaigns/{cid}/addons/{key}", json={"enabled": True, "visible_to_players": shown})
    assert response.status_code == 200, response.text


@pytest.mark.usefixtures("coming_soon_ready")
def test_journal_sessions_downtime_and_bastion(client, db):
    cid = client.post("/api/campaigns", json={"name": "Hill Road"}).json()["id"]
    base = f"/api/campaigns/{cid}"
    pid = client.post(f"{base}/players", json={"name": "Wren", "level": 5}).json()["id"]
    with new_client() as player:
        user = sign_in(player, "wren@example.com")
        db.add(Membership(campaign_id=cid, user_id=user["id"], role="player", player_id=pid))
        db.commit()
        pbase = f"{base}/as-player/{pid}"
        for title, hidden in (("Public", False), ("Secret", True)):
            assert client.post(f"{base}/quests", json={"title": title, "hidden": hidden}).status_code == 201
        assert [q["title"] for q in player.get(f"{pbase}/quests").json()] == ["Public"]
        assert player.post(f"{base}/quests", json={"title": "Forbidden"}).status_code == 403

        for key in ("sessions", "downtime", "calendar", "bastion"):
            enabled(client, cid, key)
        sessions = f"{base}/addons/sessions"
        assert (
            client.post(
                sessions, json={"title": "First session", "preparation": "secret", "summary": "public"}
            ).status_code
            == 201
        )
        session = player.get(f"{pbase}/addons/sessions").json()["sessions"][0]
        assert "preparation" not in session and session["summary"] == "public"

        cal = f"{base}/addons/calendar"
        assert (
            client.put(cal, json={"kind": "custom", "months": [{"name": "First", "days": 30}], "year": 1}).status_code
            == 200
        )
        bastion = client.post(f"{base}/bastions", json={"name": "Hall", "owner_ids": [pid]})
        assert bastion.status_code == 201, bastion.text
        downtime = f"{base}/addons/downtime"
        period = client.post(f"{downtime}/start", json={"days": 10}).json()["period"]
        for day in range(1, 11):
            body = {"day": day, "period_id": period["id"]}
            assert (
                player.put(
                    f"{pbase}/addons/downtime/plan", json={**body, "action": "Crafting", "overtime": "Training"}
                ).status_code
                == 200
            )
            response = client.post(f"{downtime}/advance", json=body)
            assert response.status_code == 200, response.text
            assert response.json()["players"][0]["exhaustion"] == day * 2
            # Repeating a completion never advances twice.
            assert client.post(f"{downtime}/advance", json=body).status_code == 409
        view = client.get(downtime).json()
        assert view["period"]["ended"] and view["players"][0]["exhaustion"] == 20
        assert client.get(cal).json()["today"]["day"] == 11
        b = client.get(f"{base}/addons/bastion").json()["bastions"][0]
        assert b["schedule"]["due"] == 1 and b["schedule"]["turn"] == 0
        assert client.post(f"{base}/bastions/{b['id']}/turn", json={}).status_code == 200
        assert client.get(f"{base}/addons/bastion").json()["bastions"][0]["schedule"]["due"] == 0
        sheet = player.get(f"{pbase}/sheet").json()
        assert sheet["downtime_exhaustion"] == 20 and sheet["downtime_disadvantage"]
        assert client.post(f"/api/players/{pid}/long-rest").json()["downtime_exhaustion"] == 19
        period = client.post(f"{downtime}/start", json={"days": 1}).json()["period"]
        body = {"day": 1, "period_id": period["id"]}
        assert player.put(f"{pbase}/addons/downtime/plan", json={**body, "action": "Relax"}).status_code == 200
        assert client.post(f"{downtime}/advance", json=body).json()["players"][0]["exhaustion"] == 15


def test_world_dice_and_random_encounters(client):
    cid = client.post("/api/campaigns", json={"name": "Hill Road"}).json()["id"]
    base = f"/api/campaigns/{cid}"
    client.post(f"{base}/players", json={"name": "Wren", "level": 5})
    assert client.post(f"{base}/addons/dice-roller/roll", json={"sides": 6}).status_code == 404
    enabled(client, cid, "dice-roller", False)
    roll = client.post(f"{base}/addons/dice-roller/roll", json={"sides": 6, "count": 4, "modifier": 2}).json()
    assert len(roll["rolls"]) == 4 and all(1 <= num <= 6 for num in roll["rolls"])
    assert roll["total"] == sum(roll["rolls"]) + 2
    enabled(client, cid, "random-encounters", False)
    url = f"{base}/addons/random-encounters"
    assert client.get(url).status_code == 200
    generated = client.post(
        f"{url}/generate", json={"creature_type": "beast", "difficulty": "moderate", "habitat": "Forest"}
    )
    assert generated.status_code == 200, generated.text
    encounter = generated.json()
    assert encounter["difficulty"] == "moderate" and len(encounter["creatures"]) > 0
    saved = client.post(f"{url}/save", json=encounter)
    assert saved.status_code == 201, saved.text
    assert saved.json()["encounter_id"]
