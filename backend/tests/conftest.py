import os
import tempfile

# Point the app at a throwaway data dir before it is imported.
_tmp = tempfile.mkdtemp(prefix="campaign-test-")
os.environ["CAMPAIGN_DATA_DIR"] = _tmp
os.environ["CAMPAIGN_DB_URL"] = "sqlite://"
os.environ["AUTH_EXPOSE_LINKS"] = "true"
os.environ["CHARACTER_TABLET_SKIP_DOTENV"] = "1"
for _k in ("SMTP_HOST", "PUBLIC_URL", "ALLOW_SIGNUPS"):
    os.environ.pop(_k, None)

import creature_fixtures  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.content import packs as _content_packs  # noqa: E402
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.services import packaccess as _packaccess  # noqa: E402
from app.srd import catalog as _catalog  # noqa: E402

# The app has no built-in creatures: the tests use an invented creature pack (creature_fixtures.py). Its stat
# blocks are merged into whatever packs folder a test uses and seen by every account, the way the old built-in
# stat blocks were; the pack itself isn't listed, so tests of the packs feature see only their own packs.
TEST_CREATURES = f"pack-{_content_packs.slug(creature_fixtures.PACK_NAME)}"
_TEST_PACK = _content_packs.PackFile.model_validate(creature_fixtures.pack())
_load = _content_packs.load
REAL_LOAD = _load  # the plain loader, for tests of a server with no creature pack


def _load_with_test_creatures(directory=None):
    out = _load(directory)
    out.creatures += [_content_packs._statblock(_TEST_PACK.name, TEST_CREATURES, s) for s in _TEST_PACK.statblocks]
    return out


_content_packs.load = _load_with_test_creatures
_catalog.reload_packs()
_visible = _packaccess.visible
_packaccess.visible = lambda db, user_id: _visible(db, user_id) | {TEST_CREATURES}


@pytest.fixture()
def db():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    with SessionLocal() as s:
        yield s


DM_EMAIL = "dm@example.com"
ORIGIN = "http://localhost:5173"
HEADERS = {"X-Character-Tablet": "1", "Origin": ORIGIN}


def sign_in(c: TestClient, email: str, username: str | None = None) -> dict:
    """Request a magic link (exposed in tests) and redeem it; the session cookie stays on the client. A new
    account then gets a user name (from the email unless given), which finishes creating it."""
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
