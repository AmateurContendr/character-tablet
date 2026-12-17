"""Creatures: the SRD 5.2.1 stat blocks are built in; content packs add more with full stat blocks (`statblocks`). A
pack that still carries built-in creatures doesn't duplicate them, campaigns that name a creature key of the built-in
kind that this install lacks pick up a pack that has it, and the app copes with no creatures at all."""

import io
import json
import zipfile

import pytest
from conftest import new_client, sign_in
from creature_fixtures import sb
from sqlalchemy import select

from app.content import packs
from app.models import CampaignPack
from app.services import packaccess
from app.srd import catalog

# Invented creatures (not in the SRD): one with a pack-style key, one with a key of the built-in kind.
MIRE_HOUND = sb("my-pack_mire-hound", "Mire Hound", "Monstrosity", "Large", 3, 13, 59, (18, 12, 17, 3, 12, 7))
OLD_KEY = sb("srd-2024_lantern-wisp", "Lantern Wisp", "Fey", "Tiny", 0.5, 14, 9, (3, 18, 10, 12, 14, 11))


def creature_pack(name: str, blocks: list[dict]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("pack.json", json.dumps({"name": name, "statblocks": blocks}))
    return buf.getvalue()


def upload(c, name: str, blocks: list[dict]):
    r = c.post("/api/account/import-file", files={"file": (f"{name}.tabletpack", creature_pack(name, blocks), "x")})
    assert r.status_code == 201, r.text
    return r.json()["pack"]


def test_srd_creatures_are_built_in(client):
    rows = client.get("/api/compendium/creatures").json()
    assert len(rows) == len(catalog.raw("creatures")) and all(r["source"] == "SRD 5.2.1" for r in rows)


def test_pack_with_srd_creatures_makes_no_duplicates(client, pack_dir):
    srd = catalog.creatures()["srd-2024_goblin-warrior"]
    pack = upload(client, "Big Book", [srd, MIRE_HOUND])
    assert pack["counts"]["statblocks"] == 1 and pack["counts"]["statblocks_built_in"] == 1
    rows = client.get("/api/compendium/creatures", params={"q": "goblin warrior"}).json()
    assert [(r["name"], r["source"]) for r in rows if r["name"] == "Goblin Warrior"] == [
        ("Goblin Warrior", "SRD 5.2.1")
    ]
    assert len(client.get("/api/compendium/creatures").json()) == len(catalog.raw("creatures")) + 1
    hound = client.get("/api/compendium/creatures", params={"q": "mire"}).json()
    assert [(r["name"], r["source"], r["user_created"]) for r in hound] == [("Mire Hound", "Big Book", True)]
    d = client.get("/api/compendium/creatures/my-pack_mire-hound").json()
    assert d["armor_class"] == 13 and d["actions"]


def test_campaigns_pick_up_a_pack_with_a_missing_creature_key(client, db, pack_dir):
    """An NPC naming a creature key of the built-in kind that this install lacks keeps it; uploading a pack that has
    it links the pack to the campaign, so everyone in it sees the stat block."""
    cid = client.post("/api/campaigns", json={"name": "Old Wood"}).json()["id"]
    r = client.post(f"/api/campaigns/{cid}/npcs", json={"name": "Glim", "statblock_key": OLD_KEY["key"]})
    assert r.status_code == 201, r.text
    nid = r.json()["id"]
    r = client.patch(f"/api/npcs/{nid}", json={"name": "Glimmer", "statblock_key": OLD_KEY["key"]})
    assert r.status_code == 200
    bad = client.post(f"/api/campaigns/{cid}/npcs", json={"name": "X", "statblock_key": "pack-x_nope"})
    assert bad.status_code == 422

    with new_client() as other:
        sign_in(other, "owner@example.com")
        key = upload(other, "Wisps", [OLD_KEY])["key"]
    assert db.scalar(select(CampaignPack).where(CampaignPack.campaign_id == cid, CampaignPack.pack_key == key))
    d = client.get(f"/api/compendium/creatures/{OLD_KEY['key']}").json()
    assert d["name"] == "Lantern Wisp" and d["source"] == "Wisps"
    assert packaccess.link_creature_packs(db) == 0  # already linked


def test_no_creatures_at_all(client, monkeypatch):
    """Even with no creatures (no stat blocks, no packs, no homebrew) the NPC generator, NPCs and the Library work."""
    monkeypatch.setattr(catalog, "creatures", lambda: {})
    cid = client.post("/api/campaigns", json={"name": "Bare"}).json()["id"]
    opts = client.get("/api/npcgen/options").json()
    assert opts["cr"] == [] and opts["role"]
    npc = client.post("/api/npcgen/generate", json={"locks": {"race": "orc"}, "seed": 3}).json()
    assert npc["statblock_key"] is None and npc["cr"] == ""
    assert client.post("/api/npcgen/reroll", json={"npc": npc, "field": "role", "seed": 4}).status_code == 200
    saved = client.post(f"/api/campaigns/{cid}/npcgen/save", json={"npc": npc}).json()
    assert saved["statblock_key"] is None and saved["name"] == npc["name"]
    r = client.post(f"/api/campaigns/{cid}/npcs/from-statblock", json={"statblock_key": "srd-2024_bandit"})
    assert r.status_code == 422
    assert client.get("/api/compendium/creatures").json() == []


def test_encounter_with_a_missing_creature_says_so(client, pack_dir):
    upload(client, "Hounds", [MIRE_HOUND])
    cid = client.post("/api/campaigns", json={"name": "Ford"}).json()["id"]
    roster = {"enemy": {"creature_ids": [], "statblocks": [{"statblock_key": MIRE_HOUND["key"], "count": 2}]}}
    r = client.post(f"/api/campaigns/{cid}/encounters", json={"name": "Ambush", "roster": roster})
    assert r.status_code == 201, r.text
    for f in pack_dir.glob("*.json"):  # the pack is taken off the server afterwards
        f.unlink()
    catalog.reload_packs()
    r = client.post(f"/api/encounters/{r.json()['id']}/play")
    assert r.status_code == 422 and MIRE_HOUND["key"] in r.json()["detail"]


def test_statblocks_need_the_basics():
    bad_scores = {**MIRE_HOUND, "ability_scores": {"strength": 3}}
    with pytest.raises(ValueError, match="needs ability_scores"):
        packs.PackFile.model_validate({"name": "Bad", "statblocks": [bad_scores]})
    with pytest.raises(ValueError, match="two stat blocks"):
        packs.PackFile.model_validate({"name": "Bad", "statblocks": [MIRE_HOUND, MIRE_HOUND]})
    with pytest.raises(ValueError, match="needs a key"):
        packs.PackFile.model_validate({"name": "Bad", "statblocks": [{**MIRE_HOUND, "key": "Not A Key"}]})


def test_creature_pack_script_leaves_out_built_in_creatures(client, pack_dir):
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
    import creature_pack

    srd = catalog.creatures()["srd-2024_goblin-warrior"]
    data, skipped = creature_pack.build([srd, MIRE_HOUND], "Field guide", "My own creatures.")
    assert skipped == ["srd-2024_goblin-warrior"]
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        pack = json.loads(zf.read("pack.json"))
    assert pack["name"] == "Field guide" and [s["key"] for s in pack["statblocks"]] == ["my-pack_mire-hound"]
    r = client.post("/api/account/import-file", files={"file": ("guide.tabletpack", data, "x")})
    assert r.status_code == 201, r.text
    _, skipped = creature_pack.build([srd], "Empty")
    assert skipped == ["srd-2024_goblin-warrior"]
