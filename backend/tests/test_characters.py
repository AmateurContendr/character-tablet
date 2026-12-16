"""Account characters (Home › Characters): copy into compatible campaigns, save progress back."""

from app.db import SessionLocal
from app.models import Membership, User
from tests.conftest import new_client, sign_in
from tests.test_compendium import pack_dir  # noqa: F401  (fixture)

PACK = {"name": "Frame", "spells": [{"name": "Glimmer", "level": 0}]}


def _join(cid: int, email: str) -> None:
    with SessionLocal() as db:
        uid = db.query(User).filter_by(email=email).one().id
        db.add(Membership(campaign_id=cid, user_id=uid, role="player"))
        db.commit()


def test_character_lifecycle(db, pack_dir):  # noqa: F811
    dm, me = new_client(), new_client()
    sign_in(dm, "dm2@example.com")
    sign_in(me, "me@example.com")
    assert me.post("/api/compendium/packs", json=PACK).status_code == 201
    spell = me.get("/api/compendium/spells", params={"q": "Glimmer"}).json()[0]["key"]
    r = me.post(
        "/api/characters",
        json={
            "data": {
                "name": "Wren",
                "level": 3,
                "class_key": "srd-2024_wizard",
                "max_hp": 14,
                "spells": [{"srd_key": spell, "name": "Glimmer", "level": 0}],
            }
        },
    )
    assert r.status_code == 201, r.text
    ch = r.json()
    assert [p["key"] for p in ch["required_packs"]] == ["pack-frame"] and ch["required_packs"][0]["detected"]

    # The DM's campaign doesn't run on the pack: not compatible.
    plain = dm.post("/api/campaigns", json={"name": "Plain"}).json()["id"]
    _join(plain, "me@example.com")
    row = next(c for c in me.get(f"/api/characters/{ch['id']}").json()["campaigns"] if c["id"] == plain)
    assert not row["compatible"] and row["missing"] == ["Frame"]
    assert me.post(f"/api/characters/{ch['id']}/bring", json={"campaign_id": plain}).status_code == 422

    # My own campaign uses it: bringing it in makes a copy I play there... as DM it joins the party.
    mine = me.post("/api/campaigns", json={"name": "Mine", "packs": ["pack-frame"]}).json()["id"]
    r = me.post(f"/api/characters/{ch['id']}/bring", json={"campaign_id": mine})
    assert r.status_code == 201, r.text
    pid = r.json()["id"]
    assert r.json()["level"] == 3 and r.json()["current_hp"] == 14

    # The copy levels up in the campaign; the account character doesn't change until it is saved back.
    assert me.patch(f"/api/players/{pid}", json={"level": 4}).status_code == 200
    assert me.get(f"/api/characters/{ch['id']}").json()["data"]["level"] == 3
    r = me.post(f"/api/characters/{ch['id']}/save-back", json={"player_id": pid})
    assert r.status_code == 200 and r.json()["data"]["level"] == 4
    assert [c["player_id"] for c in r.json()["copies"]] == [pid]

    # Nobody else sees or changes it.
    assert dm.get(f"/api/characters/{ch['id']}").status_code == 404
    assert dm.post(f"/api/characters/{ch['id']}/save-back", json={"player_id": pid}).status_code == 404
    assert me.delete(f"/api/characters/{ch['id']}").status_code == 204
    assert me.get("/api/characters").json() == []


def test_player_brings_a_character_as_their_own(db, pack_dir):  # noqa: F811
    dm, me = new_client(), new_client()
    sign_in(dm, "dm3@example.com")
    sign_in(me, "me3@example.com")
    cid = dm.post("/api/campaigns", json={"name": "Table"}).json()["id"]
    _join(cid, "me3@example.com")
    premade = dm.get("/api/premades").json()[0]["id"]
    r = me.post("/api/characters/from-premade", json={"premade_id": premade, "name": "Ash"})
    assert r.status_code == 201, r.text
    ch = r.json()
    r = me.post(f"/api/characters/{ch['id']}/bring", json={"campaign_id": cid})
    assert r.status_code == 201, r.text
    first = r.json()["id"]
    assert me.post(f"/api/characters/{ch['id']}/bring", json={"campaign_id": cid}).status_code == 409
    second = me.post(f"/api/characters/{ch['id']}/bring", json={"campaign_id": cid, "replace": True}).json()["id"]
    assert first != second
    camp = next(c for c in me.get("/api/campaigns").json() if c["id"] == cid)
    assert camp["player_id"] == second


def test_account_characters_travel_in_export_my_data(db):
    me = new_client()
    sign_in(me, "me4@example.com")
    me.post("/api/characters", json={"data": {"name": "Moss", "level": 2}})
    blob = me.get("/api/account/export").content
    me.delete(f"/api/characters/{me.get('/api/characters').json()[0]['id']}")
    r = me.post("/api/account/import-file", files={"file": ("me.tabletbackup", blob, "x")})
    assert r.status_code == 201, r.text
    assert [(c["name"], c["data"]["level"]) for c in me.get("/api/characters").json()] == [("Moss", 2)]
