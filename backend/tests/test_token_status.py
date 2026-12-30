"""deploy/linux/token_status.py (the setup wizard's token check), with the outside services replaced."""

import importlib.util
import smtplib
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from threading import Thread

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "deploy" / "linux" / "token_status.py"
spec = importlib.util.spec_from_file_location("token_status", SCRIPT)
ts = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ts)

CF = {"CF_API_TOKEN": "SECRET", "CF_ACCOUNT_ID": "acc", "CF_ACCESS_LIST_ID": "list"}
GOOGLE = {"GOOGLE_CLIENT_ID": "id", "GOOGLE_CLIENT_SECRET": "SECRET", "PUBLIC_URL": "https://t.example.com"}
GMAIL = {"SMTP_HOST": "smtp.example.com", "SMTP_USERNAME": "dm@example.com", "SMTP_PASSWORD": "SECRET"}


def answer(monkeypatch, *rules, default=(200, {}, "")):
    """rules: (end of the address, (status, body, location)); the first match wins."""

    def fetch(url, headers=None, form=None):
        return next((a for end, a in rules if url.endswith(end)), default)

    monkeypatch.setattr(ts, "fetch", fetch)


def active(**extra):
    return 200, {"result": {"status": "active", **extra}}, ""


@pytest.mark.parametrize(
    "rules, state, words",
    [
        ([("/user/tokens/verify", active())], ts.OK, "doesn't expire"),
        ([("/user/tokens/verify", active(expires_on="2027-01-02T00:00:00Z"))], ts.OK, "Expires 2027-01-02"),
        # an account's own token isn't known at the person's address
        ([("/user/tokens/verify", (401, {}, "")), ("/accounts/acc/tokens/verify", active())], ts.OK, "accepts"),
        ([("/tokens/verify", (401, {}, ""))], ts.BAD, "doesn't accept"),
        ([("/tokens/verify", (200, {"result": {"status": "expired"}}, ""))], ts.BAD, "expired"),
        ([("/tokens/verify", (503, {}, ""))], ts.UNSURE, "503"),
        ([("/tokens/verify", active()), ("/access/apps", (403, {}, ""))], ts.BAD, "Access: Apps"),
        ([("/tokens/verify", active()), ("/lists/list", (404, {}, ""))], ts.BAD, "list was deleted"),
    ],
)
def test_cloudflare(monkeypatch, rules, state, words):
    answer(monkeypatch, *rules)
    got, text = ts.check_cloudflare(CF)
    assert got == state and words in text


@pytest.mark.parametrize(
    "keys, aud, state",
    [([{}], "mine", ts.OK), ([], "mine", ts.BAD), ([{}], "older", ts.BAD)],
)
def test_one_sign_in(monkeypatch, keys, aud, state):
    apps = (200, {"result": [{"aud": "mine"}]}, "")
    answer(monkeypatch, ("/access/certs", (200, {"keys": keys}, "")), ("?per_page=100", apps))
    assert ts.check_sign_in(CF)[0] == ts.OFF
    env = {**CF, "CF_ACCESS_TEAM_DOMAIN": "team.cloudflareaccess.com", "CF_ACCESS_AUD": aud}
    assert ts.check_sign_in(env)[0] == state


def test_invisible_characters_in_the_saved_token_are_reported():
    got, text = ts.check_cloudflare({**CF, "CF_API_TOKEN": "\x16SECRET"})
    assert got == ts.BAD and "invisible" in text and "SECRET" not in text


@pytest.mark.parametrize(
    "error, state",
    [("invalid_client", ts.BAD), ("redirect_uri_mismatch", ts.BAD), ("invalid_grant", ts.OK), ("new_one", ts.UNSURE)],
)
def test_google(monkeypatch, error, state):
    answer(monkeypatch, default=(400, {"error": error}, ""))
    assert ts.check_google(GOOGLE)[0] == state


@pytest.mark.parametrize(
    "reply, state, words",
    [
        ((302, {}, "https://team.cloudflareaccess.com/cdn-cgi/access/login"), ts.OK, "gate is in front"),
        ((200, {}, ""), ts.UNSURE, "without a Cloudflare gate"),
        ((530, {}, ""), ts.BAD, "530"),
    ],
)
def test_address(monkeypatch, reply, state, words):
    answer(monkeypatch, default=reply)
    got, text = ts.check_address(GOOGLE)
    assert got == state and words in text


@pytest.mark.parametrize(
    "choice, reply, state",
    [
        ("", (200, {"app": "dragon-tablet"}, ""), ts.OFF),
        ("true", (200, {"app": "dragon-tablet"}, ""), ts.OK),
        ("true", (302, {}, "https://team.cloudflareaccess.com/"), ts.BAD),
        ("true", (404, {}, ""), ts.BAD),
    ],
)
def test_button(monkeypatch, choice, reply, state):
    answer(monkeypatch, default=reply)
    assert ts.check_button({**GOOGLE, "FRONT_PAGE_SIGN_IN": choice})[0] == state


@pytest.mark.parametrize(
    "reply, state",
    [
        ((200, {"address": "t.example.com"}, ""), ts.OK),
        ((200, {"address": "other.example.com"}, ""), ts.BAD),
        ((404, {"error": "unknown"}, ""), ts.BAD),
        ((500, {}, ""), ts.UNSURE),
    ],
)
def test_button_checks_the_name(monkeypatch, reply, state):
    answer(monkeypatch, ("/api/names/grik", reply), default=(200, {"app": "dragon-tablet"}, ""))
    assert ts.check_button({**GOOGLE, "FRONT_PAGE_SIGN_IN": "true", "FRONT_PAGE_NAME": "grik"})[0] == state


@pytest.mark.parametrize(
    "error, state",
    [(None, ts.OK), (smtplib.SMTPAuthenticationError(535, b"no"), ts.BAD), (OSError("timed out"), ts.UNSURE)],
)
def test_gmail(monkeypatch, error, state):
    class Server:
        def __init__(self, *a, **k): ...
        def __enter__(self):
            return self

        def __exit__(self, *a): ...
        def starttls(self, context): ...
        def login(self, user, password):
            if error:
                raise error

    monkeypatch.setattr(ts.smtplib, "SMTP", Server)
    assert ts.check_gmail(GMAIL)[0] == state


def test_gmail_without_a_password_is_broken():
    got, text = ts.check_gmail({**GMAIL, "SMTP_PASSWORD": ""})
    assert got == ts.BAD and "No password" in text


def test_tunnel(monkeypatch, tmp_path):
    monkeypatch.setattr(ts, "CONF", tmp_path)
    assert ts.check_tunnel({})[0] == ts.OFF
    (tmp_path / "tunnel.env").write_text("TUNNEL_TOKEN=SECRET\n")
    monkeypatch.setattr(ts, "service_active", lambda: False)
    assert ts.check_tunnel({})[0] == ts.BAD


@pytest.mark.parametrize("status, connections, state", [(200, 4, ts.OK), (503, 0, ts.BAD)])
def test_running_tunnel_says_if_it_is_connected(monkeypatch, tmp_path, status, connections, state):
    class Ready(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(status)
            self.end_headers()
            self.wfile.write(b'{"readyConnections":%d}' % connections)

        def log_message(self, *a): ...

    server = HTTPServer(("127.0.0.1", 0), Ready)
    Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(ts, "CONF", tmp_path)
    monkeypatch.setattr(ts, "METRICS_PORTS", [server.server_port])
    monkeypatch.setattr(ts, "service_active", lambda: True)
    (tmp_path / "tunnel.env").write_text("TUNNEL_TOKEN=SECRET\n")
    try:
        assert ts.check_tunnel({})[0] == state
    finally:
        server.shutdown()
        server.server_close()


def test_nothing_set_up_is_not_a_failure(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(ts, "CONF", tmp_path)
    (tmp_path / "env").write_text("PUBLIC_URL=http://192.0.2.1:8000\nGOOGLE_CLIENT_ID=\n")
    assert ts.main([]) == 0
    assert capsys.readouterr().out.count(ts.OFF) == len(ts.CHECKS)


def test_new_token_is_tried_and_never_printed(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(ts, "CONF", tmp_path)
    (tmp_path / "env").write_text("CF_API_TOKEN=OLD\nCF_ACCOUNT_ID=acc\n")
    monkeypatch.setenv("NEW_CF_API_TOKEN", "SECRET")
    used = []

    def fetch(url, headers=None, form=None):
        used.append(headers["Authorization"])
        return 401, {}, ""

    monkeypatch.setattr(ts, "fetch", fetch)
    assert ts.main(["cloudflare"]) == 1
    assert set(used) == {"Bearer SECRET"}
    assert "SECRET" not in capsys.readouterr().out


def test_unreachable_service_is_not_called_broken(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(ts, "CONF", tmp_path)
    (tmp_path / "env").write_text("CF_API_TOKEN=SECRET\n")

    def fetch(*a, **k):
        raise ts.Unreachable("timed out")

    monkeypatch.setattr(ts, "fetch", fetch)
    assert ts.main(["cloudflare"]) == 2
    assert ts.UNSURE in capsys.readouterr().out
