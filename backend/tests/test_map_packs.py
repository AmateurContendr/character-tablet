"""Map packs (map-pack/1), map sharing, and Export my data.

Every fixture here is generated in the test: original pictures drawn pixel by pixel, with invented place names.
No real map pack (and no third-party artwork) is used or committed.
"""

from __future__ import annotations

import io
import json
import struct
import zipfile
import zlib

import pytest
from conftest import DM_EMAIL, new_client, sign_in
from sqlalchemy import select

from app.db import UPLOAD_DIR
from app.models import Campaign, Map, Membership, Player
from app.services import mappack, urlfetch


def png(width: int, height: int, seed: int = 0) -> bytes:
    """A real PNG: a little generated landscape (green fields, a blue river, a brown road)."""
    rows = []
    for y in range(height):
        row = bytearray([0])
        for x in range(width):
            if abs(x - (width // 3 + (y * 7 + seed) % 5)) < 2:
                row += bytes((60, 110, 200))  # river
            elif abs(y - height // 2) < 1:
                row += bytes((140, 100, 60))  # road
            else:
                row += bytes((90 + (x * 3 + seed) % 40, 150 + (y * 5) % 40, 80))
        rows.append(bytes(row))

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(b"".join(rows)))
        + chunk(b"IEND", b"")
    )


def manifest(**over) -> dict:
    m = {
        "schema": "map-pack/1",
        "id": "thistlewick-village",
        "name": "Thistlewick Village",
        "images": {
            "base": {"file": "map.png", "width": 120, "height": 80, "role": "unlabeled base"},
            "labeled": {"file": "map-labeled.png", "width": 60, "height": 40, "role": "labeled copy"},
        },
        "aspectRatio": 1.5,
        "coordinateSystem": "fractions of width and height, origin top-left",
        "markers": [
            {
                "id": "mossford-mill",
                "label": "Mossford Mill",
                "type": "farm",
                "x": 0.25,
                "y": 0.4,
                "confidence": "high",
            },
            {"id": "the-gilded-newt", "label": "The Gilded Newt", "type": "tavern", "x": 0.6, "y": 0.55},
            {"id": "north-road", "label": "To the North Road", "type": "exit", "x": 0.5, "y": 0.0, "confidence": "low"},
        ],
    }
    m.update(over)
    return m


def pack_zip(
    man: dict | bytes | None = None, files: dict[str, bytes] | None = None, extra: dict | None = None
) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        if man is not None:
            zf.writestr("manifest.json", man if isinstance(man, bytes) else json.dumps(man))
        for name, data in (
            files if files is not None else {"map.png": png(120, 80), "map-labeled.png": png(60, 40, 3)}
        ).items():
            zf.writestr(name, data)
        zf.writestr("README.txt", "Original test pack. Invented names.")
        for name, data in (extra or {}).items():
            zf.writestr(name, data)
    return buf.getvalue()


def _cid(client) -> int:
    return client.post("/api/campaigns", json={"name": "Test Reach"}).json()["id"]


def upload(client, cid: int, data: bytes, filename: str = "pack.zip", **form):
    return client.post(
        f"/api/campaigns/{cid}/maps/import", files={"file": (filename, data, "application/zip")}, data=form
    )


# ---- Validation -----------------------------------------------------------------------------------------------


def test_valid_pack_imports_with_every_image_and_marker(client):
    cid = _cid(client)
    r = upload(client, cid, pack_zip(manifest()))
    assert r.status_code == 201, r.text
    m = r.json()
    assert m["name"] == "Thistlewick Village" and m["pack_id"] == "thistlewick-village"
    assert [i["key"] for i in m["images"]] == ["base", "labeled"]
    assert (m["image_width"], m["image_height"]) == (120, 80)
    assert m["visible_to_players"] is False  # new maps start private
    pins = {p["label"]: p for p in m["pins"]}
    assert pins["The Gilded Newt"]["type"] == "tavern" and pins["Mossford Mill"]["confidence"] == "high"
    assert client.get(m["images"][1]["url"]).content == png(60, 40, 3)
    # Stored per user and per campaign, in the uploads folder (outside the source tree).
    stored = list((UPLOAD_DIR / "maps").glob(f"u*/c{cid}/m{m['id']}/*.png"))
    assert len(stored) == 2


def test_pack_in_one_top_folder_imports(client):
    cid = _cid(client)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("thistlewick/manifest.json", json.dumps(manifest()))
        zf.writestr("thistlewick/map.png", png(120, 80))
        zf.writestr("thistlewick/map-labeled.png", png(60, 40))
    assert upload(client, cid, buf.getvalue()).status_code == 201


@pytest.mark.parametrize(
    ("man", "needle"),
    [
        (b"{not json", "isn't valid JSON"),
        (b"[1, 2]", "must hold a JSON object"),
        (manifest(schema="map-pack/2"), '"schema" must be'),
        ({k: v for k, v in manifest().items() if k != "name"}, "name"),
        (manifest(images={"labeled": {"file": "map-labeled.png", "width": 60, "height": 40}}), '"base"'),
        (manifest(markers=[{"id": "a", "label": "A", "type": "castle", "x": 0.1, "y": 0.1}]), "markers.0.type"),
        (
            manifest(markers=[{"id": "a", "label": "A", "type": "inn", "x": 0.1, "y": 0.1, "confidence": "sure"}]),
            "confidence",
        ),
        (
            manifest(
                markers=[{"id": "a", "type": "inn", "x": 0.1, "y": 0.1}, {"id": "a", "type": "inn", "x": 0, "y": 0}]
            ),
            "used twice",
        ),
        (manifest(markers=[{"id": "a", "type": "inn", "x": "0.5", "y": 0.1}]), "markers.0.x"),
        (manifest(markers=[{"id": "a", "type": "inn", "x": True, "y": 0.1}]), "markers.0.x"),
        (manifest(markers=[{"id": "a", "type": "inn", "y": 0.1}]), "markers.0.x"),
        (manifest(aspectRatio=2.5), "aspectRatio"),
        (manifest(images={"base": {"file": "../map.png", "width": 120, "height": 80}}), "plain file name"),
        (manifest(images={"base": {"file": "/etc/passwd", "width": 120, "height": 80}}), "plain file name"),
        (manifest(images={"base": {"file": "nope.png", "width": 120, "height": 80}}), "missing"),
        (
            manifest(aspectRatio=None, images={"base": {"file": "map.png", "width": 100, "height": 80}}),
            "but it is 120×80",
        ),
        (None, "No manifest.json"),
    ],
)
def test_malformed_manifests_are_rejected(client, man, needle):
    cid = _cid(client)
    r = upload(client, cid, pack_zip(man))
    assert r.status_code == 422, r.text
    assert needle in r.json()["detail"], r.json()["detail"]
    assert client.get(f"/api/campaigns/{cid}/maps").json() == []  # nothing half-created


@pytest.mark.parametrize(("x", "y"), [(-0.01, 0.5), (1.01, 0.5), (0.5, -1), (0.5, 1.5), (100, 200)])
def test_marker_coordinates_outside_0_to_1_are_rejected(client, x, y):
    cid = _cid(client)
    bad = manifest(markers=[{"id": "off-map", "label": "Off the map", "type": "landmark", "x": x, "y": y}])
    r = upload(client, cid, pack_zip(bad))
    assert r.status_code == 422 and "markers.0" in r.json()["detail"]


def test_nan_and_infinity_coordinates_are_rejected():
    for v in ("NaN", "Infinity"):
        raw = json.dumps(manifest()).replace('"x": 0.25', f'"x": {v}')
        with pytest.raises(mappack.MapPackError, match="markers.0.x"):
            mappack.parse_manifest(raw)


@pytest.mark.parametrize(
    "name", ["../evil.png", "a/../../evil.png", "/abs/evil.png", "C:/evil.png", "a\\..\\evil.png", "./x.png"]
)
def test_zip_entries_with_path_traversal_are_rejected(client, name):
    cid = _cid(client)
    r = upload(client, cid, pack_zip(manifest(), extra={name: b"x"}))
    assert r.status_code == 422 and "unsafe file name" in r.json()["detail"]


def test_zip_symlinks_are_rejected(client):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("manifest.json", json.dumps(manifest()))
        link = zipfile.ZipInfo("map.png")
        link.external_attr = 0o120777 << 16
        zf.writestr(link, "/etc/passwd")
    r = upload(client, _cid(client), buf.getvalue())
    assert r.status_code == 422 and "link" in r.json()["detail"]


def test_size_limits(client, monkeypatch):
    cid = _cid(client)
    monkeypatch.setattr(mappack, "MAX_IMAGE_BYTES", 1000)
    r = upload(client, cid, pack_zip(manifest()))
    assert r.status_code == 413 and "too large" in r.json()["detail"]
    monkeypatch.setattr(mappack, "MAX_IMAGE_BYTES", 25 * 1024 * 1024)
    monkeypatch.setattr(mappack, "MAX_ENTRIES", 3)
    r = upload(client, cid, pack_zip(manifest()))
    assert r.status_code == 422 and "too many files" in r.json()["detail"]


def test_images_must_be_real_images_with_matching_shape(client):
    cid = _cid(client)
    svg = b'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'
    man = manifest(images={"base": {"file": "map.png", "width": 120, "height": 80}})
    r = upload(client, cid, pack_zip(man, {"map.png": svg}))
    assert r.status_code == 415
    man = manifest()
    r = upload(client, cid, pack_zip(man, {"map.png": png(120, 80), "map-labeled.png": png(60, 60)}))
    assert r.status_code == 422  # manifest says 60×40
    man["images"]["labeled"]["height"] = 60
    r = upload(client, cid, pack_zip(man, {"map.png": png(120, 80), "map-labeled.png": png(60, 60)}))
    assert r.status_code == 422 and "same proportions" in r.json()["detail"]


def test_image_sizes_are_read_for_every_supported_format():
    assert mappack.image_size(png(7, 5), "png") == (7, 5)
    gif = b"GIF89a" + (300).to_bytes(2, "little") + (200).to_bytes(2, "little") + b"\x00" * 10
    assert mappack.image_size(gif, "gif") == (300, 200)
    jpg = (
        b"\xff\xd8\xff\xe0\x00\x04ab\xff\xc0\x00\x11\x08"
        + (480).to_bytes(2, "big")
        + (640).to_bytes(2, "big")
        + b"\x00" * 12
    )
    assert mappack.image_size(jpg, "jpg") == (640, 480)
    vp8x = b"RIFF\x00\x00\x00\x00WEBPVP8X" + b"\x00" * 8 + (999).to_bytes(3, "little") + (499).to_bytes(3, "little")
    assert mappack.image_size(vp8x, "webp") == (1000, 500)


# ---- Single picture and picture links ---------------------------------------------------------------------------


def test_single_image_makes_a_map_with_no_markers(client):
    cid = _cid(client)
    r = upload(client, cid, png(90, 60), filename="Fenwater Marsh.png")
    assert r.status_code == 201, r.text
    m = r.json()
    assert m["name"] == "Fenwater Marsh" and m["pins"] == [] and m["image_width"] == 90


@pytest.mark.parametrize(
    "url",
    [
        "file:///etc/passwd",
        "ftp://example.com/map.png",
        "http://127.0.0.1/map.png",
        "http://localhost/map.png",
        "http://169.254.169.254/latest/meta-data",
        "http://10.0.0.5/map.png",
        "http://[::1]/map.png",
        "http://user:pw@example.com/map.png",
        "http://example.com:8080/map.png",
    ],
)
def test_image_links_to_private_or_odd_addresses_are_refused(client, url):
    r = client.post(f"/api/campaigns/{_cid(client)}/maps/import-url", json={"url": url})
    assert r.status_code == 422, r.text


def test_image_link_is_downloaded_once_and_stored(client, monkeypatch):
    calls = []

    def fake_fetch(url, max_bytes):
        calls.append(url)
        return png(40, 20)

    monkeypatch.setattr(urlfetch, "fetch", fake_fetch)
    cid = _cid(client)
    r = client.post(f"/api/campaigns/{cid}/maps/import-url", json={"url": "https://maps.invalid/x.png", "name": "Bree"})
    assert r.status_code == 201
    m = r.json()
    assert calls == ["https://maps.invalid/x.png"]
    assert m["image_url"].startswith(f"/api/maps/{m['id']}/images/base")  # served by the app, never hotlinked
    assert client.get(m["image_url"]).content == png(40, 20)


# ---- Pins and sharing -------------------------------------------------------------------------------------------


@pytest.fixture()
def party(db):
    """A DM with a campaign and one player signed in on their own client."""
    from app.auth import service

    with new_client() as dm, new_client() as player:
        sign_in(dm, DM_EMAIL)
        cid = _cid(dm)
        pid = dm.post(f"/api/campaigns/{cid}/players", json={"name": "Wren"}).json()["id"]
        sign_in(player, "wren@example.com")
        user = service.get_or_create_user(db, "wren@example.com")
        db.add(Membership(campaign_id=cid, user_id=user.id, role="player", player_id=pid))
        db.commit()
        yield dm, player, cid, pid


def test_dm_controls_which_maps_and_pins_players_see(party):
    dm, player, cid, pid = party
    m = upload(dm, cid, pack_zip(manifest())).json()
    base = f"/api/campaigns/{cid}/as-player/{pid}"
    assert player.get(f"{base}/maps").json() == []  # hidden until shared
    assert player.get(f"{base}/maps/{m['id']}/images/base").status_code == 404
    assert player.get(f"/api/maps/{m['id']}/image").status_code == 403  # DM route

    assert dm.patch(f"/api/maps/{m['id']}", json={"visible_to_players": True}).status_code == 200
    newt = next(p for p in m["pins"] if p["label"] == "The Gilded Newt")
    dm.patch(f"/api/pins/{newt['id']}", json={"visible_to_players": False})
    seen = player.get(f"{base}/maps").json()
    assert len(seen) == 1 and "The Gilded Newt" not in json.dumps(seen)
    assert {p["label"] for p in seen[0]["pins"]} == {"Mossford Mill", "To the North Road"}
    for p in seen[0]["pins"]:
        assert "confidence" not in p and "visible_to_players" not in p
    assert "visible_to_players" not in seen[0] and "pack_id" not in seen[0]
    for img in seen[0]["images"]:
        assert player.get(img["url"]).status_code == 200


def test_pins_can_be_added_moved_renamed_and_deleted(client):
    cid = _cid(client)
    m = upload(client, cid, pack_zip(manifest())).json()
    p = client.post(f"/api/maps/{m['id']}/pins", json={"x": 0.1, "y": 0.9, "label": "Old Oak", "type": "landmark"})
    assert p.status_code == 201
    pid = p.json()["id"]
    assert client.patch(f"/api/pins/{pid}", json={"x": 0.3, "y": 0.2}).json()["x"] == 0.3
    assert client.patch(f"/api/pins/{pid}", json={"label": "Hanging Oak", "type": "shrine"}).json()["type"] == "shrine"
    assert client.patch(f"/api/pins/{pid}", json={"x": 1.2}).status_code == 422
    assert client.patch(f"/api/pins/{pid}", json={"type": "castle"}).status_code == 422
    assert client.delete(f"/api/pins/{pid}").status_code == 204


def test_deleting_a_map_removes_its_files(client):
    cid = _cid(client)
    m = upload(client, cid, pack_zip(manifest())).json()
    folder = next((UPLOAD_DIR / "maps").glob(f"u*/c{cid}/m{m['id']}"))
    assert any(folder.iterdir())
    client.delete(f"/api/maps/{m['id']}")
    assert not folder.exists()


def test_download_one_map_as_a_pack(client):
    cid = _cid(client)
    m = upload(client, cid, pack_zip(manifest())).json()
    client.post(f"/api/maps/{m['id']}/pins", json={"x": 0.7, "y": 0.7, "label": "Bramble Gate", "type": "exit"})
    r = client.get(f"/api/maps/{m['id']}/pack")
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip"
    pack = mappack.read_pack(r.content)
    assert "Bramble Gate" in [x.label for x in pack.manifest.markers]


# ---- Round trip: import, add a pin, export, re-import, compare ---------------------------------------------------


def _comparable(m: dict) -> dict:
    return {
        "name": m["name"],
        "visible_to_players": m["visible_to_players"],
        "images": sorted((i["key"], i["width"], i["height"], i["role"]) for i in m["images"]),
        "pins": sorted(
            (
                p["label"],
                p["type"],
                round(p["x"], 6),
                round(p["y"], 6),
                p["confidence"],
                p["visible_to_players"],
                p["location_name"],
            )
            for p in m["pins"]
        ),
    }


def test_round_trip_export_my_data_and_import_on_another_install(client, db):
    cid = _cid(client)
    client.patch(f"/api/campaigns/{cid}", json={"notes": "The mill wheel turns backwards at night."})
    loc = client.post(f"/api/campaigns/{cid}/locations", json={"name": "Mossford", "revealed": True}).json()
    client.post(f"/api/campaigns/{cid}/players", json={"name": "Wren", "notes": "Owes the miller 3 sp."})
    m = upload(client, cid, pack_zip(manifest())).json()
    # Change things: add a pin, move and rename a pack pin, hide one, link one to a location, share the map.
    client.post(
        f"/api/maps/{m['id']}/pins",
        json={"x": 0.8, "y": 0.15, "label": "Hollow Stone", "type": "shrine", "location_id": loc["id"]},
    )
    newt = next(p for p in m["pins"] if p["label"] == "The Gilded Newt")
    client.patch(
        f"/api/pins/{newt['id']}", json={"x": 0.65, "label": "The Gilded Newt (burned)", "visible_to_players": False}
    )
    client.patch(f"/api/maps/{m['id']}", json={"visible_to_players": True})
    upload(client, cid, png(50, 50), filename="Cellar.png")
    before = [_comparable(x) for x in client.get(f"/api/campaigns/{cid}/maps").json()]

    r = client.get("/api/account/export")
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip"
    exported = r.content
    with zipfile.ZipFile(io.BytesIO(exported)) as zf:
        names = zf.namelist()
        assert "export.json" in names and "README.txt" in names
        assert "Maps may contain copyrighted artwork" in zf.read("README.txt").decode()
        packs = [n for n in names if n.endswith("/manifest.json")]
        assert len(packs) == 2
        man = json.loads(zf.read(next(p for p in packs if "thistlewick" in p)))
        assert man["schema"] == "map-pack/1"
        assert "Hollow Stone" in [x["label"] for x in man["markers"]]

    # "Another install": wipe the database and the uploads, then import as the same person.
    from app.db import Base, engine

    db.close()
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    import shutil

    shutil.rmtree(UPLOAD_DIR / "maps", ignore_errors=True)
    with new_client() as fresh:
        sign_in(fresh, DM_EMAIL)
        r = fresh.post("/api/account/import", files={"file": ("export.zip", exported, "application/zip")})
        assert r.status_code == 201, r.text
        new_cid = r.json()["campaigns"][0]["id"]
        restored = fresh.get(f"/api/campaigns/{new_cid}").json()
        assert restored["notes"] == "The mill wheel turns backwards at night."
        players = fresh.get(f"/api/campaigns/{new_cid}/players").json()
        assert players[0]["name"] == "Wren" and players[0]["notes"] == "Owes the miller 3 sp."
        after = [_comparable(x) for x in fresh.get(f"/api/campaigns/{new_cid}/maps").json()]
        assert after == before
        for x in fresh.get(f"/api/campaigns/{new_cid}/maps").json():
            for img in x["images"]:
                assert fresh.get(img["url"]).status_code == 200
        # And exporting again gives the same maps.
        again = fresh.get("/api/account/export").content
        with zipfile.ZipFile(io.BytesIO(again)) as zf:
            assert sorted(n.split("/", 2)[-1] for n in zf.namelist() if "/maps/" in n) == sorted(
                n.split("/", 2)[-1] for n in names if "/maps/" in n
            )


def test_export_includes_characters_played_elsewhere_without_dm_notes(party, db):
    dm, player, cid, pid = party
    dm.patch(f"/api/players/{pid}", json={"dm_notes": "SECRET-DM-NOTE", "notes": "Wren's diary"})
    r = player.get("/api/account/export")
    with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
        index = json.loads(zf.read("export.json"))
        assert index["campaigns"] == [] and len(index["characters"]) == 1
        body = zf.read(index["characters"][0]["file"]).decode()
    assert "Wren's diary" in body and "SECRET-DM-NOTE" not in body


def test_import_rejects_a_bad_export_and_creates_nothing(client, db):
    good = io.BytesIO()
    with zipfile.ZipFile(good, "w") as zf:
        zf.writestr(
            "export.json",
            json.dumps({"format": "character-tablet-export/1", "campaigns": [{"folder": "campaigns/01-x"}]}),
        )
        zf.writestr(
            "campaigns/01-x/campaign.json",
            json.dumps(
                {
                    "campaign": {"name": "Restored"},
                    "maps": [{"pack": "maps/01-m", "name": "M"}],
                }
            ),
        )
        zf.writestr(
            "campaigns/01-x/maps/01-m/manifest.json",
            json.dumps(manifest(markers=[{"id": "a", "type": "inn", "x": 3, "y": 0.5}])),
        )
        zf.writestr("campaigns/01-x/maps/01-m/map.png", png(120, 80))
        zf.writestr("campaigns/01-x/maps/01-m/map-labeled.png", png(60, 40))
    r = client.post("/api/account/import", files={"file": ("e.zip", good.getvalue(), "application/zip")})
    assert r.status_code == 422 and "markers.0.x" in r.json()["detail"]
    assert db.scalar(select(Campaign).where(Campaign.name == "Restored")) is None
    assert (
        client.post("/api/account/import", files={"file": ("e.zip", b"not a zip", "application/zip")}).status_code
        == 422
    )


def test_legacy_single_image_maps_move_into_map_images(db, tmp_path):
    from app.migrate import move_map_images

    c = Campaign(name="Old")
    db.add(c)
    db.flush()
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    (UPLOAD_DIR / "map_legacy.png").write_bytes(png(30, 20))
    m = Map(campaign_id=c.id, name="Old map", image_filename="map_legacy.png")
    db.add(m)
    db.flush()
    assert move_map_images(db) == 1
    assert [(i.key, i.width, i.height) for i in m.images] == [("base", 30, 20)]
    assert m.image_filename is None and move_map_images(db) == 0
    assert db.scalars(select(Player)).all() == []
