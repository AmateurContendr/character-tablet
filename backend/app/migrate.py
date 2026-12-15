"""Upgrade a database made with the SRD 5.1 version of the app (keys like "srd_fighter") to SRD 5.2.1 keys.

Runs at startup and changes nothing once every key is current. A key with no SRD 5.2.1 counterpart is left as
it is; the app then treats it as custom (no SRD lookup) instead of failing.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Creature, Item
from app.srd import catalog

OLD_PREFIX = "srd_"
NEW_PREFIX = f"{catalog.DOC_KEY}_"

# SRD 5.1 names that SRD 5.2.1 renamed. Each target is checked against the snapshot before use.
RENAMED = {
    "srd_veteran": "srd-2024_warrior-veteran",
    "srd_cult-fanatic": "srd-2024_cultist-fanatic",
    "srd_acolyte": "srd-2024_priest-acolyte",
    "srd_thug": "srd-2024_tough",
    "srd_tribal-warrior": "srd-2024_warrior-infantry",
    "srd_rations-1-day": "srd-2024_rations",
    "srd_rope-hempen-50-feet": "srd-2024_rope",
    "srd_spellbook": "srd-2024_book",
}


def _new_key(old: str | None, known: dict) -> str | None:
    if not old or not old.startswith(OLD_PREFIX):
        return old
    candidate = RENAMED.get(old) or NEW_PREFIX + old[len(OLD_PREFIX) :]
    return candidate if candidate in known else old


def upgrade_srd_keys(db: Session) -> int:
    changed = 0
    classes, creatures, items, spells = (
        catalog.classes(),
        catalog.creatures(),
        catalog.items_catalog(),
        catalog.spells(),
    )
    for c in db.scalars(select(Creature)):
        if getattr(c, "class_key", None):
            new = _new_key(c.class_key, classes)
            if new != c.class_key:
                c.class_key, changed = new, changed + 1
        if getattr(c, "statblock_key", None):
            new = _new_key(c.statblock_key, creatures)
            if new != c.statblock_key:
                c.statblock_key, changed = new, changed + 1
        if getattr(c, "spells", None):
            updated = []
            for s in c.spells:
                new = _new_key(s.get("srd_key"), spells)
                if new != s.get("srd_key"):
                    s, changed = {**s, "srd_key": new}, changed + 1
                updated.append(s)
            c.spells = updated
    for i in db.scalars(select(Item)):
        new = _new_key(i.srd_key, items)
        if new != i.srd_key:
            i.srd_key, changed = new, changed + 1
    return changed


def add_missing_columns(engine) -> list[str]:
    """Add columns that newer versions of the models define to an existing SQLite database.

    create_all() makes new tables but never changes existing ones. Every column added this way is nullable or has a
    plain default, so old rows stay valid. Returns "table.column" for each column added.
    """
    from sqlalchemy import inspect

    from app.db import Base

    added: list[str] = []
    insp = inspect(engine)
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            if not insp.has_table(table.name):
                continue
            have = {c["name"] for c in insp.get_columns(table.name)}
            for col in table.columns:
                if col.name in have:
                    continue
                ddl = f'ALTER TABLE "{table.name}" ADD COLUMN "{col.name}" {col.type.compile(engine.dialect)}'
                default = getattr(col.default, "arg", None)
                if isinstance(default, bool):
                    ddl += f" NOT NULL DEFAULT {int(default)}"
                elif isinstance(default, int | float):
                    ddl += f" NOT NULL DEFAULT {default}"
                elif isinstance(default, str):
                    ddl += " DEFAULT '" + default.replace("'", "''") + "'"
                conn.exec_driver_sql(ddl)
                added.append(f"{table.name}.{col.name}")
        # Indexes (such as the unique user name index) on tables that existed before them.
        for table in Base.metadata.sorted_tables:
            if insp.has_table(table.name):
                for index in table.indexes:
                    index.create(conn, checkfirst=True)
    return added


def move_map_images(db: Session) -> int:
    """Copy each map's legacy single picture (maps.image_filename) into map_images as its "base" picture.

    The file stays where it is. Runs at startup and changes nothing once every map has been moved.
    """
    from app.db import UPLOAD_DIR
    from app.models import Map, MapImage
    from app.services.mappack import MapPackError, check_image

    moved = 0
    for m in db.scalars(select(Map).where(Map.image_filename.is_not(None))):
        if not m.images:
            path = UPLOAD_DIR / m.image_filename
            w, h = m.image_width, m.image_height
            if (not w or not h) and path.is_file():
                try:
                    f = check_image(path.read_bytes())
                    w, h = f.width, f.height
                except MapPackError:
                    w = h = None
            if w and h:
                m.images.append(MapImage(key="base", filename=m.image_filename, width=w, height=h, sort=0))
            else:
                continue  # an unreadable or missing file: leave it, the map shows "no picture"
        m.image_filename = m.image_width = m.image_height = None
        moved += 1
    db.flush()
    return moved
