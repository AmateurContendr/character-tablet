"""Virtual tabletop: grid rules from the SRD snapshot, scenes, tokens, fog of war, ranges, and what players (and a
streamed screen) may see. Original placeholder names only."""

import base64

import pytest

from app.domain import grid
from app.domain.grid import Space
from app.models import Membership
from app.srd import catalog
from tests.conftest import new_client, sign_in

pytestmark = pytest.mark.usefixtures("coming_soon_ready")

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)


def test_grid_rules_come_from_the_snapshot():
    r = catalog.grid_rules()
    assert r.feet_per_square == 5 and r.diagonal_squares == 1 and r.base_reach_feet == 5
    assert grid.space_squares("Large") == 2 and grid.space_squares("tiny") == 0.5 and grid.space_squares(None) == 1


def test_distances_count_diagonals_as_one_square():
    assert grid.distance_squares(Space(0, 0), Space(1, 1)) == 1  # adjacent diagonally: 5 feet
    assert grid.feet(grid.distance_squares(Space(0, 0), Space(4, 2))) == 20
    assert grid.distance_squares(Space(0, 0, 2), Space(3, 0)) == 2  # Large creature: counted from its edge
    assert grid.distance_squares(Space(0, 0), Space(0, 0)) == 0
    assert grid.measure_squares(0, 0, 3, 5) == 5


def test_bloodied_and_dead():
    assert grid.is_bloodied(5, 10) and not grid.is_bloodied(6, 10) and not grid.is_bloodied(0, 10)
    assert grid.is_dead(False, 0) and not grid.is_dead(True, 0)
    assert grid.is_dead(True, 0, True) and not grid.is_dead(False, 0, False)


def _setup(db):
    dm, pl = new_client(), new_client()
    dm.__enter__()
    pl.__enter__()
    sign_in(dm, "dm@example.com")
    me = sign_in(pl, "wren@example.com")
    cid = dm.post("/api/campaigns", json={"name": "Fen Road"}).json()["id"]
    wren = dm.post(
        f"/api/campaigns/{cid}/players",
        json={"name": "Wren", "max_hp": 20, "attacks": [{"name": "Longbow", "ability": "dexterity"}]},
    ).json()["id"]
    tam = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Tam", "max_hp": 12}).json()["id"]
    bog = dm.post(f"/api/campaigns/{cid}/npcs", json={"name": "Bog Lurker", "max_hp": 10, "revealed": True}).json()[
        "id"
    ]
    secret = dm.post(f"/api/campaigns/{cid}/npcs", json={"name": "Hidden Watcher", "max_hp": 9}).json()["id"]
    ogre = dm.post(
        f"/api/campaigns/{cid}/npcs/from-statblock", json={"statblock_key": "srd-2024_bandit", "name": "Reed Bandit"}
    ).json()["id"]
    db.add(Membership(campaign_id=cid, user_id=me["id"], role="player", player_id=wren))
    db.commit()
    dm.patch(f"/api/campaigns/{cid}/addons/battle-map", json={"enabled": True, "visible_to_players": True})
    m = dm.post(f"/api/campaigns/{cid}/maps/import", files={"file": ("fen.png", PNG, "image/png")}).json()
    return dm, pl, cid, m["id"], dict(wren=wren, tam=tam, bog=bog, secret=secret, ogre=ogre)


def _close(*clients):
    for c in clients:
        c.__exit__(None, None, None)


def test_scenes_tokens_fog_and_player_view(db):
    dm, pl, cid, map_id, ids = _setup(db)
    try:
        s = dm.post(
            f"/api/campaigns/{cid}/scenes", json={"name": "The ford", "map_id": map_id, "player_ids": [ids["tam"]]}
        ).json()
        sid = s["id"]
        assert s["grid"]["feet"] == 5 and s["image"]["url"].startswith(f"/api/maps/{map_id}/image")
        assert dm.post(f"/api/campaigns/{cid}/scenes", json={"name": "x", "player_ids": [999999]}).status_code == 422

        add = lambda **kw: dm.post(f"/api/scenes/{sid}/tokens", json=kw)  # noqa: E731
        add(creature_id=ids["wren"], x=0, y=0)
        add(creature_id=ids["bog"], x=3, y=0)
        add(creature_id=ids["secret"], x=1, y=0, hidden=True)
        add(creature_id=ids["ogre"], x=10, y=10)
        assert add(creature_id=ids["bog"], x=5, y=5).status_code == 409
        s = add(name="Old well", x=6, y=6).json()
        assert len(s["tokens"]) == 5

        # Wren cannot open the scene until the DM shares it.
        base = f"/api/campaigns/{cid}/as-player/{ids['wren']}"
        assert pl.get(f"{base}/scenes").json() == []
        assert pl.get(f"{base}/scenes/{sid}").status_code == 404
        dm.patch(f"/api/scenes/{sid}", json={"player_ids": [ids["tam"], ids["wren"]]})
        assert [x["name"] for x in pl.get(f"{base}/scenes").json()] == ["The ford"]

        # Fog is on and nothing is revealed: the player sees only their own token.
        view = pl.get(f"{base}/scenes/{sid}").json()
        assert [t["name"] for t in view["tokens"]] == ["Wren"]
        dm.patch(f"/api/scenes/{sid}/fog", json={"reveal": [[1, 0], [2, 0], [3, 0], [4, 0]]})
        view = pl.get(f"{base}/scenes/{sid}").json()
        names = {t["name"] for t in view["tokens"]}
        assert names == {"Wren", "Bog Lurker"}  # the hidden token stays hidden even on a revealed square
        text = str(view)
        assert "Hidden Watcher" not in text and "max_hp" not in str([t for t in view["tokens"] if not t["is_me"]])
        assert "player_ids" not in view and view["image"]["url"].startswith(f"{base}/scenes/{sid}/image")
        assert pl.get(view["image"]["url"]).status_code == 200

        # The streamed screen shows what players see.
        present = dm.get(f"/api/scenes/{sid}/present").json()
        assert {t["name"] for t in present["tokens"]} == {"Bog Lurker"}

        dm.patch(f"/api/scenes/{sid}/fog", json={"all": "reveal"})
        names = {t["name"] for t in pl.get(f"{base}/scenes/{sid}").json()["tokens"]}
        # An NPC the players have not met keeps its name to itself.
        assert names == {"Wren", "Bog Lurker", "Unknown creature", "Old well"}
        assert "Reed Bandit" not in str(pl.get(f"{base}/scenes/{sid}").json())
        dm.patch(f"/api/scenes/{sid}", json={"fog_on": False})
        dm.patch(f"/api/scenes/{sid}/fog", json={"all": "hide"})
        assert len(pl.get(f"{base}/scenes/{sid}").json()["tokens"]) == 4

        # Bloodied and dead.
        dm.post(f"/api/creatures/{ids['bog']}/damage", json={"amount": 5})
        dm.post(f"/api/creatures/{ids['ogre']}/damage", json={"amount": 999})
        toks = {t["name"]: t for t in pl.get(f"{base}/scenes/{sid}").json()["tokens"]}
        assert toks["Bog Lurker"]["bloodied"] and not toks["Bog Lurker"]["dead"]
        assert toks["Unknown creature"]["dead"]

        # Players move only their own token.
        mine = toks["Wren"]["id"]
        assert pl.patch(f"{base}/scenes/{sid}/tokens/{mine}", json={"x": 2, "y": 1}).status_code == 200
        bog_tok = toks["Bog Lurker"]["id"]
        assert pl.patch(f"{base}/scenes/{sid}/tokens/{bog_tok}", json={"x": 2, "y": 1}).status_code == 403
        assert pl.patch(f"/api/tokens/{bog_tok}", json={"x": 9}).status_code == 403  # DM route

        assert pl.post(f"{base}/scenes/{sid}/measure", json={"x0": 0, "y0": 0, "x1": 2, "y1": 6}).json() == {
            "squares": 6,
            "feet": 30,
        }
    finally:
        _close(dm, pl)


def test_reach_uses_srd_ranges(db):
    dm, pl, cid, map_id, ids = _setup(db)
    try:
        sid = dm.post(f"/api/campaigns/{cid}/scenes", json={"name": "Field", "map_id": map_id}).json()["id"]
        for name, x in (("wren", 0), ("bog", 1), ("ogre", 40)):
            s = dm.post(f"/api/scenes/{sid}/tokens", json={"creature_id": ids[name], "x": x, "y": 0}).json()
        tok = {t["name"]: t["id"] for t in s["tokens"]}

        r = dm.get(f"/api/tokens/{tok['Wren']}/reach").json()
        bow = next(o for o in r["options"] if o["name"] == "Longbow")
        w = next(x for x in catalog.weapons().values() if x["name"] == "Longbow")
        assert (bow["normal_ft"], bow["long_ft"]) == (w["range"], w["long_range"])
        assert tok["Bog Lurker"] in bow["in_normal"] and tok["Reed Bandit"] in bow["in_long"]  # 200 ft away

        r = dm.get(f"/api/tokens/{tok['Reed Bandit']}/reach").json()
        sb = catalog.creatures()["srd-2024_bandit"]
        names = {o["name"] for o in r["options"]}
        assert names == {a["name"] for a in sb["actions"] if a.get("attacks")}
        melee = next(o for o in r["options"] if o["text"] == "reach")
        assert melee["normal_ft"] == 5 and melee["in_normal"] == []
        # Reed Bandit is 39 squares (195 ft) from Bog Lurker: within long range of its crossbow, if it has one.
        ranged = [o for o in r["options"] if o["long_ft"]]
        for o in ranged:
            assert (tok["Bog Lurker"] in o["in_long"]) == (o["normal_ft"] < 195 <= o["long_ft"])
    finally:
        _close(dm, pl)


def test_battle_map_is_an_addon(db):
    """The tabletop only answers while the Battle map add-on is on; players also need "Enable for Players"."""
    dm, pl, cid, map_id, ids = _setup(db)
    sid = dm.post(
        f"/api/campaigns/{cid}/scenes", json={"name": "Ford", "map_id": map_id, "player_ids": [ids["wren"]]}
    ).json()["id"]
    mine = f"/api/campaigns/{cid}/as-player/{ids['wren']}"
    assert pl.get(f"{mine}/scenes").status_code == 200
    assert "battle-map" in [a["key"] for a in pl.get(f"{mine}/addons").json()]

    dm.patch(f"/api/campaigns/{cid}/addons/battle-map", json={"visible_to_players": False})
    assert dm.get(f"/api/scenes/{sid}").status_code == 200
    assert pl.get(f"{mine}/scenes").status_code == 404
    assert pl.get(f"{mine}/scenes/{sid}").status_code == 404
    assert "battle-map" not in [a["key"] for a in pl.get(f"{mine}/addons").json()]

    dm.patch(f"/api/campaigns/{cid}/addons/battle-map", json={"enabled": False})
    assert dm.get(f"/api/campaigns/{cid}/scenes").status_code == 404
    assert dm.get(f"/api/scenes/{sid}").status_code == 404
    assert dm.post(f"/api/campaigns/{cid}/scenes", json={"name": "Nope"}).status_code == 404
    # The rest of Combat still works with it off.
    assert dm.get(f"/api/campaigns/{cid}/encounters").status_code == 200

    # Switching it back on brings the scene back: nothing was deleted.
    dm.patch(f"/api/campaigns/{cid}/addons/battle-map", json={"enabled": True, "visible_to_players": True})
    assert dm.get(f"/api/scenes/{sid}").json()["name"] == "Ford"
    texts = [n["text"] for n in pl.get("/api/notifications").json()["items"]]
    assert texts.count("The DM enabled the Battle map add-on for you.") == 2  # once at setup, once now


def test_campaigns_with_scenes_keep_the_battle_map(db):
    from app.models import CampaignAddon, Scene
    from app.services import tabletop

    dm, pl, cid, map_id, ids = _setup(db)
    db.query(CampaignAddon).filter_by(campaign_id=cid, key="battle-map").delete()
    db.add(Scene(campaign_id=cid, name="Old", map_id=map_id, revealed=[], player_ids=[ids["wren"]]))
    db.commit()
    assert tabletop.switch_on_where_used(db) == 1
    a = db.query(CampaignAddon).filter_by(campaign_id=cid, key="battle-map").one()
    assert a.enabled and a.visible_to_players
    # Once there is a row (the DM may have switched it off), it is left alone.
    a.enabled = False
    db.commit()
    assert tabletop.switch_on_where_used(db) == 0
    assert not db.query(CampaignAddon).filter_by(campaign_id=cid, key="battle-map").one().enabled
