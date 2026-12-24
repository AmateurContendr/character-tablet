import os
import tempfile

# Point the app at a throwaway data dir before it is imported.
_tmp = tempfile.mkdtemp(prefix="campaign-test-")
os.environ["CAMPAIGN_DATA_DIR"] = _tmp
os.environ["CAMPAIGN_DB_URL"] = "sqlite://"
os.environ["AUTH_EXPOSE_LINKS"] = "true"
os.environ["DRAGON_TABLET_SKIP_DOTENV"] = "1"
for _k in ("SMTP_HOST", "PUBLIC_URL", "ALLOW_SIGNUPS"):
    os.environ.pop(_k, None)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.auth import service  # noqa: E402
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.domain.tablerolls import RollNeeded, TableRolls  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture()
def db():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    with SessionLocal() as s:
        yield s


@pytest.fixture()
def coming_soon_ready(monkeypatch):
    """Switch the "Coming soon" add-ons back on for a test, so their code stays covered while they are disabled."""
    from app.services import addons

    monkeypatch.setattr(addons, "COMING_SOON", set())


DM_EMAIL = "dm@example.com"
ORIGIN = "http://localhost:5173"
HEADERS = {"X-Character-Tablet": "1", "Origin": ORIGIN}


def sign_in(c: TestClient, email: str, username: str | None = None, dm: bool = True) -> dict:
    """Request a magic link (exposed in tests) and redeem it; the session cookie stays on the client. A new
    account then gets a user name (from the email unless given), which finishes creating it. Accounts are DMs here
    unless dm=False, so tests about other things can create campaigns (tests/test_roles.py covers the roles)."""
    if dm:
        with SessionLocal() as s:
            service.get_or_create_user(s, service.normalize_email(email)).is_dm = True
            s.commit()
    r = c.post("/api/auth/request-link", json={"identifier": email})
    assert r.status_code == 202, r.text
    token = r.json()["link"].split("token=", 1)[1]
    r = c.post("/api/auth/verify", json={"token": token})
    assert r.status_code == 200, r.text
    me = r.json()
    if me["needs_username"]:
        r = c.post("/api/auth/username", json={"username": username or email.split("@")[0].replace("+", "-")})
        assert r.status_code == 200, r.text
        me = r.json()
    return me


def make_admin(email: str = DM_EMAIL) -> None:
    """Make an account an Admin, as the server tool (app/accounts.py) does."""
    with SessionLocal() as s:
        service.email_owner(s, email).is_admin = True
        s.commit()


def new_client() -> TestClient:
    return TestClient(app, headers=HEADERS)


@pytest.fixture()
def anon(db):
    with new_client() as c:
        yield c


@pytest.fixture()
def client(db):
    """Signed in as the DM."""
    with new_client() as c:
        sign_in(c, DM_EMAIL)
        yield c


@pytest.fixture()
def seeded(db):
    from app.auth import service
    from app.models import Membership
    from app.seed import seed

    c = seed(db)
    db.add(Membership(campaign_id=c.id, user_id=service.get_or_create_user(db, DM_EMAIL).id, role="dm"))
    db.commit()
    return c


@pytest.fixture()
def pack_dir(tmp_path, monkeypatch):
    """Content packs in a temporary folder (test files define their own copy too)."""
    from app.content import packs as content_packs
    from app.srd import catalog

    monkeypatch.setattr(content_packs, "PACKS_DIR", tmp_path / "packs")
    catalog.reload_packs()
    yield tmp_path / "packs"
    monkeypatch.undo()
    catalog.reload_packs()


def roll_through(generate, dice):
    """Answer every prompt of a generator (app.domain.tablerolls) with dice(prompt); returns its result."""
    given = []
    while True:
        try:
            return generate(TableRolls(given))
        except RollNeeded as need:
            given.append((need.prompt.key, dice(need.prompt)))


def roll_all(client, url, body, value=lambda prompt: prompt["low"]):
    """The same over the API: post, answer the next prompt, until the result is in."""
    rolls = []
    while True:
        r = client.post(url, json={**body, "rolls": rolls})
        assert r.status_code == 200, r.text
        if r.json()["next"] is None:
            return r.json()["result"]
        rolls.append({"key": r.json()["next"]["key"], "value": value(r.json()["next"])})
