"""deploy/linux/cloudflare_gate.py (the guided setup's Cloudflare part), against a small stand-in for the API."""

import importlib.util
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "deploy" / "linux" / "cloudflare_gate.py"
spec = importlib.util.spec_from_file_location("cloudflare_gate", SCRIPT)
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)

ARGS = ["acc", "tablet.example.com", "Owner@Example.com"]


class FakeCloudflare:
    def __init__(self):
        self.org = None
        self.can_make_org = True
        self.refuse = False
        paths = ("/access/identity_providers", "/gateway/lists", "/access/policies", "/access/apps")
        self.rows = {k: [] for k in paths}
        self.items = {}

    def call(self, _self, method, path, body=None):
        path = path.split("?")[0]
        if self.refuse:
            raise gate.Refused("403")
        if path == "/access/organizations":
            if method == "POST":
                if not self.can_make_org:
                    raise gate.Failed("not enabled")
                self.org = body
            if self.org is None:
                raise gate.Failed("404")
            return {"result": self.org}
        if path.startswith("/gateway/lists/"):
            list_id = path.split("/")[3]
            if method == "PATCH":
                self.items[list_id] += body["append"]
            return {"result": self.items[list_id]}
        rows = self.rows[path]
        if method == "GET":
            return {"result": rows, "result_info": {"total_count": len(rows)}}
        row = {**body, "id": f"{path}#{len(rows)}"}
        if path == "/gateway/lists":
            row["id"] = f"list{len(rows)}"
            self.items[row["id"]] = row.pop("items")
        rows.append(row)
        return {"result": row}


@pytest.fixture
def cf(monkeypatch):
    fake = FakeCloudflare()
    monkeypatch.setenv("CF_API_TOKEN", "t")
    monkeypatch.setattr(gate.Cloudflare, "call", lambda self, *a: fake.call(self, *a))
    return fake


def test_makes_the_gate_and_leaves_only_the_join_page_open(cf, capsys):
    assert gate.main(ARGS) == 0
    assert capsys.readouterr().out == "list0\n"
    assert [i["value"] for i in cf.items["list0"]] == ["owner@example.com"]
    policies = {p["id"]: p for p in cf.rows["/access/policies"]}
    rules = {a["domain"]: policies[a["policies"][0]["id"]] for a in cf.rows["/access/apps"]}
    assert rules["tablet.example.com"]["decision"] == "allow"
    assert rules["tablet.example.com"]["include"] == [{"email_list": {"id": "list0"}}]
    assert rules["tablet.example.com/api/join"]["decision"] == "bypass"
    assert len(rules) == 2


def test_running_again_changes_nothing(cf):
    assert gate.main(ARGS) == 0
    before = {k: len(v) for k, v in cf.rows.items()}
    assert gate.main(ARGS) == 0
    assert {k: len(v) for k, v in cf.rows.items()} == before
    assert len(cf.items["list0"]) == 1


def test_an_existing_app_with_other_rules_is_left_alone(cf, capsys):
    cf.rows["/access/apps"].append({"id": "x", "name": "Mine", "domain": "tablet.example.com", "policies": []})
    assert gate.main(ARGS) == 1
    assert "already has an Access application" in capsys.readouterr().err
    assert len(cf.rows["/access/apps"]) == 1


def test_exit_codes_tell_the_script_what_to_ask(cf):
    cf.can_make_org = False
    assert gate.main(ARGS) == 3
    cf.refuse = True
    assert gate.main(ARGS) == 2
