"""Spell and weapon browser over SRD 5.2.1 plus personal content packs."""

import json
import shutil
from pathlib import Path

import pytest

from app.content import packs as content_packs
from app.srd import catalog

EXAMPLE = Path(__file__).resolve().parents[2] / "content-packs.example" / "example-pack.json"


@pytest.fixture
def pack_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(content_packs, "PACKS_DIR", tmp_path)
    catalog.reload_packs()
    yield tmp_path
    monkeypatch.undo()
    catalog.reload_packs()


def test_spell_search_and_filters(client):
    rows = client.get("/api/compendium/spells", params={"q": "fire"}).json()
    names = [r["name"] for r in rows]
    assert "Fireball" in names and "Fire Bolt" in names
    assert all(r["source"] == "SRD 5.2.1" and not r["user_created"] for r in rows)
    level3 = client.get("/api/compendium/spells", params={"level": 3, "cls": "Wizard"}).json()
    assert level3 and all(r["level"] == 3 and "Wizard" in r["classes"] for r in level3)
    conc = client.get("/api/compendium/spells", params={"concentration": True}).json()
    assert conc and all(r["concentration"] for r in conc)
    f = client.get("/api/compendium/filters").json()
    assert "Evocation" in f["schools"] and "Wizard" in f["classes"] and f["sources"] == ["SRD 5.2.1"]


def test_spell_detail(client):
    d = client.get("/api/compendium/spells/srd-2024_fireball").json()
    assert d["level"] == 3 and d["school"] == "Evocation" and d["saving_throw"] == "Dexterity"
    assert d["components"].startswith("V, S, M (") and "8d6" in d["description"]
    assert client.get("/api/compendium/spells/nope").status_code == 404


def test_weapon_search_and_detail(client):
    rows = client.get("/api/compendium/weapons").json()
    assert len(rows) == 38
    ls = next(r for r in rows if r["name"] == "Longsword")
    assert ls["category"] == "Martial" and ls["damage"] == "1d8" and ls["mastery"] == "Sap"
    assert "Versatile (1d10)" in ls["properties"] and ls["cost_gp"] == 15 and ls["weight"] == 3
    finesse = client.get("/api/compendium/weapons", params={"prop": "Finesse", "category": "Simple"}).json()
    assert "Dagger" in [r["name"] for r in finesse] and all(r["category"] == "Simple" for r in finesse)
    d = client.get("/api/compendium/weapons/srd-2024_longbow").json()
    assert d["range"] == "150/600" and any(p["name"] == "Heavy" and p["desc"] for p in d["property_details"])


def test_content_pack_entries_are_merged_and_labelled(client, pack_dir):
    shutil.copy(EXAMPLE, pack_dir / "example.json")
    catalog.reload_packs()
    p = client.get("/api/compendium/packs").json()
    assert p["errors"] == [] and p["packs"][0]["counts"] == {"spells": 1, "weapons": 1, "items": 1}
    spell = next(r for r in client.get("/api/compendium/spells", params={"q": "lantern"}).json())
    assert spell["source"] == "Example Pack" and spell["user_created"] and spell["ritual"]
    detail = client.get(f"/api/compendium/spells/{spell['key']}").json()
    assert detail["components"] == "V, S, M (a strand of waxed string)"
    hook = client.get("/api/compendium/weapons", params={"source": "Example Pack"}).json()
    assert [h["name"] for h in hook] == ["Hookstaff"] and hook[0]["mastery"] == "Topple"
    # Pack weapons and items can be added to a campaign like SRD items, but are marked custom.
    cid = client.post("/api/campaigns", json={"name": "C"}).json()["id"]
    item = client.post(
        f"/api/campaigns/{cid}/items/from-srd", json={"srd_key": "pack-example-pack_tidewatch-compass"}
    ).json()
    assert item["source"] == "custom" and item["requires_attunement"] and item["rarity"] == "Uncommon"


def test_broken_pack_is_reported_not_fatal(client, pack_dir):
    shutil.copy(EXAMPLE, pack_dir / "good.json")
    (pack_dir / "bad.json").write_text(json.dumps({"name": "Bad", "spells": [{"name": "X", "levl": 1}]}))
    catalog.reload_packs()
    p = client.get("/api/compendium/packs").json()
    assert [x["name"] for x in p["packs"]] == ["Example Pack"]
    assert p["errors"][0]["file"] == "bad.json" and "levl" in p["errors"][0]["error"]
