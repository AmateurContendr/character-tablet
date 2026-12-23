"""Faction reputation and Relationship map add-ons. Original placeholder names only."""

import pytest

from app.models import Membership
from tests.conftest import new_client, sign_in

pytestmark = pytest.mark.usefixtures("coming_soon_ready")

LADDER = [
    {"title": "Lantern-bearer", "renown": 0, "requirements": "Run one errand", "perks": "Errands"},
    {"title": "Wick", "renown": 5, "requirements": "A Flame vouches for you", "perks": "A brass token"},
    {"title": "Flame", "renown": 25, "requirements": "", "perks": "The guild's lockbox"},
]


def _setup(db):
    dm, pl = new_client(), new_client()
    dm.__enter__()
    pl.__enter__()
    sign_in(dm, "dm@example.com")
    me = sign_in(pl, "wren@example.com")
    cid = dm.post("/api/campaigns", json={"name": "Fen Road"}).json()["id"]
    wren = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Wren"}).json()["id"]
    ossi = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Ossi"}).json()["id"]
    db.add(Membership(campaign_id=cid, user_id=me["id"], role="player", player_id=wren))
    db.commit()
    for key in ("factions", "relationships"):
        r = dm.patch(f"/api/campaigns/{cid}/addons/{key}", json={"enabled": True, "visible_to_players": True})
        assert r.status_code == 200, r.text
    return dm, pl, cid, wren, ossi


def _faction(dm, cid, name, **extra):
    body = {"name": name, "ranks": LADDER, "dm_notes": "They skim the tolls", **extra}
    r = dm.post(f"/api/campaigns/{cid}/factions", json=body)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_faction_ladder_renown_membership_and_enemies(db):
    dm, pl, cid, wren, ossi = _setup(db)
    lamps = _faction(dm, cid, "Lamplighters' Guild", visible_to_players=True, summary="Keepers of the night roads")
    smoke = _faction(dm, cid, "Smoke Market", enemy_ids=[lamps])
    base = f"/api/campaigns/{cid}/factions"

    # A ladder must climb.
    bad = {"name": "Odd", "ranks": [LADDER[1], LADDER[0]]}
    assert dm.post(base, json=bad).status_code == 422

    # Join: first rank. Renown alone doesn't promote; the DM does, once the renown is there.
    assert dm.post(f"{base}/{lamps}/players/{wren}/status", json={"status": "member"}).status_code == 200
    assert dm.post(f"{base}/{lamps}/players/{wren}/rank", json={"step": 1}).status_code == 409
    r = dm.post(f"{base}/{lamps}/players/{wren}/renown", json={"change": 6, "reason": "Lit the Fen Road"})
    assert r.json() == {"renown": 6}
    view = dm.get(f"/api/campaigns/{cid}/addons/factions").json()
    st = next(s for f in view["factions"] if f["id"] == lamps for s in f["standings"] if s["player_id"] == wren)
    assert st["rank_title"] == "Lantern-bearer" and st["ready_for_promotion"] and st["next_title"] == "Wick"
    r = dm.post(f"{base}/{lamps}/players/{wren}/rank", json={"step": 1, "reason": "Vouched for"})
    assert r.json() == {"rank": 1, "rank_title": "Wick"}

    # Enemies: a member of the Lamplighters can't join the hostile Smoke Market, and an enemy can't join at all.
    r = dm.post(f"{base}/{smoke}/players/{wren}/status", json={"status": "member"})
    assert r.status_code == 409 and "Lamplighters" in r.json()["detail"]
    assert dm.post(f"{base}/{smoke}/players/{ossi}/status", json={"status": "enemy"}).status_code == 200
    assert dm.post(f"{base}/{smoke}/players/{ossi}/status", json={"status": "member"}).status_code == 409

    # Reordering the ladder keeps members on their rank.
    f = next(f for f in view["factions"] if f["id"] == lamps)
    ranks = dm.get(f"/api/campaigns/{cid}/addons/factions").json()["factions"]
    ranks = next(x for x in ranks if x["id"] == lamps)["ranks"]
    ranks[1]["title"] = "Bright Wick"
    put = {k: f[k] for k in ("name", "summary", "alignment", "values", "methods", "recruiter_note", "enemy_ids")}
    assert dm.put(f"{base}/{lamps}", json={**put, "ranks": ranks, "visible_to_players": True}).status_code == 200

    # The player sees shown factions only, their own standing, never DM notes or hidden enemies.
    mine = pl.get(f"/api/campaigns/{cid}/as-player/{wren}/addons/factions")
    assert mine.status_code == 200, mine.text
    out = mine.json()
    assert [f["name"] for f in out["factions"]] == ["Lamplighters' Guild"]
    assert out["factions"][0]["standing"]["rank_title"] == "Bright Wick"
    assert "skim" not in mine.text and "Smoke Market" not in mine.text and "Ossi" not in mine.text
    assert {e["text"] for e in out["log"]} >= {"Joined Lamplighters' Guild as Lantern-bearer", "Promoted to Wick"}
    assert pl.get(f"/api/campaigns/{cid}/as-player/{ossi}/addons/factions").status_code == 403
    assert pl.post(f"{base}/{lamps}/players/{wren}/renown", json={"change": 50}).status_code == 403

    # Deleting a faction clears it from others' enemy lists.
    assert dm.delete(f"{base}/{lamps}").status_code == 200
    left = dm.get(f"/api/campaigns/{cid}/addons/factions").json()["factions"]
    assert left[0]["enemy_ids"] == []


def test_relationship_map_links_and_player_view(db):
    dm, pl, cid, wren, _ossi = _setup(db)
    npcs = f"/api/campaigns/{cid}/npcs"
    met = dm.post(npcs, json={"name": "Marro the Ferryman"}).json()["id"]
    unmet = dm.post(npcs, json={"name": "The Grey Abbess"}).json()["id"]
    r = dm.patch(f"/api/npcs/{met}", json={"revealed": True})
    assert r.status_code == 200, r.text
    base = f"/api/campaigns/{cid}/addons/relationships"

    def link(a, b, **kw):
        r = dm.post(f"{base}/links", json={"a_ref": a, "b_ref": b, **kw})
        assert r.status_code == 201, r.text
        return r.json()["id"]

    link(f"pc:{wren}", f"npc:{met}", kind="friend", note="Owes Wren a crossing", dm_note="Smuggles for the Abbess")
    link(f"npc:{met}", f"npc:{unmet}", kind="employer", directed=True)
    link(f"pc:{wren}", f"npc:{met}", kind="rival", secret=True, label="Secret rival")
    assert dm.post(f"{base}/links", json={"a_ref": f"pc:{wren}", "b_ref": f"pc:{wren}"}).status_code == 422
    assert dm.post(f"{base}/links", json={"a_ref": f"pc:{wren}", "b_ref": "npc:999999"}).status_code == 422

    view = dm.get(base).json()
    assert len(view["links"]) == 3 and len(view["nodes"]) == 3
    node = next(n for n in view["nodes"] if n["ref"] == f"npc:{met}")
    assert dm.put(f"{base}/positions", json={"positions": {f"npc:{met}": [5000, -3]}}).status_code == 200
    node = next(n for n in dm.get(base).json()["nodes"] if n["ref"] == f"npc:{met}")
    assert (node["x"], node["y"]) == (1000, 0)

    out = pl.get(f"/api/campaigns/{cid}/as-player/{wren}/addons/relationships")
    assert out.status_code == 200, out.text
    text = out.text
    assert "Owes Wren a crossing" in text
    assert "Abbess" not in text and "Smuggles" not in text and "Secret rival" not in text and "dm_note" not in text
    assert {n["name"] for n in out.json()["nodes"]} == {"Wren", "Marro the Ferryman"}

    # Taking someone off the map takes their links too.
    assert dm.post(f"{base}/remove", json={"ref": f"npc:{unmet}"}).status_code == 200
    assert len(dm.get(base).json()["links"]) == 2
    assert pl.post(f"{base}/links", json={"a_ref": f"pc:{wren}", "b_ref": f"npc:{met}"}).status_code == 403


def test_import_factions_links_enemies_by_name(db):
    dm, _pl, cid, _wren, _ossi = _setup(db)
    url = f"/api/campaigns/{cid}/factions/import"
    body = {
        "factions": [
            {"name": "Lamplighters' Guild", "ranks": LADDER, "enemy_names": ["Smoke Market"]},
            {"name": "Smoke Market", "alignment": "Neutral", "enemy_names": []},
        ]
    }
    assert dm.post(url, json=body).json() == {"imported": 2}
    # Again: the same names are updated, not doubled.
    assert dm.post(url, json=body).json() == {"imported": 2}
    fs = {f["name"]: f for f in dm.get(f"/api/campaigns/{cid}/addons/factions").json()["factions"]}
    assert len(fs) == 2 and fs["Lamplighters' Guild"]["enemies"] == ["Smoke Market"]
    assert [r["title"] for r in fs["Lamplighters' Guild"]["ranks"]] == ["Lantern-bearer", "Wick", "Flame"]
    bad = {"factions": [{"name": "Odd", "enemy_names": ["Nobody"]}]}
    assert dm.post(url, json=bad).status_code == 422
