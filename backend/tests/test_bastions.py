"""Bastion add-on. Original placeholder names only; the SRD has no Bastion rules, so nothing here is SRD content
except the Hirelings table's wages."""

from app.models import Membership
from app.srd import catalog
from tests.conftest import new_client, sign_in


def test_hireling_wages_come_from_the_srd_table():
    rates = {h.service: h for h in catalog.hireling_rates()}
    assert (rates["Skilled hireling"].cost_cp, rates["Skilled hireling"].per) == (200, "day")
    assert (rates["Untrained hireling"].cost_cp, rates["Untrained hireling"].per) == (20, "day")
    assert rates["Messenger"].per == "mile"


def test_bastion_facilities_hirelings_events_and_player_view(db):
    dm, pl = new_client(), new_client()
    dm.__enter__()
    pl.__enter__()
    sign_in(dm, "dm@example.com")
    me = sign_in(pl, "wren@example.com")
    cid = dm.post("/api/campaigns", json={"name": "Fen Road"}).json()["id"]
    wren = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Wren"}).json()["id"]
    db.add(Membership(campaign_id=cid, user_id=me["id"], role="player", player_id=wren))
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
    shop = dm.post(f"{base}/facilities", json={"kind": "special", "name": "Glassworks", "size": "Roomy"}).json()["id"]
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
