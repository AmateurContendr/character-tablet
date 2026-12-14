import os
import tempfile

# Point the app at a throwaway data dir before it is imported.
_tmp = tempfile.mkdtemp(prefix="campaign-test-")
os.environ["CAMPAIGN_DATA_DIR"] = _tmp
os.environ["CAMPAIGN_DB_URL"] = "sqlite://"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture()
def db():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    with SessionLocal() as s:
        yield s


@pytest.fixture()
def client(db):
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def seeded(db):
    from app.seed import seed

    c = seed(db)
    db.commit()
    return c
