"""Add-ons: the Add-ons page, the shard tracker and item commissions. Every pack and menu here is generated in the
test: plain coloured squares and invented item names only."""

import io
import json
import zipfile

import pytest

from tests.conftest import new_client, sign_in
from tests.test_mappacks import png

TRACKER = "shard-tracker"
COMMISSION = "item-commission"


def tracker_zip(n: int = 3, with_manifest: bool = False, sizes=None) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("README.md", "Test tracker.")
        zf.writestr("Complete-Preview.png", png(8, 12))
        zf.writestr("aligned/Base.png", png(8, 12))
        for i in range(1, n + 1):
            w, h = (sizes or {}).get(i, (8, 12))
            zf.writestr(f"aligned/Piece-{i:02}.png", png(w, h, (i * 40, 10, 10)))
            zf.writestr(f"trimmed/Piece-{i:02}.png", png(3, 3))
        if with_manifest:
            zf.writestr(
                "aligned/manifest.json",
                json.dumps(
                    {
                        "schema": "tracker-pack/1",
                        "title": "The Lantern of Seven Panes",
                        "base": "Base.png",
                        "pieces": [{"id": f"p{i}", "label": f"Pane {i}", "file": f"Piece-{i:02}.png"} for i in (1, 2)],
                    }
                ),
            )
    return buf.getvalue()


MENU = {
    "schema": "commission-menu/1",
    "title": "The Copper Kettle Workshop",
    "currency": "gp",
    "rules": ["One charm per item."],
    "rarities": ["Plain", "Fancy", "Grand"],
    "steps": [
        {
            "key": "base",
            "title": "Choose item",
            "required": True,
            "options": [
                {
                    "id": "ladle",
                    "name": "Ladle",
                    "group": "Tools",
                    "cost": 2,
                    "days": 1,
                    "tags": ["tool", "metal"],
                    "item_type": "gear",
                },
                {
                    "id": "scarf",
                    "name": "Scarf",
                    "group": "Clothes",
                    "cost": 3,
                    "days": 1,
                    "tags": ["cloth"],
                    "item_type": "gear",
                },
            ],
        },
        {
            "key": "material",
            "title": "Material",
            "options": [
                {"id": "tin", "name": "Tin", "cost": 0},
                {
                    "id": "brass",
                    "name": "Polished brass",
                    "cost": 15,
                    "days": 2,
                    "requires_any": ["metal"],
                    "restriction": "Metal items only",
                },
            ],
        },
        {
            "key": "charm",
            "title": "Charm",
            "options": [
                {
                    "id": "warm",
                    "name": "Ever-warm",
                    "cost": 50,
                    "days": 3,
                    "rarity": "Fancy",
                    "effect": "Stays pleasantly warm.",
                    "attunement": True,
                },
            ],
        },
        {
            "key": "polish",
            "title": "Polish",
            "options": [{"id": "shine", "name": "Shine", "cost": 10.5, "days": 1, "rarity_bonus": 1}],
        },
    ],
}


def menu_bytes(**over) -> bytes:
    return json.dumps({**MENU, **over}).encode()


def unlock(dm, cid, addons=(TRACKER, COMMISSION)):
    """The shard tracker and item commissions come with a content pack: run the campaign on a small test pack."""
    r = dm.post("/api/compendium/packs", json={"name": "Unlock test pack", "addons": list(addons)})
    assert r.status_code == 201, r.text
    key = "pack-unlock-test-pack"
    assert dm.put(f"/api/campaigns/{cid}/packs", json={"packs": [key]}).status_code == 200
    return key


@pytest.fixture()
def party(client, seeded, db, pack_dir):
    from app.models import Player

    brisa = db.query(Player).filter_by(campaign_id=seeded.id, name="Brisa Tamsworth").one()
    client.post(
        f"/api/campaigns/{seeded.id}/members",
        json={"email": "brisa@example.com", "role": "player", "player_id": brisa.id},
    )
    unlock(client, seeded.id)
    player = new_client()
    sign_in(player, "brisa@example.com")
    return client, player, seeded.id, brisa.id


def enable(dm, cid, key, players=True):
    r = dm.patch(f"/api/campaigns/{cid}/addons/{key}", json={"enabled": True, "visible_to_players": players})
    assert r.status_code == 200, r.text
    return r.json()


def test_coming_soon_addons_are_listed_but_off(party, db):
    """Coming soon add-ons can't be switched on, and are off in campaigns that already used them; what the campaign
    had is kept for when they come back."""
    from app.models import Bastion, CampaignAddon
    from app.services import addons

    dm, player, cid, pid = party
    soon = addons.COMING_SOON
    assert soon == {
        "bastion",
        "battle-map",
        "currency",
        "downtime",
        "factions",
        COMMISSION,
        "relationships",
        "scroll-scribe",
        "sending-stones",
        "sessions",
        "travel",
    }
    for key in soon:
        row = CampaignAddon(campaign_id=cid, key=key, enabled=True, visible_to_players=True, settings={"title": "Ours"})
        db.add(row)
    db.add(Bastion(campaign_id=cid, name="Gullwatch", visible_to_players=True))
    db.commit()
    listed = {a["key"]: a for a in dm.get(f"/api/campaigns/{cid}/addons").json()}
    # Item commissions is listed too, though no pack here unlocks it.
    assert {k for k, a in listed.items() if a["coming_soon"]} == soon
    assert not any(listed[k]["enabled"] or listed[k]["visible_to_players"] for k in soon)
    mine = f"/api/campaigns/{cid}/as-player/{pid}"
    assert not {a["key"] for a in player.get(f"{mine}/addons").json()} & soon
    for key in soon - {"battle-map"}:
        assert dm.get(f"/api/campaigns/{cid}/addons/{key}").status_code == 404, key
        if listed[key]["for_players"]:
            assert player.get(f"{mine}/addons/{key}").status_code == 404, key
    assert dm.get(f"/api/campaigns/{cid}/scenes").status_code == 404
    assert player.get(f"{mine}/scenes").status_code == 404
    assert dm.get(f"/api/campaigns/{cid}/summary").json()["bastions"] is None
    r = dm.post(f"/api/campaigns/{cid}/currencies", json={"name": "Reed", "abbreviation": "rd", "value_in_copper": 5})
    assert r.status_code == 409 and "coming soon" in r.json()["detail"]
    for key in soon:
        r = dm.patch(f"/api/campaigns/{cid}/addons/{key}", json={"enabled": True})
        assert r.status_code == 409 and "coming soon" in r.json()["detail"]
        row = db.query(CampaignAddon).filter_by(campaign_id=cid, key=key).one()
        db.refresh(row)
        assert row.enabled and row.visible_to_players and row.settings == {"title": "Ours"}


def test_addons_page_and_player_menu(party, db):
    from app.models import CampaignAddon
    from app.services import addons, exporter

    dm, player, cid, pid = party
    listed = dm.get(f"/api/campaigns/{cid}/addons").json()
    assert {a["key"] for a in listed} == {
        TRACKER,
        COMMISSION,
        "vault",
        "loot-drops",
        "scroll-scribe",
        "shop",
        "calendar",
        "travel",
        "factions",
        "relationships",
        "bastion",
        "sending-stones",
        "battle-map",
        "scrying",
        "currency",
        "sessions",
        "downtime",
        "dice-roller",
        "random-encounters",
    }
    assert {a["key"]: a["category"] for a in listed} == {
        "random-encounters": "DM Tools",
        "sessions": "Scheduling",
        "downtime": "Time",
        "dice-roller": "DM Tools",
        "vault": "DM Tools",
        "shard-tracker": "Notes & Trackers",
        "loot-drops": "World & Exploration",
        "scroll-scribe": "Items",
        "shop": "World & Exploration",
        "calendar": "Time",
        "travel": "World & Exploration",
        "factions": "World & Exploration",
        "relationships": "Notes & Trackers",
        "bastion": "World & Exploration",
        "scrying": "DM Tools",
        "battle-map": "World & Exploration",
        "currency": "World & Exploration",
        "item-commission": "Items",
        "sending-stones": "Items",
    }
    assert {a["key"] for a in listed if a["enabled"]} == {"vault"}
    assert next(a["name"] for a in listed if a["key"] == "random-encounters") == "Encounters"
    # Legacy saved settings cannot disable core Combat.
    old = addons.get_addon(db, cid, "combat")
    if old is None:
        old = CampaignAddon(campaign_id=cid, key="combat", settings={})
        db.add(old)
    old.enabled = old.visible_to_players = False
    db.commit()
    assert dm.patch(f"/api/campaigns/{cid}/addons/combat", json={"enabled": False}).status_code == 404
    assert player.get(f"/api/campaigns/{cid}/as-player/{pid}/addons").json() == []
    assert player.get(f"/api/campaigns/{cid}/as-player/{pid}/combat").status_code == 200
    old.enabled = old.visible_to_players = True
    db.commit()
    assert "combat" not in {a["key"] for a in exporter._addons(db, cid)}
    assert player.get(f"/api/campaigns/{cid}/as-player/{pid}/addons").json() == []
    # Players can't switch add-ons on.
    assert player.patch(f"/api/campaigns/{cid}/addons/{TRACKER}", json={"enabled": True}).status_code == 403
    out = enable(dm, cid, TRACKER, players=False)
    assert out["category"] == "Notes & Trackers"
    assert out["enabled"] and out["ready"]  # the built-in obelisk needs no upload
    assert not out["visible_to_players"]  # new add-ons start off for players
    assert player.get(f"/api/campaigns/{cid}/as-player/{pid}/addons").json() == []
    # "Enable for Players": it shows up for them and they are told.
    dm.patch(f"/api/campaigns/{cid}/addons/{TRACKER}", json={"visible_to_players": True})
    items = player.get("/api/notifications").json()["items"]
    told = [n for n in items if "enabled the Shard tracker add-on" in n["text"]]
    assert len(told) == 1 and told[0]["link"].endswith(f"/p/{pid}/addons/{TRACKER}")
    dm.patch(f"/api/campaigns/{cid}/addons/{TRACKER}", json={"title": "Shard tracker"})  # no change: no new note
    assert len(player.get("/api/notifications").json()["items"]) == len(items)
    assert [a["key"] for a in player.get(f"/api/campaigns/{cid}/as-player/{pid}/addons").json()] == [TRACKER]
    dm.patch(f"/api/campaigns/{cid}/addons/{TRACKER}", json={"visible_to_players": False})
    assert player.get(f"/api/campaigns/{cid}/as-player/{pid}/addons").json() == []
    assert player.get(f"/api/campaigns/{cid}/as-player/{pid}/addons/{TRACKER}").status_code == 404
    assert dm.patch(f"/api/campaigns/{cid}/addons/nope", json={"enabled": True}).status_code == 404


@pytest.mark.usefixtures("coming_soon_ready")
def test_pack_only_addons_need_a_pack(client, seeded, pack_dir):
    cid = seeded.id
    keys = {a["key"] for a in client.get(f"/api/campaigns/{cid}/addons").json()}
    assert TRACKER not in keys and COMMISSION not in keys and "shop" in keys
    r = client.patch(f"/api/campaigns/{cid}/addons/{TRACKER}", json={"enabled": True})
    assert r.status_code == 409 and "content pack" in r.text
    unlock(client, cid, addons=(TRACKER,))
    listed = {a["key"]: a for a in client.get(f"/api/campaigns/{cid}/addons").json()}
    assert TRACKER in listed and not listed[TRACKER]["locked"] and COMMISSION not in listed
    enable(client, cid, TRACKER)
    # Off the pack again: the campaign keeps what is switched on, and may switch it off but not on again.
    client.put(f"/api/campaigns/{cid}/packs", json={"packs": []})
    listed = {a["key"]: a for a in client.get(f"/api/campaigns/{cid}/addons").json()}
    assert listed[TRACKER]["enabled"] and listed[TRACKER]["locked"]
    client.patch(f"/api/campaigns/{cid}/addons/{TRACKER}", json={"enabled": False})
    assert TRACKER not in {a["key"] for a in client.get(f"/api/campaigns/{cid}/addons").json()}
    assert client.patch(f"/api/campaigns/{cid}/addons/{TRACKER}", json={"enabled": True}).status_code == 409


def _places(dm, cid):
    return {p["label"]: p["container_id"] for p in dm.get(f"/api/campaigns/{cid}/addons/{TRACKER}").json()["places"]}


def test_shard_tracker_shards_are_items(party, db):
    from app.models import Item, Transaction

    dm, player, cid, pid = party
    enable(dm, cid, TRACKER)
    url = f"/api/campaigns/{cid}/addons/{TRACKER}"
    t = dm.get(url).json()
    assert t["builtin"] and t["total"] == 7 and t["weight_range"] == [20, 40]
    assert all(p["weight"] == 30 for p in t["pieces"])  # until the DM sets each one
    places = _places(dm, cid)
    brisa_inv = places["Brisa Tamsworth"]
    assert "Vault" not in places and "Party fund" not in places
    assert all(p["where"]["label"] == "Vault" and not p["found"] for p in t["pieces"])
    vault_id = t["pieces"][0]["where"]["container_id"]
    assert db.query(Item).filter_by(campaign_id=cid, container_id=vault_id, type="shard").count() == 7
    # Found needs a place to put it.
    assert dm.put(f"{url}/pieces/Shard-02", json={"found": True}).status_code == 422
    assert dm.put(f"{url}/pieces/Shard-02/weight", json={"weight": 41}).status_code == 422
    assert dm.put(f"{url}/pieces/Shard-02/weight", json={"weight": 34.5}).status_code == 200
    r = dm.put(f"{url}/pieces/Shard-02", json={"found": True, "container_id": brisa_inv})
    assert r.status_code == 200, r.text
    shard = next(p for p in r.json()["pieces"] if p["id"] == "Shard-02")
    assert shard["found"] and shard["where"]["label"] == "Brisa Tamsworth: Inventory" and shard["weight"] == 34.5
    it = db.get(Item, shard["item_id"])
    assert it.container_id == brisa_inv and it.weight == 34.5 and it.type == "shard"
    assert db.query(Transaction).filter_by(item_id=it.id, reason="Shard found").count() == 1

    pv = f"/api/campaigns/{cid}/as-player/{pid}/addons/{TRACKER}"
    seen = player.get(pv).json()
    assert [p["found"] for p in seen["pieces"]][:3] == [False, True, False]
    assert seen["pieces"][1]["where"]["label"] == "Brisa Tamsworth: Inventory"
    assert "weight" not in seen["pieces"][0] and "item_id" not in json.dumps(seen)
    assert player.get(seen["pieces"][1]["image_url"]).status_code == 200
    assert player.get(f"{pv}/images/Shard-01").status_code == 404
    texts = [n["text"] for n in player.get("/api/notifications").json()["items"]]
    assert any("recovered Shard 02 (1 of 7)" in x for x in texts)

    # Weight changes reach the item; moving the shard moves the item.
    dm.put(f"{url}/pieces/Shard-02/weight", json={"weight": 22})
    db.expire_all()
    assert db.get(Item, it.id).weight == 22
    from app.services import money

    fund = money.party_fund(db, cid).id
    for box in (fund, vault_id):
        assert dm.put(f"{url}/pieces/Shard-02", json={"found": True, "container_id": box}).status_code == 422
    db.expire_all()
    assert db.get(Item, it.id).container_id == brisa_inv

    # The item leaving play (sold, deleted...) means the party no longer has the shard.
    assert dm.delete(f"/api/items/{it.id}").status_code == 204
    assert dm.get(url).json()["found_count"] == 0
    assert player.get(f"{pv}/images/Shard-02").status_code == 404

    # Found again, then lost: the same item returns to the Vault.
    r = dm.put(f"{url}/pieces/Shard-05", json={"found": True, "container_id": brisa_inv}).json()
    iid = next(p for p in r["pieces"] if p["id"] == "Shard-05")["item_id"]
    dm.put(f"{url}/pieces/Shard-05", json={"found": False})
    db.expire_all()
    assert db.get(Item, iid).container_id == vault_id and dm.get(url).json()["found_count"] == 0
    # Players can't change pieces; there is no upload any more.
    assert player.put(f"{url}/pieces/Shard-01", json={"found": True, "container_id": brisa_inv}).status_code == 403
    assert dm.post(f"{url}/pack", files={"file": ("t.zip", tracker_zip(3))}).status_code in (404, 405)
    # No path tricks through the built-in folder.
    from app.services import addons

    assert addons.image_file("builtin:../../models.py") is None
    assert dm.get(f"{url}/images/not-a-shard").status_code == 404


def test_tracker_pack_reader():
    """Tracker packs still come inside content packs (.tabletpack trackers); the reader checks them."""
    from fastapi import HTTPException

    from app.services import addons

    t = addons.read_tracker_pack(tracker_zip(3))
    assert [p[0] for p in t["pieces"]] == ["Piece-01", "Piece-02", "Piece-03"] and t["base"] is not None
    t = addons.read_tracker_pack(tracker_zip(3, with_manifest=True))
    assert t["title"] == "The Lantern of Seven Panes"
    assert [(p[0], p[1]) for p in t["pieces"]] == [("p1", "Pane 1"), ("p2", "Pane 2")]
    with pytest.raises(HTTPException) as e:
        addons.read_tracker_pack(tracker_zip(2, sizes={2: (9, 12)}))
    assert "same size" in str(e.value.detail)
    with pytest.raises(HTTPException):
        addons.read_tracker_pack(b"not a zip")


@pytest.mark.usefixtures("coming_soon_ready")
def test_commission_player_request_approve_charge_and_name(party, db):
    dm, player, cid, pid = party
    enable(dm, cid, COMMISSION)
    pv = f"/api/campaigns/{cid}/as-player/{pid}"
    built_in = player.get(f"{pv}/addons/{COMMISSION}").json()
    assert built_in["builtin_menu"] and built_in["menu"]["title"] == "The Spell Forge"
    r = dm.put(f"/api/campaigns/{cid}/addons/{COMMISSION}/menu", files={"file": ("m.json", menu_bytes())})
    assert r.status_code == 200, r.text

    picks = {"base": ["ladle"], "material": ["brass"], "charm": ["warm"], "polish": ["shine"]}
    q = player.post(f"{pv}/addons/{COMMISSION}/quote", json={"picks": picks}).json()
    assert q["total_cost"] == 77.5 and q["total_cp"] == 7750 and q["total_days"] == 7
    assert q["rarity"] == "Grand" and q["requires_attunement"] is True
    # Restrictions bind players; the DM gets a warning instead.
    bad = {"base": ["scarf"], "material": ["brass"]}
    r = player.post(f"{pv}/addons/{COMMISSION}/quote", json={"picks": bad})
    assert r.status_code == 422 and "Metal items only" in r.text
    assert dm.post(f"/api/campaigns/{cid}/addons/{COMMISSION}/quote", json={"picks": bad}).json()["warnings"]
    assert player.post(f"{pv}/addons/{COMMISSION}/quote", json={"picks": {"material": ["tin"]}}).status_code == 422

    # Give Brisa enough coins, then order.
    dm.post(
        f"/api/campaigns/{cid}/money/transfer",
        json={"from_ref": "world", "to_ref": f"creature:{pid}", "amounts": {"gp": 100}},
    )
    from app.services import money

    before = money.balances(db, cid, f"creature:{pid}")
    r = player.post(f"{pv}/commissions", json={"picks": picks, "note": "Engrave a kettle on it."})
    assert r.status_code == 201 and r.json()["status"] == "pending"
    coid = r.json()["id"]
    # Can't name it before approval.
    assert player.post(f"{pv}/commissions/{coid}/complete", json={"name": "Kettle Ladle"}).status_code == 409
    dm_view = dm.get(f"/api/campaigns/{cid}/addons/{COMMISSION}").json()
    assert dm_view["commissions"][0]["requested_by"] == "Brisa Tamsworth"
    dm_texts = [n["text"] for n in dm.get("/api/notifications").json()["items"]]
    assert any("asked for an item commission (Ladle)" in x for x in dm_texts)

    r = dm.post(f"/api/campaigns/{cid}/commissions/{coid}/approve", json={"charge": True})
    assert r.status_code == 200 and r.json()["charged"] is True
    db.expire_all()
    after = money.balances(db, cid, f"creature:{pid}")
    value = {"gp": 100, "sp": 10, "cp": 1, "ep": 50, "pp": 1000}
    spent = sum(n * value.get(a, 0) for a, n in before.items()) - sum(n * value.get(a, 0) for a, n in after.items())
    assert spent == 7750

    r = player.post(f"{pv}/commissions/{coid}/complete", json={"name": "Kettle Ladle"})
    assert r.status_code == 200, r.text
    from app.models import Item

    item = db.get(Item, r.json()["item_id"])
    assert item.name == "Kettle Ladle" and item.value_cp == 7750 and item.rarity == "Grand"
    assert item.requires_attunement and "Stays pleasantly warm." in item.magic_properties
    assert "Engrave a kettle" in item.description
    inv = player.get(f"{pv}/sheet").json()
    assert "Kettle Ladle" in json.dumps(inv)
    mine = player.get(f"{pv}/addons/{COMMISSION}").json()["commissions"]
    assert mine[0]["status"] == "completed" and mine[0]["item_name"] == "Kettle Ladle"


@pytest.mark.usefixtures("coming_soon_ready")
def test_commission_reject_cancel_and_dm_orders(party):
    dm, player, cid, pid = party
    enable(dm, cid, COMMISSION)
    dm.put(f"/api/campaigns/{cid}/addons/{COMMISSION}/menu", files={"file": ("m.json", menu_bytes())})
    pv = f"/api/campaigns/{cid}/as-player/{pid}"
    c1 = player.post(f"{pv}/commissions", json={"picks": {"base": ["scarf"]}}).json()["id"]
    c2 = player.post(f"{pv}/commissions", json={"picks": {"base": ["ladle"]}}).json()["id"]
    r = dm.post(f"/api/campaigns/{cid}/commissions/{c1}/reject", json={"dm_note": "The workshop is closed."})
    assert r.json()["status"] == "rejected"
    texts = [n["text"] for n in player.get("/api/notifications").json()["items"]]
    assert any("turned down" in x and "closed" in x for x in texts)
    assert player.post(f"{pv}/commissions/{c2}/cancel").json()["status"] == "cancelled"
    assert dm.post(f"/api/campaigns/{cid}/commissions/{c2}/approve", json={}).status_code == 409
    # Players can't approve.
    assert player.post(f"/api/campaigns/{cid}/commissions/{c1}/approve", json={}).status_code == 403

    # A DM commission for the player: approved at once, not charged, breaking a restriction is allowed.
    r = dm.post(
        f"/api/campaigns/{cid}/commissions",
        json={"picks": {"base": ["scarf"], "material": ["brass"]}, "for_player_id": pid},
    )
    assert r.status_code == 201 and r.json()["status"] == "approved"
    r = dm.post(f"/api/campaigns/{cid}/commissions/{r.json()['id']}/complete", json={"name": "Brass-thread Scarf"})
    assert r.status_code == 200
    # A DM commission for the party lands in the party fund.
    r = dm.post(f"/api/campaigns/{cid}/commissions", json={"picks": {"base": ["ladle"]}})
    assert (
        dm.post(f"/api/campaigns/{cid}/commissions/{r.json()['id']}/complete", json={"name": "Spare Ladle"}).status_code
        == 200
    )


@pytest.mark.usefixtures("coming_soon_ready")
def test_bad_menus(party):
    dm, _, cid, _ = party
    enable(dm, cid, COMMISSION)
    url = f"/api/campaigns/{cid}/addons/{COMMISSION}/menu"
    assert dm.put(url, files={"file": ("m.json", b"{nope")}).status_code == 422
    assert dm.put(url, files={"file": ("m.json", menu_bytes(schema="other/1"))}).status_code == 422
    assert dm.put(url, files={"file": ("m.json", menu_bytes(currency="zz"))}).status_code == 422


@pytest.mark.usefixtures("coming_soon_ready")
def test_dm_edits_the_menu(party):
    dm, player, cid, pid = party
    enable(dm, cid, COMMISSION)
    m = f"/api/campaigns/{cid}/addons/{COMMISSION}/menu"
    # It starts with the built-in menu; a blank one needs that removed first, and the built-in can come back.
    assert dm.post(f"{m}/blank").status_code == 409
    assert dm.delete(m).status_code == 204
    assert dm.get(f"/api/campaigns/{cid}/addons/{COMMISSION}").json()["menu"] is None
    assert dm.post(f"{m}/builtin").json()["title"] == "The Spell Forge"
    dm.delete(m)
    r = dm.post(f"{m}/blank")
    assert r.status_code == 200 and r.json()["steps"][0]["key"] == "base"
    assert dm.post(f"{m}/blank").status_code == 409
    dm.patch(m, json={"title": "Tinker's Bench", "rules": ["Be nice. ", ""], "rarities": ["Plain", "Fancy"]})
    r = dm.post(f"{m}/steps/base/options", json={"name": "Teapot", "cost": 4, "days": 1, "tags": [" Metal ", "metal"]})
    opt = r.json()["steps"][0]["options"][0]
    assert opt["id"] == "teapot" and opt["tags"] == ["metal"]
    r = dm.post(f"{m}/steps", json={"title": "Charm"})
    charm = r.json()["steps"][1]["key"]
    dm.post(
        f"{m}/steps/{charm}/options",
        json={"name": "Whistling", "cost": 6, "rarity": "Fancy", "requires_any": ["metal"]},
    )
    r = dm.put(f"{m}/steps/base/options/teapot", json={"name": "Big teapot", "cost": 5, "days": 2, "tags": ["metal"]})
    assert r.json()["steps"][0]["options"][0] == {**r.json()["steps"][0]["options"][0], "name": "Big teapot", "cost": 5}
    q = player.post(
        f"/api/campaigns/{cid}/as-player/{pid}/addons/{COMMISSION}/quote",
        json={"picks": {"base": ["teapot"], charm: ["whistling"]}},
    ).json()
    assert q["total_cost"] == 11 and q["rarity"] == "Fancy"
    # Players can't edit; the base step can't go; removing an option and a step works.
    assert player.post(f"{m}/steps/base/options", json={"name": "X"}).status_code == 403
    assert dm.delete(f"{m}/steps/base").status_code == 422
    assert dm.delete(f"{m}/steps/{charm}/options/nope").status_code == 404
    assert dm.delete(f"{m}/steps/{charm}/options/whistling").status_code == 200
    r = dm.delete(f"{m}/steps/{charm}")
    assert [s["key"] for s in r.json()["steps"]] == ["base"]
    assert dm.patch(m, json={"currency": "zz"}).status_code == 422
    d = dm.get(f"{m}/download")
    assert d.headers["content-disposition"].endswith('"tinker-s-bench.json"') and d.json()["title"] == "Tinker's Bench"


@pytest.mark.usefixtures("coming_soon_ready")
def test_builtin_menu_orders_and_edits(party):
    dm, player, cid, pid = party
    enable(dm, cid, COMMISSION)
    pv = f"/api/campaigns/{cid}/as-player/{pid}/addons/{COMMISSION}"
    menu = player.get(pv).json()["menu"]
    assert [s["key"] for s in menu["steps"]] == ["base", "material", "enchantment", "improvement", "detailing"]
    q = player.post(f"{pv}/quote", json={"picks": {"base": ["longsword"], "enchantment": ["weapon-flaming"]}}).json()
    assert q["total_cost"] == 315 and q["total_days"] == 3
    # Armor enchantments don't fit a sword.
    r = player.post(f"{pv}/quote", json={"picks": {"base": ["longsword"], "enchantment": ["armor-fearless"]}})
    assert r.status_code == 422
    # Editing the built-in menu makes the campaign's own copy.
    m = f"/api/campaigns/{cid}/addons/{COMMISSION}/menu"
    dm.put(f"{m}/steps/base/options/longsword", json={"name": "Longsword", "cost": 20, "days": 1, "tags": ["weapon"]})
    view = dm.get(f"/api/campaigns/{cid}/addons/{COMMISSION}").json()
    assert not view["builtin_menu"]
    assert next(o for o in view["menu"]["steps"][0]["options"] if o["id"] == "longsword")["cost"] == 20
    from app.services import addons

    assert next(o for o in addons.builtin_menu()["steps"][0]["options"] if o["id"] == "longsword")["cost"] == 15


def test_shard_tracker_reenable_preserves_player_items(party, db):
    from app.models import CampaignAddon, Item

    dm, _, cid, _ = party
    enable(dm, cid, TRACKER)
    url = f"/api/campaigns/{cid}/addons/{TRACKER}"
    t = dm.get(url).json()
    vault = t["pieces"][0]["where"]["container_id"]
    box = _places(dm, cid)["Brisa Tamsworth"]
    row = dm.put(f"{url}/pieces/Shard-02", json={"found": True, "container_id": box, "weight": 37}).json()["pieces"][1]
    iid = row["item_id"]
    assert dm.patch(url, json={"enabled": False}).status_code == 200
    db.expire_all()
    assert db.query(Item).filter_by(campaign_id=cid, container_id=vault, type="shard").count() == 0
    assert db.get(Item, iid).container_id == box
    # An imported or legacy tracker can have items without saved links.
    a = db.query(CampaignAddon).filter_by(campaign_id=cid, key=TRACKER).one()
    a.settings = {**a.settings, "shards": {}}
    db.commit()
    enable(dm, cid, TRACKER)
    t = dm.get(url).json()
    assert t["found_count"] == 1 and t["pieces"][1]["item_id"] == iid and t["pieces"][1]["weight"] == 37
    assert db.query(Item).filter_by(campaign_id=cid, type="shard").count() == 7
    assert dm.patch(url, json={"enabled": True}).status_code == 200
    assert db.query(Item).filter_by(campaign_id=cid, type="shard").count() == 7


def test_scrambled_tracker_hides_the_count(party):
    dm, player, cid, pid = party
    enable(dm, cid, TRACKER)
    url = f"/api/campaigns/{cid}/addons/{TRACKER}"
    box = _places(dm, cid)["Brisa Tamsworth"]
    for i in ("Shard-02", "Shard-06"):
        dm.put(f"{url}/pieces/{i}", json={"found": True, "container_id": box})
    assert dm.put(f"{url}/scrambled", json={"scrambled": True}).json()["scrambled"] is True
    pv = f"/api/campaigns/{cid}/as-player/{pid}/addons/{TRACKER}"
    seen = player.get(pv).json()
    assert seen["scrambled"] and seen["total"] is None and seen["base_url"] is None
    assert [p["label"] for p in seen["pieces"]] == ["Shard 1", "Shard 2"]
    text = json.dumps(seen)
    assert "Shard-02" not in text and "Shard-06" not in text and "7" not in str(seen["total"])
    assert player.get(seen["pieces"][1]["image_url"]).status_code == 200
    assert player.get(f"{pv}/images/Shard-02").status_code == 404
    assert player.get(f"{pv}/images/base").status_code == 404
    dm.put(f"{url}/pieces/Shard-03", json={"found": True, "container_id": box})
    texts = [n["text"] for n in player.get("/api/notifications").json()["items"]]
    assert any("recovered a shard (3 found)" in x for x in texts)
    # Unscrambled again: the whole picture.
    dm.put(f"{url}/scrambled", json={"scrambled": False})
    seen = player.get(pv).json()
    assert seen["total"] == 7 and seen["base_url"]


def test_account_pack_controls(party):
    dm, player, cid, _ = party
    url = "/api/compendium/installations"
    key = "pack-unlock-test-pack"
    target = f"{url}/{key}"
    row = next(i for i in dm.get(url).json() if i["key"] == key)
    assert row["bytes"] > 0 and row["installed_at"] and row["types"] == ["Add-ons"]
    assert player.patch(target, json={"disabled": True}).status_code == 404
    for disabled in (True, False, True):
        assert dm.patch(target, json={"disabled": disabled}).status_code == 204
        status = dm.get("/api/compendium/packs").json()["packs"]
        row = next(p for p in status if p["key"] == key)
        # Still on the account either way; switched off, new campaigns can't pick it.
        assert row["installed"] is True and row["disabled"] is disabled
        campaign_pack = next(p for p in dm.get(f"/api/campaigns/{cid}/packs").json()["packs"] if p["key"] == key)
        assert campaign_pack["installed"] is True and campaign_pack["disabled"] is disabled
    assert dm.delete(f"/api/compendium/packs/{key}").status_code == 204
    assert key not in {i["key"] for i in dm.get(url).json()}
    assert TRACKER in {a["key"] for a in dm.get(f"/api/campaigns/{cid}/addons").json()}
