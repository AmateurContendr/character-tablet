"""deploy/linux/cloudflare_gate.py (the guided setup's Cloudflare part), against a small stand-in for the API."""

import importlib.util
import io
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
        self.no_org, self.no_org_status = "404", 404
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
                    raise gate.Failed("not enabled", 400)
                self.org = body
            if self.org is None:
                raise gate.Failed(self.no_org, self.no_org_status)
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


def test_find_gives_what_the_app_needs_to_trust_the_gate(cf, capsys):
    assert gate.main(["--find", "acc", "tablet.example.com"]) == 1  # no gate yet
    assert gate.main(ARGS) == 0
    cf.org["auth_domain"] = "team.cloudflareaccess.com"
    for i, app in enumerate(cf.rows["/access/apps"]):
        app["aud"] = f"aud{i}"
    capsys.readouterr()
    assert gate.main(["--find", "acc", "tablet.example.com"]) == 0
    assert capsys.readouterr().out == "team.cloudflareaccess.com\naud0\n"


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


def test_zero_trust_never_switched_on_is_switched_on(cf):
    # A new account answers 403 with this text (alchemy-run/alchemy#4299), not 404.
    cf.no_org, cf.no_org_status = f"403 {gate.NOT_ENABLED}: Access is not enabled.", 403
    assert gate.main(ARGS) == 0


def test_a_garbled_token_is_not_mistaken_for_zero_trust_being_off(cf, capsys):
    cf.no_org, cf.no_org_status = "GET /access/organizations: 400 Bad Request", 400
    assert gate.main(ARGS) == 2
    assert "400 Bad Request" in capsys.readouterr().err
    assert cf.org is None


@pytest.mark.parametrize(
    "raw, words",
    [
        (b'{"errors":[{"code":6003,"message":"Invalid request headers"}]}', "Invalid request headers (code 6003)"),
        (b"<html><h1>400 Bad Request</h1></html>", "400 Bad Request"),
        (b'{"errors":[],"result":null}', '{"errors":[],"result":null}'),
        (b"", "an empty answer"),
    ],
)
def test_error_text_is_never_dropped(raw, words):
    assert gate.reason(raw) == words


def http_error(monkeypatch, status, raw):
    def urlopen(*a, **k):
        raise gate.urllib.error.HTTPError("u", status, "", {}, io.BytesIO(raw))

    monkeypatch.setattr(gate.urllib.request, "urlopen", urlopen)
    return gate.Cloudflare("acc", "t")


def test_not_enabled_and_no_permission_are_told_apart(monkeypatch):
    raw = b'{"errors":[{"code":9999,"message":"access.api.error.not_enabled: Access is not enabled."}]}'
    with pytest.raises(gate.Failed) as e:
        http_error(monkeypatch, 403, raw).call("GET", "/access/organizations")
    assert e.value.status == 403
    with pytest.raises(gate.Refused):
        http_error(monkeypatch, 403, b'{"errors":[{"code":10000,"message":"Authentication error"}]}').call("GET", "/x")
