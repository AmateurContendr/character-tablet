"""Approval workflow for stored character inputs. Never accept live resources or derived values."""

from __future__ import annotations

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app import schemas as S
from app.api.deps import apply_patch, get_or_404
from app.models import CharacterEditRequest, Membership, Player, now
from app.services import notify, player_notes

FIELDS = (
    "name", "race", "gender", "class_key", "subclass", "level", "background", "backstory",
    "strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma",
    "max_hp", "armor_class", "speed", "save_proficiencies", "skill_proficiencies", "skill_expertise",
    "spellcasting_ability", "proficiencies", "spells", "features", "attacks",
)
LISTS = {
    "save_proficiencies", "skill_proficiencies", "skill_expertise", "proficiencies", "spells", "features", "attacks",
}
NULLABLE = {"class_key", "spellcasting_ability"}
TEXT = {"race", "gender", "subclass", "background", "backstory"}


def draft(p: Player) -> dict:
    data = {k: getattr(p, k) for k in FIELDS}
    for k in LISTS:
        data[k] = data[k] or []
    for k in TEXT:
        data[k] = data[k] or ""
    return data


def out(r: CharacterEditRequest, p: Player) -> dict:
    return {
        "id": r.id, "player_id": p.id, "player_name": p.name, "before": r.before,
        "changes": r.changes, "status": r.status, "created_at": r.created_at, "resolved_at": r.resolved_at,
    }


def describe(changes: dict, before: dict) -> str:
    lines = []
    for key, value in changes.items():
        title = key.replace("_", " ").capitalize()
        if isinstance(value, (list, dict)) or key == "backstory":
            lines.append(f"{title} updated")
        else:
            previous = before.get(key)
            was = previous if previous is not None else "—"
            lines.append(f"{title}: {was} → {value if value is not None else '—'}")
    return "\n".join(lines)


def list_requests(db: Session, cid: int, pid: int | None = None) -> list[dict]:
    q = select(CharacterEditRequest, Player).join(Player, Player.id == CharacterEditRequest.player_id)
    q = q.where(CharacterEditRequest.campaign_id == cid, Player.campaign_id == cid)
    if pid is not None:
        q = q.where(CharacterEditRequest.player_id == pid)
    return [out(r, p) for r, p in db.execute(q.order_by(CharacterEditRequest.id.desc()))]


def validated(data: dict) -> dict:
    from app.api.dm import _validate_creature

    if set(data) - set(FIELDS) or any(v is None and k not in NULLABLE for k, v in data.items()):
        raise HTTPException(422, "Only stored character sheet inputs may be proposed")
    try:
        result = S.PlayerPatch.model_validate(data).model_dump(exclude_unset=True)
    except ValidationError as exc:
        raise HTTPException(422, "Invalid character sheet values") from exc
    _validate_creature(result)
    if "name" in result and not result["name"].strip():
        raise HTTPException(422, "Name is required")
    return result


def submit(db: Session, p: Player, body: S.CharacterEditIn) -> dict:
    current = draft(p)
    proposed = validated(body.changes)
    if set(body.before) != set(proposed):
        raise HTTPException(422, "Include the original value of each changed field")
    if any(current[k] != body.before[k] for k in proposed):
        raise HTTPException(409, "The sheet changed while you were editing. Reopen it and try again.")
    changes = {k: v for k, v in proposed.items() if current[k] != v}
    if not changes:
        raise HTTPException(422, "No changes to submit")
    r = CharacterEditRequest(
        campaign_id=p.campaign_id, player_id=p.id, before={k: current[k] for k in changes}, changes=changes,
    )
    db.add(r)
    player_notes.add(db, p, "player_change", "Submitted character changes:\n" + describe(changes, r.before))
    db.flush()
    users = db.scalars(
        select(Membership.user_id).where(Membership.campaign_id == p.campaign_id, Membership.role == "dm")
    )
    notify.to_users(db, users, p.campaign_id, "character_edit", f"{p.name} submitted character changes for approval.",
                    f"/c/{p.campaign_id}/dm/play/exploration/character-edits")
    db.commit()
    return out(r, p)


def decide(db: Session, cid: int, rid: int, decision: str) -> dict:
    r = get_or_404(db, CharacterEditRequest, rid, cid)
    # Claim the request once (including when two DMs click approve at the same time).
    result = db.execute(
        update(CharacterEditRequest).where(CharacterEditRequest.id == rid, CharacterEditRequest.campaign_id == cid,
                                           CharacterEditRequest.status == "pending")
        .values(status=decision, resolved_at=now())
    )
    if result.rowcount != 1:
        raise HTTPException(409, "This request has already been decided")
    p = get_or_404(db, Player, r.player_id, cid)
    if decision == "approved":
        current = draft(p)
        if any(current[k] != v for k, v in r.before.items()):
            raise HTTPException(
                409, "The character changed since submission. Reject this request and ask for a new one."
            )
        apply_patch(p, validated(r.changes))
        p.current_hp = min(p.current_hp, p.max_hp)
    player_notes.add(db, p, "player_change", f"Character changes {decision}:\n" + describe(r.changes, r.before))
    notify.to_players(db, cid, [p.id], "character_edit", f"Your character edit request was {decision}.", "sheet")
    db.commit()
    return out(r, p)
