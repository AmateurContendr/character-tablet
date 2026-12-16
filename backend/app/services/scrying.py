"""Scrying, the add-on (key "scrying").

- DM: the Scrying page, a persistent look at what one player sees, and that player's notifications in this campaign.
- Players (only when the DM ticks "Enable for Players"): a read-only Teammates page that shows another player's
  character so they can help plan or troubleshoot.

What a teammate sees is built here from a whitelist, never by copying the character's columns, so new private
fields stay private by default. Never sent: the player's own notes, backstory, the DM's notes, who they share notes
with, coins, any item that isn't marked shared (or sits in a container hidden from players), and faction standing
(renown, membership, rank). Conditions and concentration are shown (owner's choice 2026-12-16; secret conditions
may come later). Guarded by tests/test_scrying.py.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Campaign, CampaignAddon, Player
from app.services import views

KEY = "scrying"

_FIELDS = (
    "id", "name", "race", "gender", "subclass", "level", "background",
    "strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma",
    "max_hp", "current_hp", "temp_hp", "armor_class", "speed", "conditions", "concentrating_on",
    "skill_proficiencies", "skill_expertise", "proficiencies",
)  # fmt: skip


def switch_on_for_existing(db: Session) -> int:
    """Scrying was built in before it became an add-on. The first time this version starts, every campaign that
    exists keeps it (on for the DM, off for players). Campaigns made after that start with it off, like every
    add-on. Once any campaign has a row for it, this does nothing."""
    if db.scalar(select(CampaignAddon.id).where(CampaignAddon.key == KEY).limit(1)) is not None:
        return 0
    n = 0
    for cid in db.scalars(select(Campaign.id)):
        db.add(CampaignAddon(campaign_id=cid, key=KEY, enabled=True, visible_to_players=False, settings={}))
        n += 1
    if n:
        db.commit()
    return n


def teammate_list(db: Session, cid: int, viewer_id: int) -> list[dict[str, Any]]:
    rows = db.scalars(select(Player).where(Player.campaign_id == cid, Player.id != viewer_id).order_by(Player.name))
    return [{**views.party_member_public(p), "has_portrait": bool(p.portrait_file)} for p in rows]


def teammate_view(db: Session, p: Player) -> dict[str, Any]:
    """Another player's character, read-only, as a teammate may see it (see the module docstring)."""
    d: dict[str, Any] = {k: getattr(p, k) for k in _FIELDS}
    cls = views.player_class(p)
    derived = views.derived_for(p)
    d["class_name"] = cls.name if cls else ""
    d["hit_die"] = cls.hit_die if cls else None
    d["has_portrait"] = bool(p.portrait_file)
    d["derived"] = {**derived.as_dict(), "initiative_bonus": views.initiative_modifier(p)}
    d["save_proficiencies"] = views.player_save_profs(p)
    d["spellcasting_ability"] = views.player_casting_ability(p)
    d["spell_slots"] = views.slots(p)
    d["attacks"] = [
        {k: a[k] for k in ("name", "ability", "damage_dice", "damage_type", "to_hit", "damage_bonus") if k in a}
        for a in views.creature_dm(db, p, full=False)["attacks"]
    ]
    d["spells"] = [
        {k: s.get(k) for k in ("name", "level", "srd_key", "prepared", "concentration")} for s in (p.spells or [])
    ]
    d["features"] = [{k: f.get(k, "") for k in ("name", "desc", "source")} for f in (p.features or [])]
    d["class_features"] = views.class_features(p)
    d["shared_items"] = [
        {k: v for k, v in i.items() if k not in ("holder_id", "holder_name")}
        for i in views.shared_items(db, p.campaign_id)
        if i["holder_id"] == p.id
    ]
    d["hidden"] = ["notes", "backstory", "coins", "private_items", "faction_standing"]
    return d
