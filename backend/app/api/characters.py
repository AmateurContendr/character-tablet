"""Account characters (Home › Characters): characters that belong to an account, outside any campaign.

Owner's spec (2026-12-16): create or manage characters on the Home page and use them in compatible campaigns.
Bringing one into a campaign makes a COPY there (the campaign's DM keeps control of it); "Save back" copies the
campaign copy's sheet onto the account character, to carry progress to the next table. A campaign is compatible
when it runs on every content pack the character is built with.
"""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import schemas as S
from app.auth.deps import current_user
from app.db import get_session
from app.models import AccountCharacter, Campaign, Membership, PendingCampaign, Player, User
from app.services import money, packaccess, views
from app.srd import catalog

router = APIRouter(prefix="/api/characters", tags=["characters"], dependencies=[Depends(current_user)])

# Fields of a campaign character that are the campaign's state, not the character's: they stay in the campaign.
CAMPAIGN_ONLY = {
    "dm_notes",
    "notes",
    "spell_slots_used",
    "pact_slots_used",
    "location_id",
    "conditions",
    "concentrating_on",
    "current_hp",
    "temp_hp",
    "player_name",
}
SHEET_FIELDS = [f for f in S.PlayerIn.model_fields if f not in CAMPAIGN_ONLY]


class CharacterIn(S.Model):
    data: dict[str, Any]
    packs: list[str] = Field(default_factory=list, max_length=100)


class BringIn(S.Model):
    campaign_id: int
    replace: bool = False  # you already play a character there: make this copy your character instead


class SaveBackIn(S.Model):
    player_id: int


class FromPlayerIn(S.Model):
    player_id: int


class FromPremadeIn(S.Model):
    premade_id: str = Field(min_length=1, max_length=40)
    name: str | None = Field(default=None, max_length=200)


def _sheet(data: dict[str, Any]) -> dict[str, Any]:
    """Validate a sheet (the PlayerIn rules) and keep only the character's own fields."""
    from app.api.dm import _validate_creature

    try:
        body = S.PlayerIn.model_validate({k: v for k, v in data.items() if k not in CAMPAIGN_ONLY})
    except ValueError as e:
        raise HTTPException(422, str(e)[:2000]) from None
    out = body.model_dump(include=set(SHEET_FIELDS))
    out["save_proficiencies"] = out.get("save_proficiencies") or []
    _validate_creature(out)
    return out


def _player_sheet(p: Player) -> dict[str, Any]:
    return {f: getattr(p, f) for f in SHEET_FIELDS}


def detected_packs(data: dict[str, Any]) -> set[str]:
    """Content packs the sheet refers to: any value that is a key of a pack's entry (spells, class, attacks…)."""
    keys = {p["key"] for p in catalog.packs().packs}
    text = json.dumps(data)
    return {k for k in keys if f'"{k}_' in text or f'"{k}"' in text}


def required_packs(ch: AccountCharacter) -> set[str]:
    return set(ch.packs or []) | detected_packs(ch.data or {})


def _pack_names() -> dict[str, str]:
    return {p["key"]: p["name"] for p in catalog.packs().packs}


def _mine(db: Session, user: User, cid: int) -> AccountCharacter:
    ch = db.get(AccountCharacter, cid)
    if ch is None or ch.owner_id != user.id:
        raise HTTPException(404, "No such character")
    return ch


def _out(db: Session, user: User, ch: AccountCharacter) -> dict[str, Any]:
    names = _pack_names()
    need = required_packs(ch)
    copies = db.execute(
        select(Player, Campaign)
        .join(Campaign, Campaign.id == Player.campaign_id)
        .where(Player.account_character_id == ch.id, Campaign.id.not_in(select(PendingCampaign.campaign_id)))
    ).all()
    member = db.execute(
        select(Membership, Campaign)
        .join(Campaign, Campaign.id == Membership.campaign_id)
        .where(Membership.user_id == user.id, Campaign.id.not_in(select(PendingCampaign.campaign_id)))
    ).all()
    campaigns = []
    for m, c in member:
        missing = sorted(need - packaccess.of_campaign(db, c.id))
        campaigns.append(
            {
                "id": c.id,
                "name": c.name,
                "role": m.role,
                "compatible": not missing,
                "missing": [names.get(k, k) for k in missing],
                "playing": m.player_id is not None and m.role == "player",
            }
        )
    d = ch.data or {}
    cls = catalog.classes().get(d.get("class_key") or "")
    return {
        "id": ch.id,
        "name": ch.name,
        "data": d,
        "packs": sorted(ch.packs or []),
        "required_packs": [
            {"key": k, "name": names.get(k, k), "detected": k not in (ch.packs or [])} for k in sorted(need)
        ],
        "summary": {
            "class_name": cls.name if cls else "",
            "level": d.get("level") or 1,
            "race": d.get("race", ""),
            "background": d.get("background", ""),
        },
        "copies": [
            {"player_id": p.id, "campaign_id": c.id, "campaign_name": c.name, "name": p.name, "level": p.level}
            for p, c in copies
        ],
        "campaigns": sorted(campaigns, key=lambda x: x["name"].lower()),
        "updated_at": ch.updated_at.isoformat() if ch.updated_at else None,
    }


def _check_packs(db: Session, user: User, keys: list[str]) -> list[str]:
    seen = packaccess.visible(db, user.id)
    bad = [k for k in keys if k not in seen]
    if bad:
        raise HTTPException(422, "Pick content packs on your account or in your campaigns")
    return sorted(set(keys))


@router.get("")
def list_characters(user: User = Depends(current_user), db: Session = Depends(get_session)):
    rows = db.scalars(select(AccountCharacter).where(AccountCharacter.owner_id == user.id)).all()
    return [_out(db, user, ch) for ch in sorted(rows, key=lambda c: c.name.lower())]


@router.post("", status_code=201)
def create_character(body: CharacterIn, user: User = Depends(current_user), db: Session = Depends(get_session)):
    data = _sheet(body.data)
    ch = AccountCharacter(owner_id=user.id, name=data["name"], data=data, packs=_check_packs(db, user, body.packs))
    db.add(ch)
    db.commit()
    return _out(db, user, ch)


@router.get("/{id}")
def get_character(id: int, user: User = Depends(current_user), db: Session = Depends(get_session)):
    return _out(db, user, _mine(db, user, id))


@router.put("/{id}")
def update_character(
    id: int, body: CharacterIn, user: User = Depends(current_user), db: Session = Depends(get_session)
):
    ch = _mine(db, user, id)
    data = _sheet(body.data)
    ch.name, ch.data, ch.packs = data["name"], data, _check_packs(db, user, body.packs)
    db.commit()
    return _out(db, user, ch)


@router.delete("/{id}", status_code=204)
def delete_character(id: int, user: User = Depends(current_user), db: Session = Depends(get_session)):
    """Delete the account character. Campaign copies stay in their campaigns."""
    ch = _mine(db, user, id)
    for p in db.scalars(select(Player).where(Player.account_character_id == ch.id)):
        p.account_character_id = None
    db.delete(ch)
    db.commit()
    return Response(status_code=204)


def _can_use_player(db: Session, user: User, p: Player) -> bool:
    """Your own character in a campaign (you play it), or any character in a campaign you DM."""
    m = db.scalar(select(Membership).where(Membership.user_id == user.id, Membership.campaign_id == p.campaign_id))
    return not db.get(PendingCampaign, p.campaign_id) and m is not None and (m.role == "dm" or m.player_id == p.id)


@router.post("/from-player", status_code=201)
def from_player(body: FromPlayerIn, user: User = Depends(current_user), db: Session = Depends(get_session)):
    """Keep a campaign character on your account too (it becomes that copy's account character)."""
    p = db.get(Player, body.player_id)
    if p is None or not _can_use_player(db, user, p):
        raise HTTPException(404, "No such character")
    data = _sheet(_player_sheet(p))
    ch = AccountCharacter(
        owner_id=user.id,
        name=p.name,
        data=data,
        packs=sorted(packaccess.of_campaign(db, p.campaign_id) & detected_packs(data)),
    )
    db.add(ch)
    db.flush()
    p.account_character_id = ch.id
    db.commit()
    return _out(db, user, ch)


@router.post("/from-premade", status_code=201)
def from_premade(body: FromPremadeIn, user: User = Depends(current_user), db: Session = Depends(get_session)):
    from app import premades

    pm = premades.by_id(body.premade_id)
    if pm is None:
        raise HTTPException(404, "No such premade character")
    fields = premades.build(pm)
    if body.name:
        fields["name"] = body.name
    return create_character(CharacterIn(data=fields), user, db)


@router.post("/{id}/bring", status_code=201)
def bring_into_campaign(id: int, body: BringIn, user: User = Depends(current_user), db: Session = Depends(get_session)):
    """Copy the character into a campaign you belong to. A player gets it as their character (replace=True swaps out
    the one they play now, which stays in the party); a DM adds it to the party."""
    ch = _mine(db, user, id)
    m = db.scalar(select(Membership).where(Membership.user_id == user.id, Membership.campaign_id == body.campaign_id))
    if m is None or db.get(PendingCampaign, body.campaign_id):
        raise HTTPException(404, "You aren't in that campaign")
    missing = required_packs(ch) - packaccess.of_campaign(db, body.campaign_id)
    if missing:
        names = _pack_names()
        raise HTTPException(
            422,
            "That campaign doesn't use the content packs this character needs: "
            + ", ".join(sorted(names.get(k, k) for k in missing)),
        )
    if m.role == "player" and m.player_id is not None and not body.replace:
        raise HTTPException(409, "You already play a character in that campaign")
    data = _sheet(ch.data or {})
    p = Player(
        campaign_id=body.campaign_id,
        **data,
        current_hp=data["max_hp"],
        player_name=user.display_name or user.username or "",
        account_character_id=ch.id,
    )
    db.add(p)
    db.flush()
    money.inventory_container(db, p)
    if m.role == "player":
        m.player_id = p.id
    db.commit()
    return views.creature_dm(db, p)


@router.post("/{id}/save-back")
def save_back(id: int, body: SaveBackIn, user: User = Depends(current_user), db: Session = Depends(get_session)):
    """Copy a campaign copy's sheet (level, abilities, spells, features…) onto the account character."""
    ch = _mine(db, user, id)
    p = db.get(Player, body.player_id)
    if p is None or p.account_character_id != ch.id or not _can_use_player(db, user, p):
        raise HTTPException(404, "That isn't a copy of this character")
    data = _sheet(_player_sheet(p))
    ch.name, ch.data = data["name"], data
    db.commit()
    return _out(db, user, ch)
