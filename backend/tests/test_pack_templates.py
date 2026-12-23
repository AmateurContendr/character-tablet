"""Packs built on other packs, campaign templates, pack places, the coins a campaign uses, and the Currency add-on.
Every pack here is invented for the test."""

import io
import json
import zipfile

import pytest

from tests.conftest import new_client, sign_in

BASE = {
    "name": "Old Kingdom",
    "description": "Invented setting pack",
    "coins": ["pp", "gp", "ep", "sp", "cp"],
    "calendars": [
        {
            "name": "Reckoning of Lamps",
            "months": [{"name": "Ember", "days": 30}, {"name": "Thaw", "days": 31}],
            "default_year": 900,
            "year_label": "AL",
        }
    ],
}
ADVENTURE = {
    "name": "Broken Spire",
    "description": "Invented adventure pack",
    "includes": ["Old Kingdom"],
    "addons": ["shard-tracker", "item-commission", "combat"],
    "locations": [
        {"name": "Millbrook", "details": "A market village.", "population": "Village", "revealed": True},
        {"name": "The Tallow Inn", "parent": "Millbrook", "details": "Warm beds."},
        {"name": "Glass Caverns", "dm_notes": "The spire's base."},
    ],
    "templates": [
        {
            "name": "Broken Spire campaign",
            "description": "Start the adventure.",
            "addons": [
                {"key": "shard-tracker", "visible_to_players": True},
                {"key": "shop"},
                {"key": "calendar"},
                {"key": "combat"},  # accepted for legacy packs; no new add-on row
            ],
            "calendar": "Reckoning of Lamps",
        }
    ],
}


def _zip(files: dict[str, bytes | str]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for k, v in files.items():
            zf.writestr(k, v)
    return buf.getvalue()


def bundle() -> bytes:
    inner = _zip({"pack.json": json.dumps(BASE)})
    return _zip({"pack.json": json.dumps(ADVENTURE), "includes/old-kingdom.tabletpack": inner})


def upload(client, data: bytes, name: str = "spire.tabletpack"):
    return client.post("/api/account/import-file", files={"file": (name, data, "application/octet-stream")})


def active(client, cid):
    return [c["abbreviation"] for c in client.get(f"/api/campaigns/{cid}/currencies").json() if c["active"]]


def test_a_pack_built_on_another_needs_it(client, pack_dir):
    r = client.post("/api/compendium/packs", json=ADVENTURE)
    assert r.status_code == 422 and "Old Kingdom" in r.text
    r = upload(client, _zip({"pack.json": json.dumps(ADVENTURE)}))
    assert r.status_code == 422 and "Old Kingdom" in r.text
    assert client.get("/api/compendium/packs").json()["packs"] == []
    # With the base pack already on the account, the adventure installs on its own.
    assert client.post("/api/compendium/packs", json=BASE).status_code == 201
    assert client.post("/api/compendium/packs", json=ADVENTURE).status_code == 201


def test_one_file_installs_both_and_a_template_sets_the_campaign_up(client, pack_dir):
    r = upload(client, bundle())
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["pack"]["name"] == "Broken Spire" and [p["name"] for p in body["included"]] == ["Old Kingdom"]
    packs = {p["key"]: p for p in client.get("/api/compendium/packs").json()["packs"]}
    assert set(packs) == {"pack-old-kingdom", "pack-broken-spire"} and all(p["installed"] for p in packs.values())
    spire = packs["pack-broken-spire"]
    assert spire["includes"] == ["pack-old-kingdom"] and spire["counts"]["locations"] == 3
    tkey = spire["templates"][0]["key"]
    assert tkey == "pack-broken-spire:0"

    c = client.post("/api/campaigns", json={"name": "Spire night", "template": tkey})
    assert c.status_code == 201, c.text
    cid = c.json()["id"]
    used = {p["key"] for p in client.get(f"/api/campaigns/{cid}/packs").json()["packs"] if p["used"]}
    assert used == {"pack-old-kingdom", "pack-broken-spire"}  # the included pack comes along
    addons = {a["key"]: a for a in client.get(f"/api/campaigns/{cid}/addons").json()}
    assert "combat" not in addons
    assert addons["shard-tracker"]["enabled"] and addons["shard-tracker"]["visible_to_players"]
    assert addons["shop"]["enabled"] and not addons["shop"]["visible_to_players"]
    assert addons["calendar"]["enabled"] and not addons["currency"]["enabled"]
    assert "item-commission" in addons and not addons["item-commission"]["enabled"]  # unlocked, not switched on
    cal = client.get(f"/api/campaigns/{cid}/addons/calendar").json()
    assert cal["calendar"]["name"] == "Reckoning of Lamps" and cal["today"]["year"] == 900
    assert active(client, cid) == ["cp", "sp", "ep", "gp", "pp"]  # the base pack's coins
    locs = {loc["name"]: loc for loc in client.get(f"/api/campaigns/{cid}/locations").json()}
    assert set(locs) == {"Millbrook", "The Tallow Inn", "Glass Caverns"}
    assert locs["The Tallow Inn"]["parent_id"] == locs["Millbrook"]["id"] and locs["Millbrook"]["revealed"]
    # Adding the places again skips the ones already there.
    assert client.post(f"/api/campaigns/{cid}/packs/pack-broken-spire/locations").json() == {"added": 0}

    # Downloading the pack carries the pack it is built on inside it.
    f = client.get("/api/compendium/packs/pack-broken-spire/file")
    assert "includes/old-kingdom.tabletpack" in zipfile.ZipFile(io.BytesIO(f.content)).namelist()


def test_coins_a_new_campaign_uses(client, pack_dir):
    plain = client.post("/api/campaigns", json={"name": "Plain"}).json()["id"]
    assert active(client, plain) == ["cp", "sp", "gp", "pp"]
    client.post("/api/compendium/packs", json=BASE)
    on_base = client.post("/api/campaigns", json={"name": "Old", "packs": ["pack-old-kingdom"]}).json()["id"]
    assert active(client, on_base) == ["cp", "sp", "ep", "gp", "pp"]
    # A template of someone else's pack can't be used.
    with new_client() as other:
        sign_in(other, "other@example.com")
        client.post("/api/compendium/packs", json=ADVENTURE)
        r = other.post("/api/campaigns", json={"name": "X", "template": "pack-broken-spire:0"})
        assert r.status_code == 422
        assert other.post("/api/campaigns", json={"name": "X", "template": "pack-nope:0"}).status_code == 404


def _gold_only(db, cid):
    from app.models import Currency

    for c in db.query(Currency).filter_by(campaign_id=cid):
        c.active = c.abbreviation == "gp"
    db.commit()


def test_electrum_comes_only_from_a_pack_and_held_coins_stay(client, db, pack_dir, monkeypatch):
    from app.models import Currency
    from app.services import addons, templates

    def ep_on(cid):
        db.query(Currency).filter_by(campaign_id=cid, abbreviation="ep").one().active = True
        db.commit()

    old = client.post("/api/campaigns", json={"name": "Gold"}).json()["id"]
    _gold_only(db, old)
    db.add(Currency(campaign_id=old, name="Guild token", abbreviation="tok", value_in_copper=50, standard=False))
    db.commit()
    # Electrum from before, once with nobody holding any and once with some in the party fund.
    unused = client.post("/api/campaigns", json={"name": "Unused"}).json()["id"]
    holds = client.post("/api/campaigns", json={"name": "Holds"}).json()["id"]
    ep_on(unused)
    ep_on(holds)
    ref = f"container:{client.get(f'/api/campaigns/{holds}').json()['party_fund']['id']}"
    r = client.post(
        f"/api/campaigns/{holds}/money/transfer", json={"from_ref": "world", "to_ref": ref, "amounts": {"ep": 7}}
    )
    assert r.status_code == 200, r.text
    assert templates.settle_all_coins(db) == 2
    assert active(client, old) == ["cp", "sp", "tok", "gp", "pp"]
    assert active(client, unused) == ["cp", "sp", "gp", "pp"]
    assert active(client, holds) == ["cp", "sp", "ep", "gp", "pp"]
    assert client.get(f"/api/campaigns/{holds}/holders/{ref}").json()["coins"] == {"ep": 7}
    assert templates.settle_all_coins(db) == 0
    # Adding a pack that has electrum to a campaign brings it in; taking the pack away takes it out.
    client.post("/api/compendium/packs", json=BASE)
    assert client.put(f"/api/campaigns/{unused}/packs", json={"packs": ["pack-old-kingdom"]}).status_code == 200
    assert active(client, unused) == ["cp", "sp", "ep", "gp", "pp"]
    assert templates.settle_all_coins(db) == 0
    assert client.put(f"/api/campaigns/{unused}/packs", json={"packs": []}).status_code == 200
    assert active(client, unused) == ["cp", "sp", "gp", "pp"]
    # An imported campaign has electrum only if someone in it holds some.
    camp = {"campaign": {"name": "File"}, "players": [{"name": "Wren", "coins": {"gp": 3}}]}
    plain = client.post("/api/campaigns/import", json=camp).json()
    assert active(client, plain["id"]) == ["cp", "sp", "gp", "pp"]
    camp["players"][0]["coins"]["ep"] = 4
    rich = client.post("/api/campaigns/import", json=camp).json()
    assert active(client, rich["id"]) == ["cp", "sp", "ep", "gp", "pp"]
    # The coins can't be edited for now, not even renamed; nor can custom currencies.
    for c in client.get(f"/api/campaigns/{old}/currencies").json():
        assert client.patch(f"/api/currencies/{c['id']}", json={"name": "Shiny"}).status_code == 409
        assert client.patch(f"/api/currencies/{c['id']}", json={"active": False}).status_code == 409
        assert client.delete(f"/api/currencies/{c['id']}").status_code == 409
    # Once the Currency add-on is back, a DM's own choice of coins is left alone.
    monkeypatch.setattr(addons, "COMING_SOON", set())
    _gold_only(db, old)
    assert templates.settle_all_coins(db) == 0


def test_gold_only_keeps_small_change_exactly(client, db):
    cid = client.post("/api/campaigns", json={"name": "Gold"}).json()["id"]
    _gold_only(db, cid)
    fund = client.get(f"/api/campaigns/{cid}").json()["party_fund"]["id"]
    ref = f"container:{fund}"
    r = client.post(
        f"/api/campaigns/{cid}/money/transfer", json={"from_ref": "world", "to_ref": ref, "amounts": {"gp": 2.55}}
    )
    assert r.status_code == 200, r.text
    coins = client.get(f"/api/campaigns/{cid}/holders/{ref}").json()["coins"]
    assert coins == {"gp": 2, "sp": 5, "cp": 5}  # shown as 2.55 gp
    r = client.post(
        f"/api/campaigns/{cid}/money/transfer", json={"from_ref": ref, "to_ref": "world", "amounts": {"gp": 0.5}}
    )
    assert r.status_code == 200, r.text
    coins = client.get(f"/api/campaigns/{cid}/holders/{ref}").json()["coins"]
    assert sum(n * v for n, v in ((coins.get("gp", 0), 100), (coins.get("sp", 0), 10), (coins.get("cp", 0), 1))) == 205
    assert "pp" not in coins and "ep" not in coins  # change is never made in coins the campaign doesn't use
    bad = {"from_ref": "world", "to_ref": ref, "amounts": {"gp": 0.001}}
    assert client.post(f"/api/campaigns/{cid}/money/transfer", json=bad).status_code == 409


@pytest.mark.usefixtures("coming_soon_ready")
def test_currency_addon(client, seeded):
    cid = seeded.id
    from app.models import Player

    url = f"/api/campaigns/{cid}/addons/currency"
    assert client.get(url).status_code == 404
    client.patch(f"/api/campaigns/{cid}/addons/currency", json={"enabled": True, "visible_to_players": True})
    r = client.post(
        f"/api/campaigns/{cid}/currencies",
        json={"name": "Moon shell", "abbreviation": "ms", "rate": 2.5, "rate_coin": "gp", "convertible": True},
    )
    assert r.status_code == 201, r.text
    assert r.json()["value_in_copper"] == 250
    bad = {"name": "Grain", "abbreviation": "gr", "rate": 0.25, "rate_coin": "cp"}
    assert client.post(f"/api/campaigns/{cid}/currencies", json=bad).status_code == 422
    view = {c["abbreviation"]: c for c in client.get(url).json()["currencies"]}
    assert view["ms"]["in_gp"] == "2.5" and view["sp"]["in_gp"] == "0.1"
    rows = {
        x["abbreviation"]: x
        for x in client.get(f"{url}/convert", params={"amount": 3, "from_abbr": "ms"}).json()["rows"]
    }
    assert rows["gp"]["amount"] == "7.5" and rows["gp"]["whole"] == 7 and rows["gp"]["leftover_cp"] == "50"
    # Switch a coin off; at least one standard coin stays on.
    cur = {c["abbreviation"]: c for c in client.get(f"/api/campaigns/{cid}/currencies").json()}
    assert client.patch(f"/api/currencies/{cur['ep']['id']}", json={"active": False}).json()["active"] is False
    for a in ("pp", "sp", "cp"):
        client.patch(f"/api/currencies/{cur[a]['id']}", json={"active": False})
    assert client.patch(f"/api/currencies/{cur['gp']['id']}", json={"active": False}).status_code == 409
    # Players see the coins in use and the converter.
    from app.db import SessionLocal

    with SessionLocal() as db:
        brisa = db.query(Player).filter_by(campaign_id=cid, name="Brisa Tamsworth").one().id
    client.post(
        f"/api/campaigns/{cid}/members", json={"email": "brisa@example.com", "role": "player", "player_id": brisa}
    )
    with new_client() as pl:
        sign_in(pl, "brisa@example.com")
        seen = pl.get(f"/api/campaigns/{cid}/as-player/{brisa}/addons/currency").json()
        shown = [c["abbreviation"] for c in seen["currencies"]]
        assert "ms" in shown and "gp" in shown and not {"pp", "ep", "sp", "cp"} & set(shown)
        r = pl.get(
            f"/api/campaigns/{cid}/as-player/{brisa}/addons/currency/convert", params={"amount": 1, "from_abbr": "gp"}
        )
        rows = [x["abbreviation"] for x in r.json()["rows"]]
        assert "ms" in rows and "sp" not in rows


def test_campaign_file_switches_add_ons_on_and_uses_the_shared_packs(client, pack_dir):
    """A group's campaign file holds only their game: it names the shared packs and the add-ons it had on."""
    assert upload(client, bundle()).status_code == 201
    camp = {
        "campaign": {"name": "Our run"},
        "uses_packs": ["Broken Spire", "Old Kingdom"],
        "addons": [
            {"key": "shard-tracker", "visible_to_players": True},
            {"key": "shop"},
            {"key": "no-such-add-on"},
        ],
    }
    r = client.post("/api/account/import-file", files={"file": ("ours.campaign.json", json.dumps(camp).encode())})
    assert r.status_code == 201, r.text
    cid = r.json()["campaigns"][0]["id"]
    used = {p["key"] for p in client.get(f"/api/campaigns/{cid}/packs").json()["packs"] if p["used"]}
    assert used == {"pack-old-kingdom", "pack-broken-spire"}
    on = {a["key"]: a for a in client.get(f"/api/campaigns/{cid}/addons").json() if a["enabled"]}
    assert on["shard-tracker"]["visible_to_players"] and not on["shop"]["visible_to_players"]
    # Exported again, the add-ons go with it.
    out = client.get(f"/api/campaigns/{cid}/export").json()
    keys = {a["key"] for a in out["addons"]}
    assert {"shard-tracker", "shop"} <= keys and "calendar" not in keys
    # Without the pack that unlocks it, a pack-only add-on stays off.
    camp["uses_packs"] = []
    r = client.post("/api/account/import-file", files={"file": ("ours.campaign.json", json.dumps(camp).encode())})
    cid = r.json()["campaigns"][0]["id"]
    on = {a["key"] for a in client.get(f"/api/campaigns/{cid}/addons").json() if a["enabled"]}
    assert "shop" in on and "shard-tracker" not in on
