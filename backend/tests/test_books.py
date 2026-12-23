"""Library › My books: reading files into chapters, and nobody but the owner seeing them. All text here is invented."""

import io
import json
import zipfile

import pytest
from conftest import new_client, sign_in

from app.content import bookfile

MD = """# The Lantern Road

A short foreword.

## Chapter 1: The Ferry

The ferryman **Oswin** waits.

### The dock

> Fog rolls over the water.

## Chapter 2: The Mill

| d4 | Sound |
| --- | --- |
| 1 | Creaking |
"""

PAGE = """<!doctype html><html><head><title>The Mill &amp; the Marsh</title><style>p{}</style></head><body>
<header>Site menu</header><nav><a href="/">Home</a></nav>
<main><h1>The Mill</h1><p>A <b>tall</b> mill,<br>long <a href="x">empty</a>.</p>
<h2>Cellar</h2><aside><p>Water drips.</p></aside><ul><li><p>A rope</p></li><li>A lamp</li></ul>
<h2>Loft</h2><table><tr><th>d4</th><th>Sound</th></tr><tr><td>1</td><td><p>Creak|ing</p></td></tr></table>
<script>alert(1)</script></main><footer>Cookies</footer></body></html>"""


def pdf(pages: list[str], outline: list[tuple[str, int]] = ()) -> bytes:
    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    w = PdfWriter()
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })
    for text in pages:
        page = w.add_blank_page(300, 300)
        page[NameObject("/Resources")] = DictionaryObject({
            NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})
        })
        s = DecodedStreamObject()
        s.set_data(b"BT /F1 12 Tf 20 200 Td (" + text.encode() + b") Tj ET" if text else b"")
        page[NameObject("/Contents")] = w._add_object(s)
    for title, n in outline:
        w.add_outline_item(title=title, page_number=n)
    buf = io.BytesIO()
    w.write(buf)
    return buf.getvalue()


def up(c, name: str, data: bytes | str, **form):
    raw = data.encode() if isinstance(data, str) else data
    return c.post("/api/books/upload", files={"file": (name, raw)}, data=form)


def test_markdown_splits_into_chapters(client):
    r = up(client, "lantern.md", MD)
    assert r.status_code == 201, r.text
    book = r.json()
    assert book["title"] == "The Lantern Road"
    assert [c["title"] for c in book["chapters"]] == ["The Lantern Road", "Chapter 1: The Ferry", "Chapter 2: The Mill"]
    ch = client.get(f"/api/books/{book['id']}/chapters/{book['chapters'][1]['id']}")
    assert "**Oswin**" in ch.json()["body"] and "no-store" in ch.headers["cache-control"]


def test_saved_web_page_keeps_the_text_only():
    title, chapters = bookfile.read_book("mill.html", PAGE.encode())
    assert title == "The Mill"
    assert [c[0] for c in chapters] == ["The Mill", "Cellar", "Loft"]
    text = "\n".join(b for _, b in chapters)
    assert "A **tall** mill," in text and "long empty." in text
    assert "> Water drips." in text and "- A rope\n- A lamp" in text
    assert "| d4 | Sound |\n| --- | --- |\n| 1 | Creak/ing |" in text
    for gone in ("Site menu", "Home", "Cookies", "alert", "<"):
        assert gone not in text


def test_pasted_rich_text(client):
    r = client.post("/api/books/from-html", json={"html": "<h3>Tavern</h3><p>Loud &amp; <i>warm</i></p>"})
    assert r.json() == {"text": "### Tavern\n\nLoud & *warm*"}


def test_pdf_uses_bookmarks_or_page_ranges():
    _, ch = bookfile.read_book("a.pdf", pdf(["Cover", "The ferry", "The mill"], [("Ferry", 1), ("Mill", 2)]))
    assert ch == [("Front pages", "Cover"), ("Ferry", "The ferry"), ("Mill", "The mill")]
    title, ch = bookfile.read_book("Long_road.pdf", pdf([f"Page {i}" for i in range(12)]))
    assert title == "Long road" and [t for t, _ in ch] == ["Pages 1 to 10", "Pages 11 to 12"]


@pytest.mark.parametrize(
    ("name", "data", "says"),
    [
        ("a.pdf", b"not a pdf", "Upload a PDF"),
        ("a.pdf", b"%PDF-1.7 rubbish", "damaged"),
        ("a.docx", "zip", "Upload a PDF"),
        ("a.txt", b"  \n ", "no readable text"),
        ("a.html", b"<nav>only a menu</nav>", "no readable text"),
        ("scan.pdf", None, "pictures of pages"),
    ],
)
def test_files_that_cannot_be_read(client, name, data, says):
    if data == "zip":
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("word/document.xml", "<x/>")
        data = buf.getvalue()
    r = up(client, name, pdf(["", ""]) if data is None else data)
    assert r.status_code == 422 and says in r.json()["detail"]
    assert client.get("/api/books").json() == []


def test_paste_edit_move_search_and_delete(client):
    b = client.post("/api/books", json={"title": "Marsh"}).json()
    url = f"/api/books/{b['id']}"
    client.post(f"{url}/chapters", json={"title": "Arrival", "body": "## Dock\n\nThe *old* ferry."})
    b = client.post(f"{url}/chapters", json={"body": "## One\n\nA reed.\n\n## Two\n\nA ferry sinks."}).json()
    assert [c["title"] for c in b["chapters"]] == ["Arrival", "One", "Two"]
    two = b["chapters"][2]["id"]
    b = client.patch(f"{url}/chapters/{two}", json={"move": -1, "title": "Two!"}).json()
    assert [c["title"] for c in b["chapters"]] == ["Arrival", "Two!", "One"]
    hits = client.get(f"{url}/search", params={"q": "old FERRY"}).json()["results"]
    assert [(h["title"], h["match"]) for h in hits] == [("Arrival", "old ferry")]
    assert len(client.get(f"{url}/search", params={"q": "ferry"}).json()["results"]) == 2
    assert client.delete(f"{url}/chapters/{two}").json()["chapters"][-1]["title"] == "One"
    assert up(client, "more.txt", "Extra", book_id=b["id"]).json()["chapters"][-1]["title"] == "more"
    assert client.delete(url).status_code == 204
    assert client.get("/api/books").json() == []


def test_only_the_owner_can_reach_a_book(client, seeded, db):
    from app.auth import service
    from app.models import Book, BookChapter, Membership, Player, User
    from app.services import account_delete

    book = up(client, "lantern.md", MD).json()
    url, ch = f"/api/books/{book['id']}", book["chapters"][0]["id"]
    player = db.query(Player).filter_by(campaign_id=seeded.id).first()
    pal = service.get_or_create_user(db, "pal@example.com")
    db.add(Membership(campaign_id=seeded.id, user_id=pal.id, role="player", player_id=player.id))
    db.commit()
    with new_client() as other:  # a player in the owner's own campaign
        assert other.get("/api/books").status_code == 401
        sign_in(other, "pal@example.com")
        assert other.get("/api/books").json() == []
        for method, path, body in [
            ("GET", url, None), ("GET", f"{url}/chapters/{ch}", None), ("GET", f"{url}/download", None),
            ("GET", f"{url}/search?q=ferry", None), ("PATCH", url, {"title": "Mine"}), ("DELETE", url, None),
            ("POST", f"{url}/chapters", {"body": "x"}), ("PATCH", f"{url}/chapters/{ch}", {"title": "x"}),
            ("DELETE", f"{url}/chapters/{ch}", None),
        ]:
            assert other.request(method, path, json=body).status_code == 404, (method, path)
        assert up(other, "x.txt", "x", book_id=book["id"]).status_code == 404
        # A chapter can't be reached through a book of one's own either.
        own = other.post("/api/books", json={"title": "Own"}).json()["id"]
        assert other.get(f"/api/books/{own}/chapters/{ch}").status_code == 404
    db.expire_all()
    account_delete.delete_account(db, db.query(User).filter_by(email="dm@example.com").one())
    assert db.query(Book).filter_by(id=book["id"]).count() == 0
    assert db.query(BookChapter).count() == 0


# ---- Book packs ----------------------------------------------------------------------------------------------------

PACK = {
    "name": "ignored",
    "creatures": [{"name": "Lantern Wisp", "type": "Fey", "challenge_rating": "1", "portrait": "pictures/wisp.png"}],
    "items": [{"name": "Oswin's Bell", "type": "Wondrous item", "cost_gp": 40, "description": "Rings twice."}],
    "spells": [{"name": "Fogstep", "level": 2}],
}


def bookpack(title="The Lantern Road", pack=PACK, chapters=(("The Ferry", "Oswin waits."), ("The Mill", "It turns.")),
             **book) -> bytes:
    from tests.test_mappacks import png

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        refs = [{"title": t, "file": f"chapters/{i}.md"} for i, (t, _) in enumerate(chapters)]
        zf.writestr("book.json", json.dumps({
            "format": "dungeon-tablet-book/1", "title": title, "chapters": refs, **book,
        }))
        for i, (_, text) in enumerate(chapters):
            zf.writestr(f"chapters/{i}.md", text)
        if pack is not None:
            zf.writestr("pack.json", json.dumps(pack))
            zf.writestr("pictures/wisp.png", png(8, 8))
    return buf.getvalue()


def names(c, tab: str, q: str) -> list[str]:
    return [r["name"] for r in c.get(f"/api/compendium/{tab}", params={"q": q}).json()]


def test_book_pack_brings_text_and_library_entries_and_can_be_downloaded(client, pack_dir):
    r = up(client, "lantern.bookpack", bookpack())
    assert r.status_code == 201, r.text
    book = r.json()
    assert [c["title"] for c in book["chapters"]] == ["The Ferry", "The Mill"]
    assert book["library"]["counts"] == {"creatures": 1, "items": 1, "spells": 1}
    row = client.get("/api/compendium/creatures", params={"q": "lantern"}).json()[0]
    assert row["source"] == "The Lantern Road"
    portrait = client.get(f"/api/compendium/creatures/{row['key']}").json()["portrait"]
    assert client.get(portrait).status_code == 200

    # The same book again: refused, then replaced (one book, one set of entries).
    newer = bookpack(chapters=[("The Ferry", "Oswin left.")], pack={**PACK, "spells": []})
    assert up(client, "l.bookpack", newer).status_code == 409
    assert client.post("/api/account/import-file", files={"file": ("l", newer)}).status_code == 409
    again = up(client, "l.bookpack", newer, replace="true").json()
    assert again["id"] == book["id"] and len(again["chapters"]) == 1 and "spells" not in again["library"]["counts"]
    assert names(client, "creatures", "lantern") == ["Lantern Wisp"]

    # Without the original file: download, delete, upload the download.
    r = client.get(f"/api/books/{book['id']}/download")
    assert 'filename="the-lantern-road.bookpack"' in r.headers["content-disposition"]
    assert client.delete(f"/api/books/{book['id']}").status_code == 204
    assert names(client, "creatures", "lantern") == [] and not list(pack_dir.glob("*.json"))
    back = client.post("/api/account/import-file", files={"file": ("l.bookpack", r.content)}).json()
    assert back["kind"] == "book"
    b = client.get(f"/api/books/{back['book']['id']}").json()
    assert b["library"]["counts"] == {"creatures": 1, "items": 1}
    assert client.get(f"/api/books/{b['id']}/chapters/{b['chapters'][0]['id']}").json()["body"] == "Oswin left."
    row = client.get("/api/compendium/creatures", params={"q": "lantern"}).json()[0]
    assert client.get(client.get(f"/api/compendium/creatures/{row['key']}").json()["portrait"]).status_code == 200


def test_book_pack_leaves_a_content_pack_of_the_same_name_alone(client, pack_dir):
    r = client.post("/api/compendium/packs", json={"name": "The Lantern Road", "items": [{"name": "Reed Boat"}]})
    assert r.status_code == 201, r.text
    up(client, "l.bookpack", bookpack())
    assert names(client, "items", "reed boat") == ["Reed Boat"] and names(client, "items", "bell") != []


@pytest.mark.parametrize(
    ("data", "says"),
    [
        (lambda: bookpack(format="other/1"), "format"),
        (lambda: bookpack(chapters=[("Empty", " ")]), "is empty"),
        (lambda: bookpack(chapters=[]), "chapters"),
        (lambda: bookpack(pack={"name": "x", "creatures": [{"nme": "x"}]}), "pack.json"),
        (lambda: bookpack(pack={"name": "x", "includes": ["Other"]}), "includes"),
    ],
)
def test_bad_book_packs_store_nothing(client, pack_dir, data, says):
    r = up(client, "x.bookpack", data())
    assert r.status_code == 422 and says in r.json()["detail"]
    assert client.get("/api/books").json() == [] and not list(pack_dir.glob("*.json"))


def test_library_entries_of_a_book_stay_private(client, seeded, db, pack_dir):
    from app.auth import service
    from app.models import Membership, PackInstall, Player, User
    from app.services import account_delete, lootdrops, packaccess
    from app.srd import catalog

    up(client, "l.bookpack", bookpack())
    key = client.get("/api/compendium/creatures", params={"q": "lantern"}).json()[0]["key"]
    pack = next(p["key"] for p in catalog.packs().packs)
    player = db.query(Player).filter_by(campaign_id=seeded.id).first()
    for email, role, pid in [("pal@example.com", "player", player.id), ("co@example.com", "dm", None)]:
        u = service.get_or_create_user(db, email)
        db.add(Membership(campaign_id=seeded.id, user_id=u.id, role=role, player_id=pid))
    db.commit()

    def sees(c) -> list[bool]:
        return [
            bool(names(c, "creatures", "lantern")),
            bool(names(c, "items", "oswin")),
            bool(names(c, "spells", "fogstep")),
            bool(c.get("/api/srd/statblocks", params={"q": "lantern"}).json()),
            bool(c.get("/api/srd/items", params={"q": "oswin"}).json()),
            bool(c.get("/api/srd/spells", params={"q": "fogstep"}).json()),
            c.get(f"/api/srd/statblocks/{key}").status_code == 200,
            c.get(f"/api/compendium/creatures/{key}").status_code == 200,
            c.get(f"/api/compendium/packs/{pack}/files/pictures/wisp.png").status_code == 200,
            pack in [p["key"] for p in c.get("/api/compendium/packs").json()["packs"]],
        ]

    with new_client() as pal, new_client() as co:
        sign_in(pal, "pal@example.com")
        sign_in(co, "co@example.com")
        assert all(sees(client)) and not any(sees(pal)) and not any(sees(co))
        assert not any(k.startswith(pack) for k in lootdrops.pack_item_keys())

        # The campaign runs on it: its DMs see the entries, its players still don't.
        r = client.put(f"/api/campaigns/{seeded.id}/packs", json={"packs": [pack]})
        assert r.status_code == 200, r.text
        assert not any(sees(pal)) and all(sees(co))
        assert any(k.startswith(pack) for k in lootdrops.pack_item_keys({pack}))
        # An exported campaign names the pack but doesn't carry it.
        export = client.get(f"/api/campaigns/{seeded.id}/export")
        assert export.status_code == 200 and "Rings twice." not in export.text and pack in export.text
        client.put(f"/api/campaigns/{seeded.id}/packs", json={"packs": []})

        # Left without an owner, it is never handed to everyone the way an old content pack is.
        db.query(PackInstall).delete()
        db.commit()
        assert packaccess.adopt_unowned(db) == 0
        db.add(PackInstall(user_id=db.query(User).filter_by(email="dm@example.com").one().id, pack_key=pack))
        db.commit()
    account_delete.delete_account(db, db.query(User).filter_by(email="dm@example.com").one())
    assert not list(pack_dir.glob("*.json"))
