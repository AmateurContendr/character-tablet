"""Sending stones, the add-on (key "sending-stones").

The DM makes inventory items sending stones and links them in pairs. A stone works once a day: sending a message
uses it, and so does receiving one (automatically). A stone that received a message may send one free reply before
the next dawn; a reply never earns another free reply, so a day's exchange is one message and one answer. Dawn comes
when the Calendar add-on's date moves on, or when the DM presses "Dawn" (for a campaign without the calendar, or a
dawn the calendar doesn't show).

Whoever holds the other stone gets the message as a notification: the player whose inventory it is in (bags they
carry count), or the DM when it is anywhere else (a location, a chest, the Vault, an NPC).

The once-a-day use and the free reply are the owner's own rules for these stones (User-created: the SRD 5.2.1 has no
sending stone item). The word limit comes from the SRD Sending spell (`catalog.sending_word_limit`).
"""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.models import (
    Container,
    Creature,
    Item,
    Location,
    Membership,
    Player,
    SendingMessage,
    SendingStone,
    Transaction,
)
from app.services import addons, money, notify
from app.services import timekeeping as tk
from app.srd import catalog

KEY = "sending-stones"
MAX_STONES = 200
MAX_CHARS = 400
MESSAGES_SHOWN = 200
DEFAULT_NAME = "Sending stone"


class SendIn(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_CHARS)


class StoneEdit(BaseModel):
    label: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=1000)


class DmStoneEdit(StoneEdit):
    # Give the stone its use back for today (or spend it).
    used_today: bool | None = None


class PairIn(BaseModel):
    name: str = Field(default=DEFAULT_NAME, min_length=1, max_length=200)


class MarkIn(BaseModel):
    item_id: int


class LinkIn(BaseModel):
    partner_id: int


# ---- The day ------------------------------------------------------------------------------------------------------


def _calendar(db: Session, cid: int) -> dict[str, Any] | None:
    a = addons.get_addon(db, cid, tk.CALENDAR)
    cfg = (a.settings or {}).get("calendar") if a and a.enabled else None
    return cfg or None


def day_key(db: Session, cid: int, settings: dict[str, Any]) -> str:
    """Changes at every dawn: when the calendar's date moves on, or the DM presses Dawn."""
    cfg = _calendar(db, cid)
    d = cfg["date"] if cfg else None
    date = f"{d['year']}-{d['month']}-{d['day']}" if d else "-"
    return f"{date}#{int(settings.get('dawns') or 0)}"


def today_label(db: Session, cid: int) -> str:
    cfg = _calendar(db, cid)
    return tk.label(cfg, tk._date(cfg)) if cfg else ""


def word_limit() -> int:
    return catalog.sending_word_limit()


def check_text(text: str) -> str:
    words = text.split()
    if not words:
        raise HTTPException(422, "Write a message first")
    limit = word_limit()
    if len(words) > limit:
        raise HTTPException(422, f"A sending stone carries {limit} words or fewer; this message has {len(words)}")
    return " ".join(words)


# ---- Where a stone is ---------------------------------------------------------------------------------------------


def place(db: Session, item: Item) -> dict[str, Any]:
    """Who has the stone. kind: player (in a player character's inventory or a bag they carry), npc, vault,
    location (lying at a location, or in a container kept there), container (any other container: a chest, loot,
    the party fund) or nowhere."""
    if item.container_id is None:
        loc = db.get(Location, item.location_id) if item.location_id else None
        if loc:
            return {"kind": "location", "label": loc.name, "player_id": None}
        return {"kind": "nowhere", "label": "Not placed anywhere", "player_id": None}
    c = db.get(Container, item.container_id)
    names = []
    seen: set[int] = set()
    while c is not None and c.parent_id and c.id not in seen:
        seen.add(c.id)
        names.append(c.name)
        c = db.get(Container, c.parent_id)
    if c is None:
        return {"kind": "nowhere", "label": "Not placed anywhere", "player_id": None}
    inside = f" (in {names[0]})" if names else ""
    if c.owner_creature_id:
        owner = db.get(Creature, c.owner_creature_id)
        if isinstance(owner, Player):
            return {"kind": "player", "label": f"{owner.name}{inside}", "player_id": owner.id}
        if owner is not None:
            return {"kind": "npc", "label": f"{owner.name}{inside}", "player_id": None}
    if c.type == "vault":
        return {"kind": "vault", "label": f"Vault{inside}", "player_id": None}
    if c.owner_location_id:
        loc = db.get(Location, c.owner_location_id)
        if loc:
            return {"kind": "location", "label": f"{c.name} at {loc.name}{inside}", "player_id": None}
    return {"kind": "container", "label": f"{c.name}{inside}", "player_id": None}


# ---- Reading ------------------------------------------------------------------------------------------------------


def stones(db: Session, cid: int) -> list[SendingStone]:
    return list(db.scalars(select(SendingStone).where(SendingStone.campaign_id == cid).order_by(SendingStone.id)))


def stone_or_404(db: Session, cid: int, sid: int) -> SendingStone:
    s = db.get(SendingStone, sid)
    if s is None or s.campaign_id != cid:
        raise HTTPException(404, "Sending stone not found")
    return s


def _name(s: SendingStone, item: Item | None) -> str:
    return s.label or (item.name if item else DEFAULT_NAME)


def _state(s: SendingStone, day: str) -> dict[str, Any]:
    free = s.reply_on == day
    used = s.used_on == day
    return {
        "linked": s.partner_id is not None,
        "used_today": used,
        "free_reply": free,
        "can_send": s.partner_id is not None and (free or not used),
    }


def stone_out(db: Session, s: SendingStone, day: str, dm: bool) -> dict[str, Any]:
    item = db.get(Item, s.item_id)
    out = {
        "id": s.id,
        "item_id": s.item_id,
        "item_name": item.name if item else DEFAULT_NAME,
        "name": _name(s, item),
        "label": s.label,
        "note": s.note,
        **_state(s, day),
    }
    if dm:
        partner = db.get(SendingStone, s.partner_id) if s.partner_id else None
        p_item = db.get(Item, partner.item_id) if partner else None
        out["place"] = place(db, item) if item else {"kind": "nowhere", "label": "", "player_id": None}
        out["partner"] = (
            {"id": partner.id, "name": _name(partner, p_item), "place": place(db, p_item) if p_item else None}
            if partner
            else None
        )
    return out


def _message_out(db: Session, m: SendingMessage, pid: int | None) -> dict[str, Any]:
    out = {"id": m.id, "text": m.text, "reply": m.reply, "when": m.when, "at": m.created_at.isoformat()}
    if pid is None:
        out.update(from_name=m.from_name, to_name=m.to_name, from_stone_id=m.from_stone_id, to_stone_id=m.to_stone_id)
        return out
    sent = m.from_player_id == pid
    mine = m.from_stone_id if sent else m.to_stone_id
    s = db.get(SendingStone, mine) if mine else None
    item = db.get(Item, s.item_id) if s else None
    out.update(direction="sent" if sent else "received", stone=_name(s, item) if s else "A sending stone")
    return out


def messages(db: Session, cid: int, pid: int | None) -> list[dict[str, Any]]:
    q = select(SendingMessage).where(SendingMessage.campaign_id == cid)
    if pid is not None:
        q = q.where(or_(SendingMessage.from_player_id == pid, SendingMessage.to_player_id == pid))
    rows = db.scalars(q.order_by(SendingMessage.id.desc()).limit(MESSAGES_SHOWN))
    return [_message_out(db, m, pid) for m in rows]


def _head(db: Session, cid: int, a) -> dict[str, Any]:
    settings = a.settings or {}
    return {
        "title": settings.get("title") or addons.catalog_entry(KEY)["name"],
        "today": today_label(db, cid) or None,
        "word_limit": word_limit(),
    }


def dm_view(db: Session, cid: int, a) -> dict[str, Any]:
    day = day_key(db, cid, a.settings or {})
    return {
        **_head(db, cid, a),
        "calendar": _calendar(db, cid) is not None,
        "stones": [stone_out(db, s, day, dm=True) for s in stones(db, cid)],
        "messages": messages(db, cid, None),
    }


def held_by(db: Session, cid: int, pid: int) -> list[SendingStone]:
    return [s for s in stones(db, cid) if _holder(db, s) == pid]


def player_view(db: Session, cid: int, pid: int, a) -> dict[str, Any]:
    """Whitelisted: the player's own stones (no word of where the other stone is) and their own messages."""
    day = day_key(db, cid, a.settings or {})
    return {
        **_head(db, cid, a),
        "stones": [stone_out(db, s, day, dm=False) for s in held_by(db, cid, pid)],
        "messages": messages(db, cid, pid),
    }


# ---- Changing -----------------------------------------------------------------------------------------------------


def _holder(db: Session, s: SendingStone) -> int | None:
    item = db.get(Item, s.item_id)
    return place(db, item)["player_id"] if item else None


def _count_ok(db: Session, cid: int) -> None:
    if len(stones(db, cid)) >= MAX_STONES:
        raise HTTPException(409, f"A campaign can have up to {MAX_STONES} sending stones")


def make_pair(db: Session, cid: int, body: PairIn) -> list[SendingStone]:
    """Two new linked stones in the DM's Vault (with a Transaction for each item)."""
    _count_ok(db, cid)
    vault = money.vault(db, cid)
    made = []
    for _ in range(2):
        item = Item(campaign_id=cid, name=body.name.strip(), type="wondrous", quantity=1, container_id=vault.id)
        db.add(item)
        db.flush()
        db.add(
            Transaction(
                campaign_id=cid,
                kind="item",
                item_id=item.id,
                item_name=item.name,
                amount=1,
                from_ref="world",
                to_ref=f"container:{vault.id}",
                from_label="World",
                to_label="Vault",
                reason="Sending stones: a new pair",
            )
        )
        s = SendingStone(campaign_id=cid, item_id=item.id)
        db.add(s)
        db.flush()
        made.append(s)
    made[0].partner_id, made[1].partner_id = made[1].id, made[0].id
    return made


def mark(db: Session, cid: int, item_id: int) -> SendingStone:
    item = db.get(Item, item_id)
    if item is None or item.campaign_id != cid:
        raise HTTPException(404, "Item not found")
    if db.scalar(select(SendingStone).where(SendingStone.item_id == item_id)):
        raise HTTPException(409, f"{item.name} is already a sending stone")
    if item.quantity != 1:
        raise HTTPException(409, f"Split {item.name} into single items first: a sending stone is one item")
    _count_ok(db, cid)
    s = SendingStone(campaign_id=cid, item_id=item_id)
    db.add(s)
    db.flush()
    return s


def unlink(db: Session, s: SendingStone) -> None:
    if s.partner_id:
        other = db.get(SendingStone, s.partner_id)
        if other is not None and other.partner_id == s.id:
            other.partner_id = None
    s.partner_id = None


def link(db: Session, cid: int, s: SendingStone, partner_id: int) -> None:
    other = stone_or_404(db, cid, partner_id)
    if other.id == s.id:
        raise HTTPException(422, "Pick a different stone")
    if s.partner_id or other.partner_id:
        raise HTTPException(409, "Unlink the stone from its current partner first")
    s.partner_id, other.partner_id = other.id, s.id


def unmark(db: Session, s: SendingStone) -> None:
    unlink(db, s)
    db.delete(s)


def candidates(db: Session, cid: int, q: str) -> list[dict[str, Any]]:
    """Single items that could become sending stones (not stones already), matching the search."""
    taken = select(SendingStone.item_id).where(SendingStone.campaign_id == cid)
    query = select(Item).where(Item.campaign_id == cid, Item.quantity == 1, Item.id.not_in(taken))
    if q.strip():
        query = query.where(Item.name.ilike(f"%{q.strip()}%"))
    rows = db.scalars(query.order_by(Item.name, Item.id).limit(50))
    return [{"id": i.id, "name": i.name, "place": place(db, i)} for i in rows]


def dawn(a) -> None:
    settings = dict(a.settings or {})
    settings["dawns"] = int(settings.get("dawns") or 0) + 1
    a.settings = settings


def set_used(db: Session, cid: int, a, s: SendingStone, used: bool) -> None:
    day = day_key(db, cid, a.settings or {})
    s.used_on = day if used else ""
    if not used:
        s.reply_on = ""


def _dm_users(db: Session, cid: int) -> list[int]:
    return list(db.scalars(select(Membership.user_id).where(Membership.campaign_id == cid, Membership.role == "dm")))


def send(db: Session, cid: int, a, s: SendingStone, text: str, skip_user: int | None) -> SendingMessage:
    """Send `text` from stone `s` to its partner. Uses the stone's day (or its free reply), uses the partner's day,
    and tells whoever holds the partner."""
    text = check_text(text)
    if s.partner_id is None:
        raise HTTPException(409, "This stone isn't linked to another stone yet")
    other = db.get(SendingStone, s.partner_id)
    if other is None:
        raise HTTPException(409, "This stone isn't linked to another stone yet")
    day = day_key(db, cid, a.settings or {})
    reply = s.reply_on == day
    if reply:
        s.reply_on = ""
    elif s.used_on == day:
        raise HTTPException(409, "This stone has been used today. It works again after dawn.")
    s.used_on = day
    # Receiving is automatic and counts as the other stone's use today. It may answer once for free, unless this
    # message is itself an answer.
    other.used_on = day
    if not reply:
        other.reply_on = day
    s_item, o_item = db.get(Item, s.item_id), db.get(Item, other.item_id)
    s_place = place(db, s_item) if s_item else {"player_id": None, "label": ""}
    o_place = place(db, o_item) if o_item else {"player_id": None, "label": ""}
    m = SendingMessage(
        campaign_id=cid,
        from_stone_id=s.id,
        to_stone_id=other.id,
        from_player_id=s_place["player_id"],
        to_player_id=o_place["player_id"],
        from_name=f"{_name(s, s_item)} ({s_place['label']})",
        to_name=f"{_name(other, o_item)} ({o_place['label']})",
        text=text,
        reply=reply,
        when=today_label(db, cid),
    )
    db.add(m)
    db.flush()
    stone = _name(other, o_item)
    heard = "an answer" if reply else "a message"
    if o_place["player_id"]:
        notify.to_players(
            db,
            cid,
            [o_place["player_id"]],
            "sending",
            f'{stone} carries {heard}: "{text}"',
            f"addons/{KEY}",
            skip_user=skip_user,
        )
    else:
        users = [u for u in _dm_users(db, cid) if u != skip_user]
        notify.to_users(
            db,
            users,
            cid,
            "sending",
            f'{stone} ({o_place["label"]}) carries {heard}: "{text}"',
            f"/c/{cid}/dm/addons/{KEY}",
        )
    return m
