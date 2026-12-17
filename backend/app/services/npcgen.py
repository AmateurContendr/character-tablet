"""NPC generator.

Tables (names, traits, quirks, appearance, voices, goals, secrets) are original, editable JSON files in
app/data/npc_tables/ and are keyed by race, so an orc gets an orc name. Rules content comes from the SRD 5.2.1
snapshot: stat blocks (creatures), classes, species walking speeds, and the list of alignments.

Locks: any of race, class, gender, role, alignment, disposition, cr can be fixed before generating.
Reroll: regenerate one field and keep the rest (fields that depend on it are refreshed unless locked).
"""

from __future__ import annotations

import json
import os
import random
import re
from dataclasses import dataclass
from fractions import Fraction
from pathlib import Path
from typing import Any

from app.domain import rules
from app.srd import catalog

TABLE_DIR = Path(os.environ.get("NPC_TABLE_DIR", Path(__file__).resolve().parent.parent / "data" / "npc_tables"))

LOCKABLE = ("race", "class", "gender", "role", "alignment", "disposition", "cr")
REROLLABLE = (
    "race",
    "class",
    "gender",
    "role",
    "alignment",
    "disposition",
    "cr",
    "name",
    "appearance",
    "trait",
    "quirk",
    "voice",
    "mannerism",
    "goal",
    "secret",
)


class GeneratorError(ValueError):
    pass


@dataclass
class Tables:
    races: dict[str, Any]
    roles: dict[str, Any]
    common: dict[str, Any]


def load_tables(directory: Path | None = None) -> Tables:
    d = directory or TABLE_DIR
    read = lambda n: json.loads((d / n).read_text(encoding="utf-8"))  # noqa: E731
    return Tables(races=read("races.json"), roles=read("roles.json"), common=read("common.json"))


def alignments() -> list[str]:
    """The nine alignments, from SRD 5.2.1 › Character Creation › Step 4: Alignment › The Nine Alignments
    (rules srd-2024_create-your-character_alignment), e.g. "_Lawful Good (LG)._", in the SRD's order.

    NPC stat blocks in SRD 5.2.1 list one alignment (usually Neutral) as a default; the generator treats
    alignment as a roleplay choice and offers all nine for every stat block (DECISIONS.md).
    """
    text = catalog.rule_text("srd-2024_create-your-character_alignment")
    found = [m.group(1).lower() for m in re.finditer(r"_([A-Z][a-z]+(?: [A-Z][a-z]+)?) \([A-Z]{1,2}\)\._", text)]
    if len(found) != 9:
        raise ValueError(f"Expected nine alignments in the SRD text, found {found}")
    return found


def statblock_cr(key: str | None) -> Fraction | None:
    """A stat block's challenge rating; None with no stat block (or one that no installed creature pack has)."""
    sb = catalog.creatures().get(key or "")
    return catalog.cr_value(sb["challenge_rating"]) if sb else None


def available(keys: list[str]) -> list[str]:
    """The stat blocks of a role table that this install has (they come from creature packs, see catalog)."""
    have = catalog.creatures()
    return [k for k in keys if k in have]


def cr_label(value: Fraction | None) -> str:
    if value is None:
        return ""
    return str(value.numerator) if value.denominator == 1 else f"{value.numerator}/{value.denominator}"


def parse_cr(text: str | float | int | None) -> Fraction | None:
    if text is None or text == "":
        return None
    if isinstance(text, str) and "/" in text:
        n, d = text.split("/")
        return Fraction(int(n), int(d))
    return catalog.cr_value(float(text))


class NpcGenerator:
    def __init__(self, tables: Tables | None = None, seed: int | None = None):
        self.t = tables or load_tables()
        self.rng = random.Random(seed)

    # --- option lists ------------------------------------------------------------------------------------
    def options(self) -> dict[str, Any]:
        crs = sorted({statblock_cr(k) for r in self.t.roles.values() for k in available(r["statblocks"])})
        return {
            "race": [{"value": k, "label": v["label"]} for k, v in self.t.races.items()],
            "class": [{"value": "", "label": "None"}]
            + [{"value": c.key, "label": c.name} for c in catalog.classes().values()],
            "gender": [{"value": g, "label": g.capitalize()} for g in self.t.common["genders"]],
            "role": [{"value": k, "label": v["label"]} for k, v in self.t.roles.items()],
            "alignment": [{"value": a, "label": a} for a in alignments()],
            "disposition": [{"value": d, "label": d.capitalize()} for d in self.t.common["dispositions"]],
            "cr": [{"value": cr_label(c), "label": cr_label(c)} for c in crs],
        }

    # --- core selection ------------------------------------------------------------------------------------
    def _pick(self, seq):
        seq = list(seq)
        if not seq:
            raise GeneratorError("Nothing to choose from with these locks")
        return self.rng.choice(seq)

    def _candidates(self, locks: dict[str, Any]) -> list[tuple[str, str | None]]:
        """(role, statblock) pairs that satisfy the role, class and cr locks. With no creature pack installed a role
        has no stat blocks: it is offered once with None (the NPC gets plain numbers for the DM to fill in)."""
        role_lock, cls, cr = locks.get("role"), locks.get("class"), parse_cr(locks.get("cr"))
        pairs = []
        for role, spec in self.t.roles.items():
            if role_lock and role != role_lock:
                continue
            if cls and cls not in spec["classes"] and not role_lock:
                continue
            blocks = available(spec["statblocks"])
            if not blocks and cr is None:
                pairs.append((role, None))
            for sb in blocks:
                if cr is not None and statblock_cr(sb) != cr:
                    continue
                pairs.append((role, sb))
        if not pairs and cr is not None and role_lock:
            # Locked CR not offered by the locked role: keep the role label, use any stat block at that CR.
            for spec in self.t.roles.values():
                for sb in available(spec["statblocks"]):
                    if statblock_cr(sb) == cr:
                        pairs.append((role_lock, sb))
        return pairs

    def _name(self, race: str, gender: str) -> str:
        r = self.t.races[race]
        pool = r["names"].get(gender) or [n for v in r["names"].values() for n in v]
        return r["pattern"].format(given=self._pick(pool), family=self._pick(r["family"]))

    def _from_pool(self, race: str, key: str) -> str:
        own = self.t.races[race].get(key + "s") or self.t.races[race].get(key) or []
        if key == "appearance":
            return self._pick(own)
        return self._pick(list(own) + list(self.t.common[key + "s"]))

    def _class_for(self, role: str, locks: dict[str, Any]) -> str:
        if "class" in locks and locks["class"] is not None:
            return locks["class"]
        classes = self.t.roles[role]["classes"]
        return self._pick(classes) if classes else ""

    def generate(self, locks: dict[str, Any] | None = None) -> dict[str, Any]:
        locks = {k: v for k, v in (locks or {}).items() if k in LOCKABLE and v not in (None,)}
        unknown = set(locks.get("race") and [locks["race"]] or []) - set(self.t.races)
        if unknown:
            raise GeneratorError(f"Unknown race {unknown.pop()!r}")
        race = locks.get("race") or self._pick(self.t.races)
        gender = locks.get("gender") or self._pick(self.t.common["genders"])
        role, statblock = self._pick(self._candidates(locks))
        align = locks.get("alignment") or self._pick(alignments())
        npc = {
            "race": race,
            "gender": gender,
            "role": role,
            "class": self._class_for(role, locks),
            "alignment": align,
            "disposition": locks.get("disposition") or self._pick(self.t.common["dispositions"]),
            "statblock_key": statblock,
            "cr": cr_label(statblock_cr(statblock)),
            "name": self._name(race, gender),
            "appearance": self._from_pool(race, "appearance"),
            "trait": self._from_pool(race, "trait"),
            "quirk": self._from_pool(race, "quirk"),
            "voice": self._pick(self.t.common["voices"]),
            "mannerism": self._pick(self.t.common["mannerisms"]),
            "goal": self._pick(self.t.common["goals"]),
            "secret": self._pick(self.t.common["secrets"]),
        }
        return npc

    def reroll(self, current: dict[str, Any], field: str, locks: dict[str, Any] | None = None) -> dict[str, Any]:
        if field not in REROLLABLE:
            raise GeneratorError(f"Cannot reroll {field!r}")
        locks = {k: v for k, v in (locks or {}).items() if k in LOCKABLE and v is not None}
        if field in locks:
            raise GeneratorError(f"{field} is locked")
        npc = dict(current)
        race, gender = npc["race"], npc["gender"]
        if field == "race":
            npc["race"] = self._pick([r for r in self.t.races if r != race] or list(self.t.races))
            # Race-keyed fields follow the new race.
            npc["name"] = self._name(npc["race"], gender)
            npc["appearance"] = self._from_pool(npc["race"], "appearance")
        elif field == "gender":
            npc["gender"] = self._pick([g for g in self.t.common["genders"] if g != gender])
            npc["name"] = self._name(race, npc["gender"])
        elif field == "name":
            npc["name"] = self._name(race, gender)
        elif field == "class":
            classes = self.t.roles[npc["role"]]["classes"]
            npc["class"] = self._pick([c for c in classes if c != npc["class"]] or classes or [""])
        elif field in ("role", "cr"):
            keep = {k: v for k, v in locks.items() if k in ("role", "cr", "class")}
            keep["alignment"] = locks.get("alignment") or npc["alignment"]
            if field == "cr":
                keep.setdefault("role", npc["role"])
            pairs = self._candidates(keep)
            if field == "role":
                better = [p for p in pairs if p[0] != npc["role"]]
            else:
                better = [p for p in pairs if statblock_cr(p[1]) != statblock_cr(npc["statblock_key"])]
                if not better and "role" not in locks:
                    keep.pop("role", None)
                    better = [
                        p for p in self._candidates(keep) if statblock_cr(p[1]) != statblock_cr(npc["statblock_key"])
                    ]
            role, sb = self._pick(better or pairs)
            npc.update(role=role, statblock_key=sb, cr=cr_label(statblock_cr(sb)))
            if role != current["role"] and "class" not in locks:
                npc["class"] = self._class_for(role, locks)
        elif field == "alignment":
            npc["alignment"] = self._pick([a for a in alignments() if a != npc["alignment"]])
        elif field == "disposition":
            npc["disposition"] = self._pick([d for d in self.t.common["dispositions"] if d != npc["disposition"]])
        elif field in ("appearance", "trait", "quirk"):
            npc[field] = self._from_pool(race, field)
        else:
            pool = self.t.common[field + "s"]
            npc[field] = self._pick([x for x in pool if x != npc[field]] or pool)
        return npc


def race_speed(race_key_srd: str) -> int | None:
    """Walking speed: SRD 5.2.1 › Species › <species> › Speed trait ("30 feet"), or the `speed.walk` of an SRD 5.2.1
    stat block for races the generator takes from creatures (goblin, kobold, ...)."""
    sp = catalog.species().get(race_key_srd)
    if sp:
        for t in sp["traits"]:
            m = re.fullmatch(r"(\d+) feet\.?", t["desc"].strip())
            if t["name"] == "Speed" and m:
                return int(m.group(1))
        return None
    sb = catalog.creatures().get(race_key_srd)
    return (sb.get("speed") or {}).get("walk") if sb else None


def statblock_spellcasting_ability(sb: dict[str, Any]) -> str | None:
    # SRD 5.2.1 stat blocks: "Spellcasting. The mage casts one of the following spells, using Intelligence as the
    # spellcasting ability (spell save DC 14)".
    for t in (sb.get("actions") or []) + (sb.get("traits") or []):
        m = re.search(r"using (\w+) as the spellcasting ability", t["desc"] or "")
        if m and m.group(1).lower() in catalog.ABILITIES:
            return m.group(1).lower()
    return None


def statblock_fields(key: str | None) -> dict[str, Any]:
    """Creature fields copied from a stat block (a creature pack's or homebrew, Open5e creature shape), with
    proficiencies inferred so that skills, saves and passive scores are recomputed rather than copied. No stat block
    (none given, or no installed pack has it): no fields, so the NPC keeps the plain defaults for the DM to fill in."""
    sb = catalog.creatures().get(key or "")
    if sb is None:
        return {"statblock_key": None}
    scores = sb["ability_scores"]
    mods = rules.modifiers(scores)
    pb = rules.proficiency_bonus_for_cr(sb["challenge_rating"])
    skill_prof, skill_exp = [], []
    for skill, bonus in (sb.get("skill_bonuses") or {}).items():
        kind = rules.infer_proficiency(
            bonus, mods[next(s.ability for s in catalog.rules().skills if s.key == skill)], pb
        )
        (skill_exp if kind == "expertise" else skill_prof if kind == "proficient" else []).append(skill)
    save_prof = [a for a, b in (sb.get("saving_throws") or {}).items() if b is not None and b >= mods[a] + pb]
    return {
        **{a: scores[a] for a in catalog.ABILITIES},
        "max_hp": sb["hit_points"],
        "current_hp": sb["hit_points"],
        "armor_class": sb["armor_class"],
        "speed": (sb.get("speed") or {}).get("walk") or 30,
        "challenge_rating": cr_label(catalog.cr_value(sb["challenge_rating"])),
        "statblock_key": key,
        "skill_proficiencies": skill_prof,
        "skill_expertise": skill_exp,
        "save_proficiencies": save_prof,
        "spellcasting_ability": statblock_spellcasting_ability(sb),
        "actions": [
            {"name": a["name"], "desc": a["desc"], "action_type": a.get("action_type") or "ACTION"}
            for a in sb.get("actions") or []
        ],
        "traits": [{"name": t["name"], "desc": t["desc"]} for t in sb.get("traits") or []],
    }


def to_npc_fields(gen: dict[str, Any], tables: Tables | None = None) -> dict[str, Any]:
    """Turn a generated result into NPC create fields."""
    t = tables or load_tables()
    race = t.races[gen["race"]]
    fields = statblock_fields(gen["statblock_key"])
    speed = race_speed(race["srd_key"])
    if speed:
        fields["speed"] = speed
    cls = catalog.classes().get(gen.get("class") or "")
    role_label = t.roles.get(gen["role"], {}).get("label", gen["role"])
    return {
        **fields,
        "name": gen["name"],
        "race": race["label"],
        "gender": gen["gender"],
        "role": role_label,
        "npc_class": cls.name if cls else "",
        "alignment": gen["alignment"],
        "disposition": gen["disposition"],
        "appearance": gen["appearance"],
        "personality": f"{gen['trait']}. Quirk: {gen['quirk']}.",
        "voice": gen["voice"],
        "mannerisms": gen["mannerism"],
        "goals": gen["goal"],
        "secrets": gen["secret"],
        "tags": [role_label.lower(), race["label"].lower()],
    }
