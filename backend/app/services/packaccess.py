"""Who has which content pack (owner's spec, 2026-12-16).

A pack is installed on an ACCOUNT (like installing a framework), and a campaign picks which of its DM's installed
packs it runs on when it is created (Campaign settings can change that later). Everyone in a campaign sees the
Library entries of the packs that campaign uses, even without installing them. The pack files themselves are kept
once on the server (app/content/packs.py); the tables PackInstall and CampaignPack say whose they are.
"""

from __future__ import annotations

from collections.abc import Iterable
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.models import Campaign, CampaignPack, Membership, PackInstall, User


def loaded_keys() -> set[str]:
    from app.srd import catalog

    return {p["key"] for p in catalog.packs().packs}


def installed(db: Session, user_id: int) -> set[str]:
    """Packs on the account that are switched on (Content Packs page): the ones new campaigns can pick."""
    return set(
        db.scalars(select(PackInstall.pack_key).where(PackInstall.user_id == user_id, PackInstall.disabled.is_(False)))
    )


def owned(db: Session, user_id: int) -> set[str]:
    """Every pack on the account, switched off ones included (their files and campaigns stay as they are)."""
    return set(db.scalars(select(PackInstall.pack_key).where(PackInstall.user_id == user_id)))


def of_campaign(db: Session, campaign_id: int) -> set[str]:
    return set(db.scalars(select(CampaignPack.pack_key).where(CampaignPack.campaign_id == campaign_id)))


def visible(db: Session, user_id: int) -> set[str]:
    """Packs whose content this account sees: its own, plus every pack a campaign it belongs to runs on."""
    mine = select(Membership.campaign_id).where(Membership.user_id == user_id)
    used = set(db.scalars(select(CampaignPack.pack_key).where(CampaignPack.campaign_id.in_(mine))))
    hidden = used & private_keys()
    if hidden:  # a book pack's entries show only to its owner and to the DMs of a campaign that runs on it
        runs = select(Membership.campaign_id).where(Membership.user_id == user_id, Membership.role == "dm")
        used -= hidden - set(db.scalars(select(CampaignPack.pack_key).where(CampaignPack.campaign_id.in_(runs))))
    return installed(db, user_id) | used


def private_keys() -> set[str]:
    """Loaded packs that hold a book's Library entries (PackFile.private)."""
    from app.srd import catalog

    return {p["key"] for p in catalog.packs().packs if p["private"]}


def install(db: Session, user_id: int, key: str) -> None:
    if db.scalar(select(PackInstall.id).where(PackInstall.user_id == user_id, PackInstall.pack_key == key)) is None:
        db.add(PackInstall(user_id=user_id, pack_key=key))


def in_use(db: Session, key: str) -> bool:
    """Someone has the pack installed, or a campaign runs on it: its file must stay on the server."""
    inst = db.scalar(select(func.count()).select_from(PackInstall).where(PackInstall.pack_key == key))
    used = db.scalar(select(func.count()).select_from(CampaignPack).where(CampaignPack.pack_key == key))
    return bool(inst or used)


def with_includes(keys: Iterable[str]) -> set[str]:
    """These packs and every pack they include (packs say what they are built on, by name), as far as loaded."""
    from app.srd import catalog

    by_key = {p["key"]: p for p in catalog.packs().packs}
    out: set[str] = set()
    todo = list(keys)
    while todo:
        k = todo.pop()
        if k in out:
            continue
        out.add(k)
        todo += by_key.get(k, {}).get("includes", [])
    return out


def owned_by_name(db: Session, user_id: int, name: str) -> list[str]:
    from app.content import packs
    from app.srd import catalog

    mine = owned(db, user_id)
    return [p["key"] for p in catalog.packs().packs if p["key"] in mine and packs.slug(p["name"]) == packs.slug(name)]


def check_includes(db: Session, user: User, bundle: list) -> None:
    from app.content import packs

    names = {packs.slug(p.name) for p in bundle}
    for p in bundle:
        missing = [n for n in p.includes if packs.slug(n) not in names and not owned_by_name(db, user.id, n)]
        if missing:
            raise HTTPException(
                422,
                f"{p.name!r} is built on {', '.join(repr(n) for n in missing)}. "
                "Upload that pack first, or use a .tabletpack that carries it inside.",
            )


def unlocked_addons(db: Session, campaign_id: int) -> set[str]:
    """Add-ons the campaign's packs unlock (addons.CATALOG entries marked "needs_pack")."""
    from app.srd import catalog

    used = of_campaign(db, campaign_id)
    return {a for p in catalog.packs().packs if p["key"] in used for a in p.get("addons", [])}


def campaign_coins(db: Session, campaign_id: int) -> list[str]:
    """The standard coins the campaign's packs use, in pack order; empty if none of them says."""
    from app.srd import catalog

    used = of_campaign(db, campaign_id)
    out: list[str] = []
    for p in catalog.packs().packs:
        if p["key"] in used:
            out += [c for c in p.get("coins", []) if c not in out]
    return out


def set_campaign_packs(db: Session, campaign_id: int, user: User, keys: Iterable[str]) -> set[str]:
    """Make a campaign run on exactly these packs (and the packs they include). A DM can add only packs on their own
    account (or keep ones the campaign already uses, for example a co-DM's)."""
    want = with_includes(keys)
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
    installed and every campaign runs on them. Never a book pack's: those are private to one account. Runs at
    startup. Returns how many packs it adopted."""
    keys = [k for k in sorted(loaded_keys() - private_keys()) if not in_use(db, k)]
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


# Creature keys of the kind the app has built in (SRD 5.2.1). Campaigns may name one that this install doesn't have
# (an older or newer snapshot, or one moved into a pack); a pack that provides it is then linked to them.
BUILT_IN_CREATURE_PREFIX = "srd-2024_"


def link_creature_packs(db: Session) -> int:
    """Campaigns whose NPCs or planned encounters use a creature key of the built-in kind ("srd-2024_...") that the
    built-in stat blocks lack start running on a loaded pack that provides it, so the stat block shows. Runs at
    startup, after a pack upload and after a campaign import. Returns how many campaign-pack links it added."""
    from app.models import NPC, Encounter
    from app.srd import catalog

    provider: dict[str, str] = {}
    for c in catalog.packs().creatures:
        if c["key"].startswith(BUILT_IN_CREATURE_PREFIX):
            provider.setdefault(c["key"], c["document"])
    if not provider:
        return 0
    used: dict[int, set[str]] = {}
    for cid, key in db.execute(select(NPC.campaign_id, NPC.statblock_key).where(NPC.statblock_key.is_not(None))):
        used.setdefault(cid, set()).add(key)
    for cid, plan in db.execute(select(Encounter.campaign_id, Encounter.plan)):
        used.setdefault(cid, set()).update(p.get("statblock_key") for p in plan or [] if isinstance(p, dict))
    added = 0
    for cid, keys in sorted(used.items()):
        have = with_includes(of_campaign(db, cid))
        covered = {c["key"] for c in catalog.packs().creatures if c["document"] in have}
        for doc in sorted({provider[k] for k in keys - covered if k in provider} - have):
            db.add(CampaignPack(campaign_id=cid, pack_key=doc))
            added += 1
    if added:
        db.commit()
    return added


def require_installed(db: Session, user: User, key: str, action: str) -> None:
    if db.scalar(select(PackInstall.id).where(PackInstall.user_id == user.id, PackInstall.pack_key == key)) is None:
        raise HTTPException(403, f"You can only {action} content packs installed on your account")


def store(
    db: Session,
    user: User,
    pack,
    files: dict[str, bytes] | None = None,
    commit: bool = True,
    dependency_keys: dict[str, str] | None = None,
    match_name: bool = True,
) -> dict:
    """Display names are not unique. Replace only an exclusively owned pack; otherwise create a new identity.
    A deleted installation retained by a campaign is never overwritten by a same-name upload."""
    from app.content import packs
    from app.srd import catalog

    sources = catalog.packs().sources
    mine = owned(db, user.id)
    requested = packs.document_key(pack)
    candidates = owned_by_name(db, user.id, pack.name)
    key = requested
    if key not in mine and match_name and candidates and not pack.pack_id:
        key = candidates[-1]
    others = (
        db.scalar(select(PackInstall.id).where(PackInstall.pack_key == key, PackInstall.user_id != user.id).limit(1))
        is not None
    )
    managed_campaigns = select(Membership.campaign_id).where(Membership.user_id == user.id, Membership.role == "dm")
    other_campaign = (
        db.scalar(
            select(CampaignPack.id)
            .where(CampaignPack.pack_key == key, CampaignPack.campaign_id.not_in(managed_campaigns))
            .limit(1)
        )
        is not None
    )
    if (key in sources or in_use(db, key)) and (key not in mine or others or other_campaign):
        key = f"pack-{packs.slug(pack.name)[:65]}-{uuid4().hex[:16]}"
    resolved = []
    for index, name in enumerate(pack.includes):
        choices = owned_by_name(db, user.id, name)
        preferred = (dependency_keys or {}).get(packs.slug(name))
        explicit = pack.include_keys[index] if index < len(pack.include_keys) else None
        actual = preferred or (explicit if explicit in choices else None) or (choices[-1] if choices else None)
        if actual is None:
            raise HTTPException(422, f"Install the included pack {name!r} first")
        resolved.append(actual)
    original = f"pack-{packs.slug(pack.name)}"
    pack = pack.model_copy(update={"pack_id": key if key != original else None, "include_keys": resolved})
    packs.save(pack, files=files)
    catalog.reload_packs()
    install(db, user.id, key)
    if commit:
        db.commit()
        link_creature_packs(db)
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
