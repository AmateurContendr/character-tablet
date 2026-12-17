"""Who has which content pack (owner's spec, 2026-12-16).

A pack is installed on an ACCOUNT (like installing a framework), and a campaign picks which of its DM's installed
packs it runs on when it is created (Campaign settings can change that later). Everyone in a campaign sees the
Library entries of the packs that campaign uses, even without installing them. The pack files themselves are kept
once on the server (app/content/packs.py); the tables PackInstall and CampaignPack say whose they are.
"""

from __future__ import annotations

from collections.abc import Iterable

from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.models import Campaign, CampaignPack, Membership, PackInstall, User


def loaded_keys() -> set[str]:
    from app.srd import catalog

    return {p["key"] for p in catalog.packs().packs}


def installed(db: Session, user_id: int) -> set[str]:
    return set(db.scalars(select(PackInstall.pack_key).where(PackInstall.user_id == user_id)))


def of_campaign(db: Session, campaign_id: int) -> set[str]:
    return set(db.scalars(select(CampaignPack.pack_key).where(CampaignPack.campaign_id == campaign_id)))


def visible(db: Session, user_id: int) -> set[str]:
    """Packs whose content this account sees: its own, plus every pack a campaign it belongs to runs on."""
    mine = select(Membership.campaign_id).where(Membership.user_id == user_id)
    used = db.scalars(select(CampaignPack.pack_key).where(CampaignPack.campaign_id.in_(mine)))
    return installed(db, user_id) | set(used)


def install(db: Session, user_id: int, key: str) -> None:
    if db.scalar(select(PackInstall.id).where(PackInstall.user_id == user_id, PackInstall.pack_key == key)) is None:
        db.add(PackInstall(user_id=user_id, pack_key=key))


def in_use(db: Session, key: str) -> bool:
    """Someone has the pack installed, or a campaign runs on it: its file must stay on the server."""
    inst = db.scalar(select(func.count()).select_from(PackInstall).where(PackInstall.pack_key == key))
    used = db.scalar(select(func.count()).select_from(CampaignPack).where(CampaignPack.pack_key == key))
    return bool(inst or used)


def set_campaign_packs(db: Session, campaign_id: int, user: User, keys: Iterable[str]) -> set[str]:
    """Make a campaign run on exactly these packs. A DM can add only packs on their own account (or keep ones the
    campaign already uses, for example a co-DM's)."""
    want = set(keys)
    have = of_campaign(db, campaign_id)
    allowed = installed(db, user.id) | have
    unknown = want - allowed
    if unknown:
        raise HTTPException(422, "Install a content pack on your account before a campaign can use it")
    db.execute(delete(CampaignPack).where(CampaignPack.campaign_id == campaign_id, CampaignPack.pack_key.not_in(want)))
    for key in sorted(want - have):
        db.add(CampaignPack(campaign_id=campaign_id, pack_key=key))
    return want


def adopt_unowned(db: Session) -> int:
    """Packs on the server that no account has and no campaign uses (every pack from before packs belonged to
    accounts, or a pack file copied into the folder by hand) keep working as before: every account gets them
    installed and every campaign runs on them. Runs at startup. Returns how many packs it adopted."""
    keys = [k for k in sorted(loaded_keys()) if not in_use(db, k)]
    if not keys:
        return 0
    users = db.scalars(select(User.id)).all()
    campaigns = db.scalars(select(Campaign.id)).all()
    for k in keys:
        for u in users:
            db.add(PackInstall(user_id=u, pack_key=k))
        for c in campaigns:
            db.add(CampaignPack(campaign_id=c, pack_key=k))
    db.commit()
    return len(keys)


def require_installed(db: Session, user: User, key: str, action: str) -> None:
    if key not in installed(db, user.id):
        raise HTTPException(403, f"You can only {action} content packs installed on your account")


def store(db: Session, user: User, pack, files: dict[str, bytes] | None = None, commit: bool = True) -> dict:
    """Save an uploaded pack and install it on this account. A pack of the same name that only this account has is
    replaced. If another account already has a pack of that name, the same pack is simply installed for this account
    too; a different one is refused (pack names are the keys campaigns and the Library use)."""
    from app.content import packs
    from app.srd import catalog

    key = f"pack-{packs.slug(pack.name)}"
    src = catalog.packs().sources.get(key)
    others = (
        src is not None
        and db.scalar(
            select(PackInstall.id).where(PackInstall.pack_key == key, PackInstall.user_id != user.id).limit(1)
        )
        is not None
    )
    if others and src[1].model_dump() != pack.model_dump():
        raise HTTPException(
            409,
            f"Someone else on this server already has a different content pack named {pack.name!r}. "
            "Give yours another name in pack.json and upload it again.",
        )
    if not others:
        packs.save(pack, files=files)
        catalog.reload_packs()
    install(db, user.id, key)
    if commit:
        db.commit()
    else:
        db.flush()
    return next(p for p in catalog.packs().packs if p["key"] == key)


def uninstall(db: Session, user: User, key: str) -> None:
    """Take a pack off this account. Its file is deleted once no account has it and no campaign uses it."""
    from app.content import packs
    from app.srd import catalog

    require_installed(db, user, key, "remove")
    db.execute(delete(PackInstall).where(PackInstall.user_id == user.id, PackInstall.pack_key == key))
    db.commit()
    entry = next((p for p in catalog.packs().packs if p["key"] == key), None)
    if entry is not None and not in_use(db, key):
        packs.delete_file(entry["file"])
        catalog.reload_packs()
