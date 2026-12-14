"""The bundled data must be SRD 5.1 (Open5e srd-2014) and nothing else."""

import json

from app.srd import catalog


def test_meta_names_the_srd_51_document():
    meta = catalog.meta()
    assert meta["documentKey"] == "srd-2014"
    assert meta["documentName"] == "System Reference Document 5.1"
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


def test_every_entry_is_from_srd_2014():
    for path in sorted(catalog.DATA.glob("*.json")):
        if path.name == "meta.json":
            continue
        entries = json.loads(path.read_text())
        assert entries, path.name
        for e in entries:
            assert e["document"] == "srd-2014", (path.name, e.get("key"))
            assert set(_walk_docs(e)) <= {"srd-2014"}, (path.name, e.get("key"))


def test_core_tables_parse():
    r = catalog.rules()
    assert r.coin_values_cp == {"cp": 1, "sp": 10, "ep": 50, "gp": 100, "pp": 1000}
    assert len(r.skills) == 18
    assert sorted(r.pb_by_level) == list(range(1, 21))
    assert len(catalog.classes()) == 12
    assert len(catalog.condition_names()) == 15
