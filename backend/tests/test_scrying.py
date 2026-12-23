"""Scrying as an add-on: the DM's Scrying needs it switched on, and with "Enable for Players" each player can open a
read-only Teammates page that never carries another player's notes, backstory, coins, unshared items or faction
standing (conditions and concentration are shown: the owner's choice)."""

import pytest

from app.models import CampaignAddon, Membership, Player
from app.services import scrying
from tests.conftest import new_client, sign_in

SECRETS = ("Wren hides a map in her boot", "Raised by smugglers", "Only the DM knows this")


def _setup(db):
    dm, pl = new_client(), new_client()
    dm.__enter__()
    pl.__enter__()
    sign_in(dm, "dm@example.com")
    me = sign_in(pl, "tam@example.com")
    cid = dm.post("/api/campaigns", json={"name": "Fen Road"}).json()["id"]
    wren = dm.post(
        f"/api/campaigns/{cid}/players",
        json={
            "name": "Wren",
            "max_hp": 20,
            "notes": SECRETS[0],
            "backstory": SECRETS[1],
            "dm_notes": SECRETS[2],
            "attacks": [{"name": "Longbow", "ability": "dexterity", "notes": "my secret trick"}],
            "spells": [{"name": "Bless", "level": 1, "concentration": True}],
        },
    ).json()["id"]
    tam = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Tam", "max_hp": 12}).json()["id"]
    db.add(Membership(campaign_id=cid, user_id=me["id"], role="player", player_id=tam))
    db.commit()
    w = db.get(Player, wren)
    w.conditions, w.concentrating_on = ["poisoned"], "Bless"
    db.commit()
    inv = dm.get(f"/api/campaigns/{cid}/as-player/{wren}/sheet").json()["inventory"]["id"]
    for name in ("Silver Compass", "Love Letter"):
        dm.post(f"/api/campaigns/{cid}/items", json={"name": name, "container_id": inv})
    items = dm.get(f"/api/campaigns/{cid}/as-player/{wren}/sheet").json()["inventory"]["items"]
    compass = next(i for i in items if i["name"] == "Silver Compass")
    dm.post(f"/api/campaigns/{cid}/as-player/{wren}/items/{compass['id']}/share", json={"shared": True})
    dm.post(
        f"/api/campaigns/{cid}/money/transfer",
        json={"from_ref": "world", "to_ref": f"creature:{wren}", "amounts": {"gp": 77}},
    )
    return dm, pl, cid, wren, tam


def test_scrying_is_an_addon_for_the_dm(db):
    dm, pl, cid, wren, tam = _setup(db)
    keys = {a["key"]: a for a in dm.get(f"/api/campaigns/{cid}/addons").json()}
    assert "scrying" in keys and not keys["scrying"]["enabled"]  # a new campaign starts with it off
    url = f"/api/campaigns/{cid}/scrying/players/{tam}/notifications"
    assert dm.get(url).status_code == 404
    dm.patch(f"/api/campaigns/{cid}/addons/scrying", json={"enabled": True})
    assert dm.get(url).status_code == 200
    assert pl.get(url).status_code == 403  # still DM only


def test_teammates_need_enable_for_players(db):
    dm, pl, cid, wren, tam = _setup(db)
    base = f"/api/campaigns/{cid}/as-player/{tam}/teammates"
    assert pl.get(base).status_code == 404
    dm.patch(f"/api/campaigns/{cid}/addons/scrying", json={"enabled": True})
    assert pl.get(base).status_code == 404  # on for the DM only
    dm.patch(f"/api/campaigns/{cid}/addons/scrying", json={"visible_to_players": True})
    listed = pl.get(base).json()
    assert [t["name"] for t in listed] == ["Wren"]  # not themselves
    assert "scrying" in [a["key"] for a in pl.get(f"/api/campaigns/{cid}/as-player/{tam}/addons").json()]
    assert pl.get(f"{base}/{tam}").status_code == 404
    # A player can only scry from their own character.
    assert pl.get(f"/api/campaigns/{cid}/as-player/{wren}/teammates/{tam}").status_code == 403
    dm.patch(f"/api/campaigns/{cid}/addons/scrying", json={"enabled": False})
    assert pl.get(f"{base}/{wren}").status_code == 404


@pytest.mark.usefixtures("coming_soon_ready")
def test_teammate_view_never_carries_private_things(db):
    dm, pl, cid, wren, tam = _setup(db)
    dm.patch(f"/api/campaigns/{cid}/addons/scrying", json={"enabled": True, "visible_to_players": True})
    dm.patch(f"/api/campaigns/{cid}/addons/factions", json={"enabled": True, "visible_to_players": True})
    rank = {"title": "Lantern-bearer", "renown": 0, "requirements": "", "perks": ""}
    fac = dm.post(f"/api/campaigns/{cid}/factions", json={"name": "Lamplighters", "ranks": [rank]}).json()["id"]
    dm.post(f"/api/campaigns/{cid}/factions/{fac}/players/{wren}/status", json={"status": "member"})
    dm.post(f"/api/campaigns/{cid}/factions/{fac}/players/{wren}/renown", json={"change": 3, "reason": "Lit the road"})
    r = pl.get(f"/api/campaigns/{cid}/as-player/{tam}/teammates/{wren}")
    assert r.status_code == 200, r.text
    v = r.json()
    text = r.text
    for secret in (*SECRETS, "my secret trick", "Love Letter", "Lamplighters", "Lantern-bearer", "Lit the road"):
        assert secret not in text
    for key in (
        "notes",
        "backstory",
        "dm_notes",
        "notes_shared_with",
        "wallet",
        "inventory",
        "transactions",
        "player_name",
        "account_character_id",
        "portrait_file",
    ):
        assert key not in v
    assert "77" not in str(v.get("shared_items"))
    # What helps a teammate plan is there.
    assert v["conditions"] == ["poisoned"] and v["concentrating_on"] == "Bless"
    assert v["name"] == "Wren" and v["max_hp"] == 20 and v["current_hp"] == 20
    assert v["derived"]["passive_perception"] and "spell_slots" in v
    assert [s["name"] for s in v["spells"]] == ["Bless"]
    assert [a["name"] for a in v["attacks"]] == ["Longbow"] and "to_hit" in v["attacks"][0]
    assert [i["name"] for i in v["shared_items"]] == ["Silver Compass"]


def test_existing_campaigns_keep_scrying_once(db):
    dm, pl, cid, wren, tam = _setup(db)
    assert scrying.switch_on_for_existing(db) == 1
    row = db.query(CampaignAddon).filter_by(campaign_id=cid, key="scrying").one()
    assert row.enabled and not row.visible_to_players
    # Runs once: a campaign made afterwards starts with it off.
    cid2 = dm.post("/api/campaigns", json={"name": "Later"}).json()["id"]
    assert scrying.switch_on_for_existing(db) == 0
    assert db.query(CampaignAddon).filter_by(campaign_id=cid2, key="scrying").first() is None
