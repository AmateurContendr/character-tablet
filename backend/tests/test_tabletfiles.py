"""Dungeon Tablet files (.tablet, .tabletbackup, .tabletpack) and the one Import. Everything here is original
placeholder content made in the test."""

import io
import json
import zipfile

import pytest

from app.content import packs as content_packs
from app.srd import catalog
from tests.conftest import new_client, sign_in
from tests.test_addons import MENU, enable, tracker_zip
from tests.test_mappacks import manifest, pack, png


@pytest.fixture
def pack_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(content_packs, "PACKS_DIR", tmp_path)
    catalog.reload_packs()
    yield tmp_path
    monkeypatch.undo()
    catalog.reload_packs()


def zipped(files: dict[str, bytes | str]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, data in files.items():
            zf.writestr(name, data)
    return buf.getvalue()


def import_file(c, data: bytes, name: str = "file.tablet"):
    return c.post("/api/account/import-file", files={"file": (name, data, "application/octet-stream")})


PACK_JSON = {
    "format": "dungeon-tablet-pack/1",
    "name": "Lantern Coast",
    "description": "Original test pack",
    "addons": ["item-commission"],
    "items": [{"name": "Tide Lantern", "type": "Wondrous Item", "picture": "pictures/lantern.png"}],
    "creatures": [{"name": "Gull Warden", "hit_points": 9, "portrait": "portraits/warden.png"}],
    "maps": [{"name": "The Lantern Coast", "folder": "maps/coast/"}],
    "trackers": [{"name": "Seven Panes", "folder": "trackers/panes/"}],
    "factions": [
        {
            "name": "The Lamplighters",
            "ranks": [{"title": "Wick", "renown": 0}, {"title": "Flame", "renown": 5}],
            "enemy_names": ["The Dark Tide"],
        },
        {"name": "The Dark Tide"},
    ],
    "commission_menus": [{"name": "Kettle Workshop", "menu": MENU}],
}


def tabletpack(over: dict | None = None, skip: tuple[str, ...] = ()) -> bytes:
    files: dict[str, bytes | str] = {"pack.json": json.dumps({**PACK_JSON, **(over or {})})}
    files["pictures/lantern.png"] = png(6, 6)
    files["portraits/warden.png"] = png(5, 7)
    files["maps/coast/manifest.json"] = json.dumps(manifest())
    files["maps/coast/vale.png"] = png(40, 20)
    files["maps/coast/vale-labeled.png"] = png(20, 10)
    with zipfile.ZipFile(io.BytesIO(tracker_zip(3))) as tz:
        for info in tz.infolist():
            files["trackers/panes/" + info.filename] = tz.read(info)
    return zipped({k: v for k, v in files.items() if k not in skip})


def test_campaign_tablet_file_round_trip_with_maps(client):
    cid = client.post("/api/campaigns", json={"name": "Thistle Vale"}).json()["id"]
    assert client.post(
        f"/api/campaigns/{cid}/maps/import", files={"file": ("p.zip", pack(), "application/zip")}
    ).is_success
    r = client.get(f"/api/campaigns/{cid}/file")
    assert r.status_code == 200
    assert 'filename="thistle-vale.tablet"' in r.headers["content-disposition"]
    names = zipfile.ZipFile(io.BytesIO(r.content)).namelist()
    assert "tablet.json" in names and "campaign.json" in names
    assert any(n.startswith("maps/01-thistle-vale/") and n.endswith("manifest.json") for n in names)

    res = import_file(client, r.content)
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["kind"] == "campaign" and body["campaigns"][0]["name"] == "Thistle Vale"
    new_id = body["campaigns"][0]["id"]
    maps = client.get(f"/api/campaigns/{new_id}/maps").json()
    assert [m["name"] for m in maps] == ["Thistle Vale"]

    # The older campaign JSON file still imports through the same Import.
    old = json.dumps(client.get(f"/api/campaigns/{cid}/export").json()).encode()
    assert import_file(client, old, "x.campaign.json").json()["kind"] == "campaign"
    # A player of nothing can't download someone else's campaign file.
    with new_client() as other:
        sign_in(other, "other@example.com")
        assert other.get(f"/api/campaigns/{cid}/file").status_code in (403, 404)



def test_content_campaign_import_records_provenance(client):
    original = client.post("/api/campaigns", json={"name": "Original Table"}).json()
    assert original["imported_at"] is None
    cid = original["id"]
    archive = client.get(f"/api/campaigns/{cid}/file").content
    r = client.post("/api/account/import-campaign", files={"file": ("campaign.tablet", archive, "application/zip")})
    assert r.status_code == 201, r.text
    imported = r.json()
    assert imported["id"] != cid and imported["imported_at"]
    rows = {c["id"]: c for c in client.get("/api/campaigns").json()}
    assert rows[cid]["imported_at"] is None
    assert rows[imported["id"]]["imported_at"].removesuffix("+00:00") == imported["imported_at"].removesuffix("+00:00")
    assert rows[imported["id"]]["role"] == "dm"
    assert client.get(f"/api/campaigns/{imported['id']}/file").status_code == 200

    # Older campaign JSON is also tracked; a pack selected in the campaign-only picker is refused.
    raw = json.dumps({"campaign": {"name": "Imported JSON"}}).encode()
    r = client.post("/api/account/import-campaign", files={"file": ("legacy.json", raw, "application/json")})
    assert r.status_code == 201 and r.json()["imported_at"]
    pack_file = json.dumps({"name": "Not a campaign"}).encode()
    r = client.post("/api/account/import-campaign", files={"file": ("pack.json", pack_file, "application/json")})
    assert r.status_code == 422

    with new_client() as other:
        sign_in(other, "outsider@example.com")
        assert not other.get("/api/campaigns").json()
        assert other.get(f"/api/campaigns/{imported['id']}/file").status_code in (403, 404)

def test_campaign_file_carries_character_pictures(client):
    cid = client.post("/api/campaigns", json={"name": "Reed Ford"}).json()["id"]
    pid = client.post(f"/api/campaigns/{cid}/players", json={"name": "Ossa Wren"}).json()["id"]
    client.post(f"/api/campaigns/{cid}/players", json={"name": "No Picture"})
    picture = png(9, 9)
    assert client.post(f"/api/players/{pid}/portrait", files={"file": ("me.png", picture, "image/png")}).is_success
    data = client.get(f"/api/campaigns/{cid}/file").content
    z = zipfile.ZipFile(io.BytesIO(data))
    players = {p["name"]: p for p in json.loads(z.read("campaign.json"))["players"]}
    assert players["Ossa Wren"]["portrait"] == "portraits/01-ossa-wren.png"
    assert "portrait" not in players["No Picture"]
    assert z.read("portraits/01-ossa-wren.png") == picture

    res = import_file(client, data)
    assert res.status_code == 201, res.text
    new_id = res.json()["campaigns"][0]["id"]
    rows = {p["name"]: p for p in client.get(f"/api/campaigns/{new_id}/players").json()}
    assert client.get(f"/api/players/{rows['Ossa Wren']['id']}/portrait").content == picture
    assert client.get(f"/api/players/{rows['No Picture']['id']}/portrait").status_code == 404

    # A picture the file names but doesn't hold, or that isn't a picture, refuses the whole file.
    files = {n: z.read(n) for n in z.namelist()}
    missing = zipped({k: v for k, v in files.items() if not k.startswith("portraits/")})
    assert "missing" in import_file(client, missing).json()["detail"]
    assert import_file(client, zipped({**files, "portraits/01-ossa-wren.png": b"hello"})).status_code == 415
    camp = json.loads(files["campaign.json"])
    camp["players"][0]["portrait"] = "../campaign.json"
    assert import_file(client, zipped({**files, "campaign.json": json.dumps(camp)})).status_code == 422


def test_backup_file_name_and_import(client):
    client.post("/api/campaigns", json={"name": "Moss Hollow"})
    r = client.get("/api/account/export")
    assert r.headers["content-disposition"].endswith('.tabletbackup"')
    with new_client() as fresh:
        sign_in(fresh, "fresh@example.com")
        res = import_file(fresh, r.content, "mine.tabletbackup")
        assert res.status_code == 201, res.text
        assert res.json()["kind"] == "backup"
        assert [c["name"] for c in res.json()["campaigns"]] == ["Moss Hollow"]
        assert res.json()["campaigns"][0]["imported_at"]


@pytest.mark.usefixtures("coming_soon_ready")
def test_tabletpack_import_and_everything_it_adds(client, pack_dir):
    cid = client.post("/api/campaigns", json={"name": "Coast Campaign"}).json()["id"]
    res = import_file(client, tabletpack(), "coast.tabletpack")
    assert res.status_code == 201, res.text
    entry = res.json()["pack"]
    key = entry["key"]
    assert entry["counts"]["maps"] == 1 and entry["counts"]["factions"] == 2
    assert entry["counts"]["trackers"] == 1 and entry["counts"]["commission_menus"] == 1
    assert (pack_dir / "lantern-coast.files" / "maps" / "coast.zip").is_file()

    # Pictures are served from the pack.
    item = client.get(f"/api/compendium/items/{key}_tide-lantern").json()
    assert item["picture"] == f"/api/compendium/packs/{key}/files/pictures/lantern.png"
    pic = client.get(item["picture"])
    assert pic.status_code == 200 and pic.headers["content-type"] == "image/png"
    assert client.get(f"/api/compendium/packs/{key}/files/pack.json").status_code == 404
    assert client.get(f"/api/compendium/packs/{key}/files/..%2Flantern-coast.json").status_code == 404

    # A map from the pack, with its pins.
    m = client.post(f"/api/campaigns/{cid}/maps/from-pack", json={"pack": key, "index": 0})
    assert m.status_code == 201, m.text
    assert m.json()["name"] == "Thistle Vale" and len(m.json()["pins"]) == 2
    assert client.post(f"/api/campaigns/{cid}/maps/from-pack", json={"pack": key, "index": 3}).status_code == 404

    # Factions, enemies linked by name.
    enable(client, cid, "factions")
    assert client.post(f"/api/campaigns/{cid}/factions/from-pack", json={"pack": key}).json() == {"imported": 2}
    fac = {f["name"]: f for f in client.get(f"/api/campaigns/{cid}/addons/factions").json()["factions"]}
    assert fac["The Lamplighters"]["enemy_ids"] == [fac["The Dark Tide"]["id"]]

    # A commission menu. Item commissions come with a pack that unlocks them: this campaign doesn't run on one yet.
    r = client.patch(f"/api/campaigns/{cid}/addons/item-commission", json={"enabled": True})
    assert r.status_code == 409
    assert client.put(f"/api/campaigns/{cid}/packs", json={"packs": [key]}).status_code == 200
    enable(client, cid, "item-commission")
    mm = client.put(f"/api/campaigns/{cid}/addons/item-commission/menu/from-pack", json={"pack": key, "index": 0})
    assert mm.json() == {"title": "The Copper Kettle Workshop", "steps": 4}

    # An NPC made from the pack's creature gets its portrait (a copy kept with the campaign).
    npc = client.post(
        f"/api/campaigns/{cid}/npcs/from-statblock", json={"statblock_key": f"{key}_gull-warden", "name": "Wren"}
    ).json()
    assert npc["portrait_file"]
    assert client.get(f"/api/npcs/{npc['id']}/portrait").content == png(5, 7)

    # The pack downloads again as a .tabletpack and imports cleanly.
    f = client.get(f"/api/compendium/packs/{key}/file")
    assert f.headers["content-disposition"].endswith('lantern-coast.tabletpack"')
    names = set(zipfile.ZipFile(io.BytesIO(f.content)).namelist())
    assert {"pack.json", "pictures/lantern.png", "maps/coast/manifest.json", "trackers/panes/aligned/Base.png"} <= names
    again = import_file(client, f.content, "copy.tabletpack")
    assert again.status_code == 201, again.text
    assert len(client.get("/api/compendium/packs").json()["packs"]) == 1  # replaced, same name

    # Removing the pack removes its files (once no campaign runs on it); the NPC keeps its portrait.
    client.put(f"/api/campaigns/{cid}/packs", json={"packs": []})
    assert client.delete(f"/api/compendium/packs/{key}").status_code == 204
    assert not (pack_dir / "lantern-coast.files").exists()
    assert client.get(f"/api/npcs/{npc['id']}/portrait").status_code == 200


def test_bad_tabletpacks_are_refused_whole(client, pack_dir):
    client.post("/api/campaigns", json={"name": "Any"})
    r = import_file(client, tabletpack(skip=("pictures/lantern.png",)))
    assert r.status_code == 422 and "pictures/lantern.png" in r.text
    r = import_file(client, tabletpack({"items": [{"name": "X", "picture": "../escape.png"}]}))
    assert r.status_code == 422
    r = import_file(client, tabletpack({"factions": [{"name": ""}]}))
    assert r.status_code == 422 and "factions" in r.text
    r = import_file(client, tabletpack(skip=("maps/coast/vale.png",)))
    assert r.status_code == 422 and "map" in r.text
    r = import_file(client, zipped({"notes.txt": "hello"}))
    assert r.status_code == 422
    r = import_file(client, b"not a file at all")
    assert r.status_code == 422
    assert client.get("/api/compendium/packs").json()["packs"] == []
    assert list(pack_dir.iterdir()) == []


def test_anyone_adds_packs_to_their_account_and_old_files_still_work(client, pack_dir):
    with new_client() as nobody:
        sign_in(nobody, "nobody@example.com")  # not a DM anywhere: packs belong to accounts now
        assert import_file(nobody, tabletpack()).status_code == 201
    client.post("/api/campaigns", json={"name": "Any"})
    # An older single map pack becomes a pack with that one map.
    r = import_file(client, pack(), "vale.mappack.zip")
    assert r.status_code == 201, r.text
    assert r.json()["pack"]["maps"] == [{"index": 0, "name": "Thistle Vale"}]
    # An older factions file and commission menu each become a small pack.
    r = import_file(client, json.dumps({"factions": [{"name": "Reed Wardens"}]}).encode(), "f.json")
    assert r.json()["pack"]["factions"] == ["Reed Wardens"]
    r = import_file(client, json.dumps(MENU).encode(), "menu.json")
    assert r.json()["pack"]["commission_menus"] == [{"index": 0, "name": "The Copper Kettle Workshop"}]
    # And a version 1 pack file (plain JSON) as before.
    r = import_file(client, json.dumps({"name": "Plain", "spells": [{"name": "Glow", "level": 0}]}).encode())
    assert r.json()["pack"]["counts"]["spells"] == 1


def test_new_campaign_import_takes_only_campaigns(client, pack_dir):
    client.post("/api/campaigns", json={"name": "Any"})
    r = client.post("/api/account/import-campaign", files={"file": ("x.tabletpack", tabletpack(), "x")})
    assert r.status_code == 422
    assert client.get("/api/compendium/packs").json()["packs"] == []
    cid = client.post("/api/campaigns", json={"name": "Reed Marsh"}).json()["id"]
    data = client.get(f"/api/campaigns/{cid}/file").content
    r = client.post("/api/account/import-campaign", files={"file": ("reed-marsh.tablet", data, "x")})
    assert r.status_code == 201 and r.json()["name"] == "Reed Marsh"


def test_pack_gives_pictures_to_srd_creatures(client, pack_dir):
    """creature_pictures: a pack's own pictures for creatures it doesn't define (here an SRD stat block)."""
    goblin = "srd-2024_goblin-warrior"
    # Keyed by name, so it fits every creature called Goblin Warrior whichever pack its stat block comes from.
    data = tabletpack({"creature_pictures": {"goblin-warrior": "creatures/goblin.png"}})
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        files = {n: zf.read(n) for n in zf.namelist()}
    files["creatures/goblin.png"] = png(4, 9)
    res = import_file(client, zipped(files), "coast.tabletpack")
    assert res.status_code == 201, res.text
    key = res.json()["pack"]["key"]
    assert res.json()["pack"]["counts"]["creature_pictures"] == 1

    # The Library shows it to whoever sees the pack; the SRD picture-less creatures stay as they were.
    d = client.get(f"/api/compendium/creatures/{goblin}").json()
    assert d["portrait"] == f"/api/compendium/packs/{key}/files/creatures/goblin.png"
    assert client.get(d["portrait"]).content == png(4, 9)
    assert client.get("/api/compendium/creatures/srd-2024_goblin-boss").json()["portrait"] == ""
    with new_client() as other:
        sign_in(other, "stranger@example.com")
        assert other.get(f"/api/compendium/creatures/{goblin}").json()["portrait"] == ""
        assert other.get(d["portrait"]).status_code == 404

    # NPCs get it only in a campaign that runs on the pack: from the Library and from a played encounter.
    cid = client.post("/api/campaigns", json={"name": "Coast"}).json()["id"]
    plain = client.post(f"/api/campaigns/{cid}/npcs/from-statblock", json={"statblock_key": goblin}).json()
    assert not plain["portrait_file"]
    assert client.put(f"/api/campaigns/{cid}/packs", json={"packs": [key]}).status_code == 200
    npc = client.post(f"/api/campaigns/{cid}/npcs/from-statblock", json={"statblock_key": goblin}).json()
    assert client.get(f"/api/npcs/{npc['id']}/portrait").content == png(4, 9)
    roster = {"enemy": {"statblocks": [{"statblock_key": goblin, "count": 2}]}}
    enc = client.post(f"/api/campaigns/{cid}/encounters", json={"name": "Ambush", "roster": roster}).json()
    played = client.post(f"/api/encounters/{enc['id']}/play").json()
    ids = [p["creature"]["id"] for p in played["participants"]]
    assert len(ids) == 2
    for i in ids:
        assert client.get(f"/api/npcs/{i}/portrait").content == png(4, 9)


def test_creature_pictures_are_checked(client, pack_dir):
    for bad in (
        {"Goblin Warrior": "creatures/g.png"},
        {"srd-2024_goblin-warrior": "../g.png"},
        {"srd-2024_goblin-warrior": ""},
    ):
        r = import_file(client, tabletpack({"creature_pictures": bad}), "coast.tabletpack")
        assert r.status_code == 422, bad
    # A named picture missing from the file refuses the whole pack.
    r = import_file(client, tabletpack({"creature_pictures": {"srd-2024_goblin-warrior": "creatures/g.png"}}))
    assert r.status_code == 422 and "creatures/g.png" in r.text
