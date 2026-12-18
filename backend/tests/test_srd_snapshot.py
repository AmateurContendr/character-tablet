"""The bundled data must be SRD 5.2.1 (Open5e srd-2024) and nothing else, apart from the two named SRD 5.1 rules
in srd51_supplement.json."""

import json

from app.srd import catalog


def test_meta_names_the_srd_521_document():
    meta = catalog.meta()
    assert meta["documentKey"] == "srd-2024"
    assert meta["documentName"] == "System Reference Document 5.2"
    assert meta["publisher"] == "Wizards of the Coast"
    assert meta["license"] == "CC-BY-4.0"


def _walk_docs(obj):
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k == "document":
                yield v if isinstance(v, str) else v.get("key")
            else:
                yield from _walk_docs(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from _walk_docs(v)


def test_every_entry_is_from_srd_2024():
    for path in sorted(catalog.DATA.glob("*.json")):
        if path.name in ("meta.json", "srd51_supplement.json"):
            continue
        entries = json.loads(path.read_text(encoding="utf-8"))
        assert entries, path.name
        for e in entries:
            assert e["document"] == "srd-2024", (path.name, e.get("key"))
            assert set(_walk_docs(e)) <= {"srd-2024"}, (path.name, e.get("key"))


def test_supplement_holds_only_the_two_named_srd_51_rules():
    entries = json.loads((catalog.DATA / "srd51_supplement.json").read_text(encoding="utf-8"))
    assert sorted(e["key"] for e in entries) == ["srd_coins_exchange-rates", "srd_spellcasting_duration"]
    for e in entries:
        assert e["document"] == "srd-2014" and set(_walk_docs(e)) == {"srd-2014"}


def test_core_tables_parse():
    r = catalog.rules()
    assert r.coin_values_cp == {"cp": 1, "sp": 10, "ep": 50, "gp": 100, "pp": 1000}
    assert len(r.skills) == 18
    assert sorted(r.pb_by_level) == list(range(1, 21))
    assert len(catalog.classes()) == 12
    assert len(catalog.condition_names()) == 15
    assert len(catalog.species()) == 9
