"""Creatures come from content packs (the repository holds no stat blocks): a pack's `statblocks`, a server with no
creature pack at all, and older campaigns whose NPCs use the creature keys the app once had built in."""

import io
import json
import zipfile

import pytest
from conftest import REAL_LOAD, new_client, sign_in
from creature_fixtures import sb
from sqlalchemy import select

from app.content import packs
from app.models import NPC, CampaignPack
from app.services import packaccess
from app.srd import catalog


@pytest.fixture()
def no_creatures(monkeypatch, tmp_path):
    """A server with no creature pack (and no other packs)."""
    monkeypatch.setattr(packs, "PACKS_DIR", tmp_path / "packs")
    monkeypatch.setattr(packs, "load", REAL_LOAD)
    catalog.reload_packs()
    yield tmp_path / "packs"
    monkeypatch.undo()
    catalog.reload_packs()


def creature_pack(name: str, blocks: list[dict]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("pack.json", json.dumps({"name": name, "statblocks": blocks}))
    return buf.getvalue()


OWLBEAR = sb("srd-2024_owlbear", "Owlbear", "Monstrosity", "Large", 3, 13, 59, (20, 12, 17, 3, 12, 7), reach=5)


def test_no_creature_pack_npc_generator_and_npcs_still_work(client, no_creatures):
    assert catalog.creatures() == {}
    cid = client.post("/api/campaigns", json={"name": "Bare"}).json()["id"]
    opts = client.get("/api/npcgen/options").json()
    assert opts["cr"] == [] and opts["role"]
    npc = client.post("/api/npcgen/generate", json={"locks": {"race": "orc"}, "seed": 3}).json()
    assert npc["statblock_key"] is None and npc["cr"] == ""
    assert client.post("/api/npcgen/reroll", json={"npc": npc, "field": "role", "seed": 4}).status_code == 200
    saved = client.post(f"/api/campaigns/{cid}/npcgen/save", json={"npc": npc}).json()
    assert saved["statblock_key"] is None and saved["name"] == npc["name"]
    r = client.post(f"/api/campaigns/{cid}/npcs/from-statblock", json={"statblock_key": "srd-2024_bandit"})
    assert r.status_code == 422 and "creature pack" in r.json()["detail"]
    assert client.get("/api/compendium/creatures").json() == []


def test_sample_campaign_seeds_without_creatures(db, no_creatures):
    from app.seed import seed

    c = seed(db)
    npcs = db.scalars(select(NPC).where(NPC.campaign_id == c.id)).all()
    assert npcs and all(n.statblock_key is None for n in npcs)


def test_encounter_with_a_missing_creature_says_so(client, db):
    cid = client.post("/api/campaigns", json={"name": "Ford"}).json()["id"]
    roster = {"enemy": {"creature_ids": [], "statblocks": [{"statblock_key": "srd-2024_bandit", "count": 2}]}}
    eid = client.post(f"/api/campaigns/{cid}/encounters", json={"name": "Ambush", "roster": roster}).json()["id"]
    # The creature pack is taken off the server afterwards.
    saved = dict(catalog.creatures())
    real = catalog.creatures
    catalog.creatures = lambda: {k: v for k, v in saved.items() if k != "srd-2024_bandit"}  # type: ignore
    try:
        r = client.post(f"/api/encounters/{eid}/play")
        assert r.status_code == 422 and "srd-2024_bandit" in r.json()["detail"]
    finally:
        catalog.creatures = real  # type: ignore


def test_statblocks_need_the_basics():
    with pytest.raises(ValueError, match="needs ability_scores"):
        packs.PackFile.model_validate({"name": "Bad", "statblocks": [{**OWLBEAR, "ability_scores": {"strength": 3}}]})
    with pytest.raises(ValueError, match="two stat blocks"):
        packs.PackFile.model_validate({"name": "Bad", "statblocks": [OWLBEAR, OWLBEAR]})
    with pytest.raises(ValueError, match="needs a key"):
        packs.PackFile.model_validate({"name": "Bad", "statblocks": [{**OWLBEAR, "key": "Not A Key"}]})


def test_older_campaigns_find_their_creatures_once_a_pack_has_them(client, db, no_creatures):
    """An NPC made when the creature was built in keeps its key; uploading a pack with that key links the pack to
    the campaign, so everyone in it sees the stat block again."""
    cid = client.post("/api/campaigns", json={"name": "Old Wood"}).json()["id"]
    # Older campaign data: the key is allowed although no pack has it yet.
    r = client.post(f"/api/campaigns/{cid}/npcs", json={"name": "Hoot", "statblock_key": "srd-2024_owlbear"})
    assert r.status_code == 201, r.text
    nid = r.json()["id"]
    assert (
        client.patch(f"/api/npcs/{nid}", json={"name": "Hooter", "statblock_key": "srd-2024_owlbear"}).status_code
        == 200
    )
    assert (
        client.post(f"/api/campaigns/{cid}/npcs", json={"name": "X", "statblock_key": "pack-x_nope"}).status_code == 422
    )

    with new_client() as other:
        sign_in(other, "owner@example.com")
        r = other.post(
            "/api/account/import-file",
            files={"file": ("creatures.tabletpack", creature_pack("My creatures", [OWLBEAR]), "x")},
        )
        assert r.status_code == 201, r.text
        assert r.json()["pack"]["counts"]["creatures"] == 1
    key = "pack-my-creatures"
    assert catalog.creatures()["srd-2024_owlbear"]["document"] == key
    assert db.scalar(select(CampaignPack).where(CampaignPack.campaign_id == cid, CampaignPack.pack_key == key))
    d = client.get("/api/compendium/creatures/srd-2024_owlbear").json()
    assert d["name"] == "Owlbear" and d["source"] == "My creatures"
    assert packaccess.link_creature_packs(db) == 0  # already linked


def test_creature_pack_script_builds_an_importable_pack(client, no_creatures, tmp_path):
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
    import creature_pack

    data = creature_pack.build([OWLBEAR], "Field guide", "Stat blocks for my table.")
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        pack = json.loads(zf.read("pack.json"))
    assert pack["name"] == "Field guide" and [s["key"] for s in pack["statblocks"]] == ["srd-2024_owlbear"]
    assert "Creative Commons" in pack["description"]
    r = client.post("/api/account/import-file", files={"file": ("guide.tabletpack", data, "x")})
    assert r.status_code == 201, r.text
    assert client.get("/api/compendium/creatures").json()[0]["name"] == "Owlbear"
    with pytest.raises(SystemExit):
        creature_pack.build([{**OWLBEAR, "document": "someone-else"}], "Bad", "")
