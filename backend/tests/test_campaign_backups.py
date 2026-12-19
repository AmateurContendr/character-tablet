from datetime import timedelta
from io import BytesIO
from zipfile import ZipFile

from app.models import Campaign, now
from app.services import campaign_backups as backups


def test_idle_versions(client, seeded, db, monkeypatch):
    url = f"/api/campaigns/{seeded.id}/backups"

    def versions():
        return client.get(url).json()["backups"]

    start = now()
    backups.save_due(start + timedelta(minutes=59))
    assert versions() == []
    backups.save_due(start + timedelta(hours=1))
    first = versions()
    assert len(first) == 1
    backups.save_due(start + timedelta(days=2))
    assert versions() == first
    with ZipFile(BytesIO(client.get(f"{url}/{first[0]['id']}").content)) as z:
        assert "campaign.json" in z.namelist()
        assert z.testzip() is None

    preview = client.get(f"{url}/{first[0]['id']}?preview=true").json()
    assert preview["name"] == seeded.name and preview["characters"]
    for i in range(2):
        seeded.name = f"Revised {i}"
        db.commit()
        before = versions()
        backups.save_due(seeded.updated_at + timedelta(minutes=59))
        assert versions() == before
        with monkeypatch.context() as patch:
            patch.setattr(backups.tabletfiles, "campaign_file", lambda *_: b"broken archive")
            backups.save_due(seeded.updated_at + timedelta(hours=1))
            assert versions() == before
        backups.save_due(seeded.updated_at + timedelta(hours=1))
        assert len(versions()) == 2
        assert versions()[1] == before[0]
    assert client.get(f"{url}/{first[0]['id']}").status_code == 404
    other = client.post("/api/campaigns", json={"name": "Other"}).json()["id"]
    assert client.get(f"/api/campaigns/{other}/backups/{versions()[0]['id']}").status_code == 404
    assert client.get(f"{url}/{versions()[1]['id']}?preview=true").json()["name"] == "Revised 0"
    db.delete(db.get(Campaign, other))
    db.commit()
