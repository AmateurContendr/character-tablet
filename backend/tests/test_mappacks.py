"""Map packs (map-pack/1) and "Export my data". Every pack here is generated in the test: original placeholder
images and invented place names only."""

import io
import json
import struct
import zipfile
import zlib

import pytest

from tests.conftest import new_client, sign_in


def png(w: int, h: int, rgb=(200, 180, 140)) -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def manifest(**over) -> dict:
    m = {
        "schema": "map-pack/1",
        "id": "thistle-vale",
        "name": "Thistle Vale",
        "images": {
            "base": {"file": "vale.png", "width": 40, "height": 20, "role": "unlabeled"},
            "labeled": {"file": "vale-labeled.png", "width": 20, "height": 10, "role": "labeled"},
        },
        "aspectRatio": 2.0,
        "coordinateSystem": "fractions of width and height",
        "markers": [
            {"id": "mill", "label": "Old Pennyroyal Mill", "type": "farm", "x": 0.25, "y": 0.5, "confidence": "high"},
            {"id": "gate", "label": "Bramble Gate", "type": "exit", "x": 1.0, "y": 0.0, "confidence": "low"},
        ],
    }
    m.update(over)
    return m


def pack(man: dict | None = None, files: dict[str, bytes] | None = None, raw_manifest: bytes | None = None) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("manifest.json", raw_manifest if raw_manifest is not None else json.dumps(man or manifest()))
        for name, data in (
            files if files is not None else {"vale.png": png(40, 20), "vale-labeled.png": png(20, 10)}
        ).items():
            zf.writestr(name, data)
        zf.writestr("README.txt", "Original test pack.")
    return buf.getvalue()


def cid_of(client) -> int:
    return client.post("/api/campaigns", json={"name": "Vale Campaign"}).json()["id"]


def upload(client, cid, data: bytes, name="pack.zip"):
    return client.post(f"/api/campaigns/{cid}/maps/import", files={"file": (name, data, "application/zip")})


def test_import_pack_images_and_markers(client):
    cid = cid_of(client)
    r = upload(client, cid, pack())
    assert r.status_code == 201, r.text
    m = r.json()
    assert m["name"] == "Thistle Vale" and m["pack_id"] == "thistle-vale"
    assert m["revealed"] is False  # new maps start hidden from players
    assert [(i["key"], i["width"], i["height"], i["role"]) for i in m["images"]] == [
        ("base", 40, 20, "unlabeled"),
        ("labeled", 20, 10, "labeled"),
    ]
    assert client.get(m["images"][1]["url"]).content == png(20, 10)
    pins = sorted(m["pins"], key=lambda p: p["marker_id"])
    assert [(p["label"], p["type"], p["x"], p["y"], p["confidence"]) for p in pins] == [
        ("Bramble Gate", "exit", 1.0, 0.0, "low"),
        ("Old Pennyroyal Mill", "farm", 0.25, 0.5, "high"),
    ]


def test_import_single_image_has_no_pins(client):
    cid = cid_of(client)
    r = upload(client, cid, png(30, 30), "Moor Sketch.png")
    assert r.status_code == 201, r.text
    assert r.json()["name"] == "Moor Sketch" and r.json()["pins"] == [] and r.json()["image_width"] == 30
    assert upload(client, cid, b"<svg onload=alert(1)>", "x.svg").status_code == 415
    assert client.post(f"/api/campaigns/{cid}/maps/import", data={}).status_code == 422


@pytest.mark.parametrize(
    "man,expect",
    [
        (manifest(schema="map-pack/2"), "schema"),
        (manifest(images={"labeled": {"file": "vale.png", "width": 4, "height": 2}}), "base"),
        (manifest(markers=[{"id": "a", "label": "A", "type": "home", "x": 1.2, "y": 0.5}]), "markers.0.x"),
        (manifest(markers=[{"id": "a", "label": "A", "type": "home", "x": 0.5, "y": -0.01}]), "markers.0.y"),
        (manifest(markers=[{"id": "a", "label": "A", "type": "castle", "x": 0.5, "y": 0.5}]), "markers.0.type"),
        (manifest(markers=[{"id": "a", "type": "home", "x": 0.1, "y": 0.1}] * 2), "unique"),
        (manifest(id="../evil"), "id"),
        (manifest(images={"base": {"file": "../vale.png", "width": 4, "height": 2}}), "plain file name"),
        (manifest(images={"base": {"file": "missing.png", "width": 4, "height": 2}}), "missing.png is missing"),
    ],
)
def test_malformed_manifests_are_rejected(client, man, expect):
    cid = cid_of(client)
    r = upload(client, cid, pack(man))
    assert r.status_code == 422, r.text
    assert expect in r.json()["detail"]
    assert client.get(f"/api/campaigns/{cid}/maps").json() == []


def test_bad_json_nan_and_non_images_are_rejected(client):
    cid = cid_of(client)
    assert "not valid JSON" in upload(client, cid, pack(raw_manifest=b"{nope")).json()["detail"]
    nan = json.dumps(manifest()).replace('"x": 0.25', '"x": NaN').encode()
    assert upload(client, cid, pack(raw_manifest=nan)).status_code == 422
    files = {"vale.png": b"<html>not an image</html>", "vale-labeled.png": png(20, 10)}
    assert upload(client, cid, pack(files=files)).status_code == 415


@pytest.mark.parametrize("name", ["../escape.png", "/abs.png", "a/../../b.png", "C:/win.png", "back\\slash.png"])
def test_path_traversal_in_zip_is_rejected(client, name):
    cid = cid_of(client)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("manifest.json", json.dumps(manifest()))
        zf.writestr("vale.png", png(40, 20))
        zf.writestr("vale-labeled.png", png(20, 10))
        entry = zipfile.ZipInfo(name)
        entry.filename = name  # Preserve the original spelling when writing on Windows.
        zf.writestr(entry, b"x")
    r = upload(client, cid, buf.getvalue())
    assert r.status_code == 422 and "Unsafe file name" in r.json()["detail"]


def test_zip_bomb_and_oversize_are_rejected(client, monkeypatch):
    from app.services import mappack

    cid = cid_of(client)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("manifest.json", json.dumps(manifest()))
        zf.writestr("vale.png", b"\0" * (5 * 1024 * 1024))
    r = upload(client, cid, buf.getvalue())
    assert r.status_code == 422 and "compression ratio" in r.json()["detail"]
    monkeypatch.setattr(mappack, "MAX_IMAGE_BYTES", 20)
    assert upload(client, cid, pack()).status_code == 413


def test_zipped_folder_is_accepted(client):
    cid = cid_of(client)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("thistle/manifest.json", json.dumps(manifest()))
        zf.writestr("thistle/vale.png", png(40, 20))
        zf.writestr("thistle/vale-labeled.png", png(20, 10))
    assert upload(client, cid, buf.getvalue()).status_code == 201


def test_url_import_refuses_private_addresses(client):
    cid = cid_of(client)
    for url in ("http://127.0.0.1/x.png", "http://localhost/x.png", "http://10.0.0.2/x.png", "file:///etc/passwd"):
        r = client.post(f"/api/campaigns/{cid}/maps/import", data={"url": url})
        assert r.status_code == 422, (url, r.text)


def test_url_import_stores_the_downloaded_image(client, monkeypatch):
    from app.services import mappack

    cid = cid_of(client)
    monkeypatch.setattr(mappack, "fetch_image", lambda url: mappack.check_image(png(12, 6)))
    r = client.post(f"/api/campaigns/{cid}/maps/import", data={"url": "https://maps.example.org/fen-road.png"})
    assert r.status_code == 201 and r.json()["name"] == "fen-road" and r.json()["image_width"] == 12


def test_round_trip_pack_add_pin_export_reimport(client):
    cid = cid_of(client)
    m = upload(client, cid, pack()).json()
    pin = client.post(
        f"/api/maps/{m['id']}/pins", json={"x": 0.6, "y": 0.4, "label": "Wren's Cottage", "type": "home"}
    ).json()
    assert pin["type"] == "home" and pin["revealed"] is True
    mill = next(p for p in m["pins"] if p["marker_id"] == "mill")
    client.patch(f"/api/pins/{mill['id']}", json={"x": 0.3, "label": "Pennyroyal Mill (burned)", "revealed": False})
    client.patch(f"/api/maps/{m['id']}", json={"revealed": True, "is_default": True})

    r = client.get(f"/api/maps/{m['id']}/pack")
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip"
    with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
        exported = json.loads(zf.read("manifest.json"))
        assert zf.read(exported["images"]["labeled"]["file"]) == png(20, 10)
    assert exported["schema"] == "map-pack/1" and exported["revealed"] is True and exported["isDefault"] is True

    other = cid_of(client)
    again = upload(client, other, r.content).json()

    def shape(mp):
        return (
            mp["name"],
            [(i["key"], i["width"], i["height"], i["role"]) for i in mp["images"]],
            sorted((p["label"], p["type"], round(p["x"], 6), round(p["y"], 6), p["revealed"]) for p in mp["pins"]),
            mp["revealed"],
            mp["is_default"],
        )

    original = client.get(f"/api/maps/{m['id']}").json()
    assert shape(again) == shape(original)
    assert ("Wren's Cottage", "home", 0.6, 0.4, True) in shape(again)[2]
    assert ("Pennyroyal Mill (burned)", "farm", 0.3, 0.5, False) in shape(again)[2]


def test_players_see_only_revealed_maps_and_pins(db):
    from app.models import Membership, Player

    with new_client() as dm, new_client() as pl:
        sign_in(dm, "dm@example.com")
        me = sign_in(pl, "wren@example.com")
        cid = cid_of(dm)
        pid = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Wren", "max_hp": 8}).json()["id"]
        db.add(Membership(campaign_id=cid, user_id=me["id"], role="player", player_id=pid))
        db.commit()
        assert db.get(Player, pid)
        m = upload(dm, cid, pack()).json()
        url = f"/api/campaigns/{cid}/as-player/{pid}/maps"
        assert pl.get(url).json() == []  # hidden until the DM shows it
        assert pl.get(f"{url}/{m['id']}/image").status_code == 404
        dm.patch(f"/api/maps/{m['id']}", json={"revealed": True})
        gate = next(p for p in m["pins"] if p["marker_id"] == "gate")
        dm.patch(f"/api/pins/{gate['id']}", json={"revealed": False})
        seen = pl.get(url).json()
        assert [p["label"] for p in seen[0]["pins"]] == ["Old Pennyroyal Mill"]
        assert set(seen[0]["pins"][0]) == {"id", "x", "y", "label", "type", "location_id", "location_name"}
        assert "pack_id" not in seen[0] and "revealed" not in seen[0]["pins"][0]
        assert pl.get(seen[0]["images"][1]["url"]).status_code == 200
        assert pl.get(f"/api/maps/{m['id']}/pack").status_code == 403


def test_only_one_default_map_and_sample_map(client):
    cid = cid_of(client)
    sample = client.post(f"/api/campaigns/{cid}/maps/sample").json()
    assert sample["name"] == "The Gullwater Reach" and len(sample["pins"]) == 3
    other = upload(client, cid, pack()).json()
    client.patch(f"/api/maps/{sample['id']}", json={"is_default": True})
    client.patch(f"/api/maps/{other['id']}", json={"is_default": True})
    maps = client.get(f"/api/campaigns/{cid}/maps").json()
    assert [(x["id"], x["is_default"]) for x in maps] == [(other["id"], True), (sample["id"], False)]


def test_export_my_data_round_trip(db):
    from app.models import Membership

    with new_client() as dm, new_client() as pl:
        sign_in(dm, "dm@example.com")
        me = sign_in(pl, "wren@example.com")
        cid = cid_of(dm)
        dm.patch(f"/api/campaigns/{cid}", json={"notes": "The vale floods every spring."})
        loc = dm.post(f"/api/campaigns/{cid}/locations", json={"name": "Pennyroyal Mill"}).json()
        pid = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Wren", "max_hp": 8, "notes": "Owes Tam 3 gp"})
        pid = pid.json()["id"]
        m = upload(dm, cid, pack()).json()
        dm.post(f"/api/maps/{m['id']}/pins", json={"x": 0.9, "y": 0.9, "label": "Mill pond", "location_id": loc["id"]})
        db.add(Membership(campaign_id=cid, user_id=me["id"], role="player", player_id=pid))
        db.commit()

        r = dm.get("/api/account/export")
        assert r.status_code == 200 and r.headers["content-type"] == "application/octet-stream"
        with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
            names = zf.namelist()
            index = json.loads(zf.read("export.json"))
        assert index["note"] == "Maps may contain copyrighted artwork. Keep exports for personal use."
        assert "campaigns/01-vale-campaign/campaign.json" in names
        assert "campaigns/01-vale-campaign/maps/01-thistle-vale/manifest.json" in names

        # The player's export carries their character (their own view: no DM notes), not the DM's campaign.
        pr = pl.get("/api/account/export")
        with zipfile.ZipFile(io.BytesIO(pr.content)) as zf:
            assert not any(n.startswith("campaigns/") for n in zf.namelist())
            char = json.loads(zf.read("characters/01-wren/campaign.json"))
        assert char["players"][0]["notes"] == "Owes Tam 3 gp" and "dm_notes" not in char["players"][0]

    with new_client() as fresh:
        sign_in(fresh, "newhome@example.com")
        made = fresh.post("/api/account/import", files={"file": ("export.zip", r.content, "application/zip")})
        assert made.status_code == 201, made.text
        (c,) = made.json()
        assert c["name"] == "Vale Campaign" and c["notes"].startswith("The vale floods")
        (mp,) = fresh.get(f"/api/campaigns/{c['id']}/maps").json()
        assert len(mp["images"]) == 2 and fresh.get(mp["images"][0]["url"]).content == png(40, 20)
        pond = next(p for p in mp["pins"] if p["label"] == "Mill pond")
        assert pond["location_name"] == "Pennyroyal Mill"
        assert {p["label"] for p in mp["pins"]} == {"Old Pennyroyal Mill", "Bramble Gate", "Mill pond"}
        # Not an export: refused, nothing created.
        assert (
            fresh.post("/api/account/import", files={"file": ("x.zip", pack(), "application/zip")}).status_code == 422
        )
        assert len(fresh.get("/api/campaigns").json()) == 1
