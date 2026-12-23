"""Bastion add-on. Original placeholder names only; the SRD has no Bastion rules, so nothing here is SRD content
except the Hirelings table's wages."""

import json

import pytest

from app.content import packs as content_packs
from app.models import CampaignPack, Membership, Player
from app.services import bastion_rules as R
from app.srd import catalog
from tests.conftest import new_client, sign_in


def test_hireling_wages_come_from_the_srd_table():
    rates = {h.service: h for h in catalog.hireling_rates()}
    assert (rates["Skilled hireling"].cost_cp, rates["Skilled hireling"].per) == (200, "day")
    assert (rates["Untrained hireling"].cost_cp, rates["Untrained hireling"].per) == (20, "day")
    assert rates["Messenger"].per == "mile"


@pytest.mark.usefixtures("coming_soon_ready")
def test_bastion_facilities_hirelings_events_and_player_view(db):
    dm, pl = new_client(), new_client()
    dm.__enter__()
    pl.__enter__()
    sign_in(dm, "dm@example.com")
    me = sign_in(pl, "wren@example.com")
    cid = dm.post("/api/campaigns", json={"name": "Fen Road"}).json()["id"]
    wren = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Wren"}).json()["id"]
    db.add(Membership(campaign_id=cid, user_id=me["id"], role="player", player_id=wren))
    db.get(Player, wren).level = 5
    db.commit()
    for key in ("bastion", "calendar"):
        dm.patch(f"/api/campaigns/{cid}/addons/{key}", json={"enabled": True, "visible_to_players": True})
    dm.put(f"/api/campaigns/{cid}/addons/calendar", json={"kind": "real", "year": 2030})

    view = dm.get(f"/api/campaigns/{cid}/addons/bastion").json()
    assert [w["cost_cp"] for w in view["suggested_wages"]] == [200, 20]
    assert view["today"].endswith("1 January 2030")

    b = dm.post(
        f"/api/campaigns/{cid}/bastions",
        json={"name": "Reedholt", "owner_id": wren, "dm_notes": "Built over a drowned shrine"},
    )
    assert b.status_code == 201, b.text
    base = f"/api/campaigns/{cid}/bastions/{b.json()['id']}"
    shop = dm.post(f"{base}/facilities", json={"kind": "special", "name": "Glassworks", "size": "Big"}).json()["id"]
    dm.post(f"{base}/facilities", json={"kind": "basic", "name": "Kitchen"})
    assert dm.post(f"{base}/facilities", json={"kind": "tower", "name": "?"}).status_code == 422
    r = dm.post(
        f"{base}/hirelings",
        json={
            "name": "Tamsin",
            "specialty": "Glassblower",
            "wage": {"amount": 2, "currency": "gp"},
            "facility_id": shop,
        },
    )
    assert r.status_code == 201, r.text
    dm.post(f"{base}/hirelings", json={"name": "Odo", "specialty": "Porter", "wage": {"amount": 2, "currency": "sp"}})
    assert dm.post(f"{base}/hirelings", json={"name": "X", "facility_id": 999999}).status_code == 422
    e = dm.post(f"{base}/events", json={"title": "A storm cracks the kiln"}).json()
    assert e["when"].endswith("1 January 2030")
    dm.post(f"{base}/events", json={"title": "A thief in the cellar", "secret": True})

    one = dm.get(f"/api/campaigns/{cid}/addons/bastion").json()["bastions"][0]
    assert [f["kind"] for f in one["facilities"]] == ["special", "basic"]
    assert one["facilities"][0]["staff"] == ["Tamsin"]
    assert one["wages_per_day_cp"] == 220
    assert dm.get(f"{base}/wages", params={"days": 7}).json()["total_cp"] == 1540

    # Hidden until shown; then no DM notes, no secret events.
    assert pl.get(f"/api/campaigns/{cid}/as-player/{wren}/addons/bastion").json()["bastions"] == []
    body = {"name": "Reedholt", "owner_id": wren, "dm_notes": "Built over a drowned shrine", "visible_to_players": True}
    assert dm.put(base, json=body).status_code == 200
    out = pl.get(f"/api/campaigns/{cid}/as-player/{wren}/addons/bastion")
    assert out.status_code == 200, out.text
    assert "Glassworks" in out.text and "storm" in out.text
    assert "drowned" not in out.text and "thief" not in out.text and "dm_notes" not in out.text
    assert pl.post(f"{base}/events", json={"title": "Party!"}).status_code == 403

    # Removing a facility leaves its staff unassigned.
    assert dm.delete(f"{base}/facilities/{shop}").status_code == 200
    hs = dm.get(f"/api/campaigns/{cid}/addons/bastion").json()["bastions"][0]["hirelings"]
    assert all(h["facility_id"] is None for h in hs)


@pytest.fixture
def pack_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(content_packs, "PACKS_DIR", tmp_path)
    catalog.reload_packs()
    yield tmp_path
    monkeypatch.undo()
    catalog.reload_packs()


def _campaign(db):
    dm = new_client()
    dm.__enter__()
    sign_in(dm, "dm@example.com")
    cid = dm.post("/api/campaigns", json={"name": "Fen Road"}).json()["id"]
    dm.patch(f"/api/campaigns/{cid}/addons/bastion", json={"enabled": True})
    ids = [dm.post(f"/api/campaigns/{cid}/players", json={"name": n}).json()["id"] for n in ("Ash", "Bryn")]
    return dm, cid, ids


def test_builtin_rules_are_valid_and_app_made():
    rules = R.builtin()
    assert rules["schema"] == "bastion-rules/1" and rules["name"] == "Dungeon Tablet house rules"
    assert R.slots_for(rules, 3) == 0 and R.slots_for(rules, 4) == 1 and R.slots_for(rules, 13) == 3
    assert R.event_for(rules, 13)["name"] == "Raiders at the gate"
    assert R.whole_bastion_order(rules)["key"] == "hold"
    with pytest.raises(R.RulesError):
        R.check({**rules, "build": [{"size": "huge", "cost": 1, "days": 1}]})
    with pytest.raises(R.RulesError):
        R.check({**rules, "special_slots": [{"level": 9, "slots": 2}, {"level": 5, "slots": 1}]})


@pytest.mark.usefixtures("coming_soon_ready")
def test_owners_slots_purchase_orders_and_turns(db):
    dm, cid, (ash, bryn) = _campaign(db)
    db.get(Player, ash).level, db.get(Player, bryn).level = 3, 8
    db.commit()
    b = dm.post(f"/api/campaigns/{cid}/bastions", json={"name": "Reedholt", "owner_ids": [ash]}).json()["id"]
    base = f"/api/campaigns/{cid}/bastions/{b}"
    view = lambda: dm.get(f"/api/campaigns/{cid}/addons/bastion").json()  # noqa: E731
    one = view()["bastions"][0]
    assert one["slots"] == {"top_level": 3, "slots": 0, "used": 0, "next": {"level": 4, "slots": 1}}
    r = dm.post(f"{base}/specials", json={"name": "Herb beds"})
    assert r.status_code == 409 and "level 4 gives 1" in r.text

    # A second, higher-level owner raises the cap: the highest owner's level counts.
    assert dm.put(base, json={"name": "Reedholt", "owner_ids": [ash, bryn]}).status_code == 200
    one = view()["bastions"][0]
    assert one["owner_name"] == "Ash, Bryn" and one["slots"]["slots"] == 2
    assert dm.post(f"{base}/specials", json={"name": "Counting house"}).status_code == 201
    assert dm.post(f"{base}/specials", json={"name": "Counting house"}).status_code == 409  # not repeatable
    assert dm.post(f"{base}/specials", json={"name": "Envoys' hall"}).status_code == 409  # level 16
    assert dm.post(f"{base}/facilities", json={"kind": "special", "name": "Owlery"}).status_code == 201
    r = dm.post(f"{base}/facilities", json={"kind": "special", "name": "Bell tower"})
    assert r.status_code == 409  # both slots used
    one = view()["bastions"][0]
    counting = next(f for f in one["facilities"] if f["catalog"] == "Counting house")
    assert counting["staff"] == ["Counting house hireling 1", "Counting house hireling 2"]

    # Purchase menu: the free starting facility, then a paid one from the party fund.
    menu = view()["rules"]["menu"]
    assert [(m["key"], m["cost"], m["days"]) for m in menu][0] == ("snug", 400, 15)
    assert one["free_left"] == [{"key": "spacious", "name": "Spacious"}]
    r = dm.post(f"{base}/buy", json={"name": "Great hall", "size_key": "spacious", "free": True})
    assert r.status_code == 201 and r.json()["state"] == "ready"
    assert dm.post(f"{base}/buy", json={"name": "Cellar", "size_key": "spacious", "free": True}).status_code == 422
    r = dm.post(f"{base}/buy", json={"name": "Cellar", "size_key": "snug"})
    assert r.status_code == 422 and "Can't pay" in r.text
    dm.post(
        f"/api/campaigns/{cid}/money/transfer",
        json={"from_ref": "world", "to_ref": f"creature:{bryn}", "amounts": {"gp": 2000}},
    )
    r = dm.post(f"{base}/buy", json={"name": "Cellar", "size_key": "snug", "pay_from": bryn})
    assert r.status_code == 201, r.text
    assert r.json() == {"id": r.json()["id"], "state": "building", "build_days_left": 15}
    cellar = r.json()["id"]
    assert dm.post(f"{base}/facilities/{cellar}/enlarge", json={"pay_from": bryn}).status_code == 422  # building

    # Orders: only the facility's own orders, with one of their options.
    url = f"{base}/facilities/{counting['id']}/order"
    assert dm.put(url, json={"order_key": "muster"}).status_code == 422
    assert dm.put(url, json={"order_key": "barter"}).status_code == 422
    assert dm.put(url, json={"order_key": "barter", "option": "Trade run", "note": "rope"}).json()["days"] == 10

    # Turn 1: the order finishes (10 days), the cellar has 5 days left. Turn 2: held, with an event.
    t = dm.post(f"{base}/turn", json={}).json()
    assert t["turn"] == 1 and any("finished: Barter: Trade run (rope)" in x for x in t["lines"])
    assert "Cellar: 5 days of building left." in t["lines"]
    assert dm.put(url, json={"order_key": "barter", "option": "Trade run"}).status_code == 200
    # The event roll is asked for first; looking it up changes nothing.
    ask = dm.post(f"{base}/turn/event", json={}).json()
    assert ask["result"] is None and (ask["next"]["die"], ask["next"]["low"], ask["next"]["high"]) == ("d20", 1, 20)
    got = dm.post(f"{base}/turn/event", json={"rolls": [{"key": ask["next"]["key"], "value": 16}]}).json()
    assert got["result"]["event"]["name"] == "A windfall" and got["rolls"][0]["outcome"] == "A windfall"
    bad = dm.post(f"{base}/turn/event", json={"rolls": [{"key": ask["next"]["key"], "value": 21}]})
    assert bad.status_code == 422
    t = dm.post(f"{base}/turn", json={"hold": True, "event_roll": 16}).json()
    assert t["event"]["name"] == "A windfall" and "Cellar is built." in t["lines"]
    one = view()["bastions"][0]
    assert next(f for f in one["facilities"] if f["id"] == counting["id"])["order_days_left"] == 10  # held
    titles = [e["title"] for e in one["events"]]
    assert "Turn 2 event: A windfall" in titles and "Bastion turn 1" in titles
    assert dm.post(f"{base}/turn", json={"event_roll": 99}).status_code == 422

    # Enlarging a ready basic facility charges and builds.
    r = dm.post(f"{base}/facilities/{cellar}/enlarge", json={"pay_from": bryn})
    assert r.status_code == 200 and r.json()["state"] == "building"


@pytest.mark.usefixtures("coming_soon_ready")
def test_dm_limits_and_pack_rules_as_defaults(db, pack_dir):
    dm, cid, (ash, _) = _campaign(db)
    db.get(Player, ash).level = 5
    db.commit()
    rules_url = f"/api/campaigns/{cid}/addons/bastion/rules"
    view = lambda: dm.get(f"/api/campaigns/{cid}/addons/bastion").json()  # noqa: E731
    assert view()["rules"]["kind"] == "builtin"

    # A pack the campaign uses supplies the defaults (original placeholder rules here).
    custom = R.builtin() | {
        "name": "Lantern rules",
        "turn_days": 7,
        "special_slots": [{"level": 5, "slots": 2}],
        "build": [{"size": "snug", "cost": 50, "days": 3}],
    }
    pack = {"name": "Lantern Pack", "bastion_rules": [{"name": "Lantern rules", "rules": custom}]}
    (pack_dir / "lantern.json").write_text(json.dumps(pack))
    catalog.reload_packs()
    key = next(iter(catalog.packs().sources))
    assert view()["rules"]["kind"] == "builtin"  # not used by this campaign yet
    db.add(CampaignPack(campaign_id=cid, pack_key=key))
    db.commit()
    r = view()["rules"]
    assert (r["kind"], r["turn_days"], r["source"]) == ("pack", 7, "Lantern rules (from Lantern Pack)")
    assert [m["key"] for m in r["menu"]] == ["snug"]

    # The DM sets their own limits on top; reset goes back to the pack's.
    assert dm.patch(rules_url, json={"turn_days": 14, "special_slots": [{"level": 1, "slots": 3}]}).status_code == 200
    r = view()["rules"]
    assert (r["kind"], r["turn_days"]) == ("custom", 14) and r["source"].startswith("Your limits, based on Lantern")
    assert dm.patch(rules_url, json={"starting_basic": ["vast"]}).status_code == 422
    assert dm.delete(rules_url).status_code == 200
    assert view()["rules"]["kind"] == "pack"

    # Choosing pack rules explicitly also works.
    assert dm.put(f"{rules_url}/from-pack", json={"pack": key, "index": 0}).status_code == 200
    assert view()["rules"]["kind"] == "custom"
