"""Premade player characters: three per SRD class, level 1, ready to drop into a party.

The names, pitches and personalities are original writing for this app, not SRD text. They nod at public-domain
stories (Robin Hood, Faust, Sleepy Hollow, Sherlock Holmes) and at general memes and tropes, never at trademarked
characters or real people. All game numbers come from the SRD snapshot through app.srd.catalog:

- ability scores: the Standard Array, placed in each character's priority order;
- skills: the background's two skills plus picks from the class's own list (validated in tests);
- level-1 hit points from the class, plus the Constitution modifier;
- unarmored Armor Class (base + Dexterity modifier) and the species' Speed.
Armor isn't included: the DM or player adds it and adjusts AC.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from app.domain import rules
from app.srd import catalog


@dataclass(frozen=True)
class Premade:
    id: str
    name: str
    class_name: str
    species: str
    background: str
    priority: tuple[str, ...]  # abilities, best first: the Standard Array is placed in this order
    skills: tuple[str, ...]  # preferred class skills, in order (background skills are added on top)
    pitch: str


STR, DEX, CON, INT, WIS, CHA = "strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"

PREMADES: tuple[Premade, ...] = (
    # Barbarian
    Premade(
        "grunhilda",
        "Grunhilda Smashwell",
        "Barbarian",
        "Goliath",
        "Soldier",
        (STR, CON, DEX, WIS, CHA, INT),
        ("perception", "survival"),
        "Believes every problem is a nail and that she is, technically, a very large hammer. Apologises after.",
    ),
    Premade(
        "krug",
        "Krug the Considerate",
        "Barbarian",
        "Orc",
        "Acolyte",
        (STR, CON, WIS, DEX, CHA, INT),
        ("animal_handling", "athletics"),
        "Asks whether everyone is comfortable with him raging before he rages. Has a little painted dog on his "
        "shield, sitting in a burning room, smiling.",
    ),
    Premade(
        "brawla",
        "Brawla Stepclimber",
        "Barbarian",
        "Dwarf",
        "Criminal",
        (STR, CON, DEX, WIS, INT, CHA),
        ("athletics", "intimidation"),
        "Trains by running up the temple steps at dawn and punching hanging sides of beef. Hums her own "
        "training montage.",
    ),
    # Bard
    Premade(
        "rick",
        "Rick Rollins",
        "Bard",
        "Human",
        "Criminal",
        (CHA, DEX, CON, WIS, INT, STR),
        ("deception", "performance", "persuasion"),
        "Promises he will never give up on you, and tricks people into hearing the same song again and again.",
    ),
    Premade(
        "balladface",
        "Ballad McBalladface",
        "Bard",
        "Gnome",
        "Sage",
        (CHA, DEX, INT, CON, WIS, STR),
        ("performance", "persuasion", "insight"),
        "Won a naming contest. Nobody remembers voting. Knows a ballad for every occasion, including this one.",
    ),
    Premade(
        "shanty",
        "Shanty Seawell",
        "Bard",
        "Halfling",
        "Soldier",
        (CHA, DEX, CON, WIS, INT, STR),
        ("performance", "persuasion", "insight"),
        "Started a sea-shanty craze on a landlocked continent. Nobody knows how it spread; everybody knows the chorus.",
    ),
    # Cleric
    Premade(
        "mercy",
        "Sister Mercy Healsworth",
        "Cleric",
        "Human",
        "Acolyte",
        (WIS, CON, STR, CHA, DEX, INT),
        ("medicine", "persuasion"),
        "Treats every scraped knee like a boss fight. Her first prayer for anything broken: have you tried "
        "turning it off and on again?",
    ),
    Premade(
        "tuck",
        "Brother Tuck Pintsworth",
        "Cleric",
        "Dwarf",
        "Acolyte",
        (WIS, STR, CON, CHA, DEX, INT),
        ("medicine", "history"),
        "Chaplain to a merry band of outlaws in the greenwood. Keeps spirits high and tankards higher.",
    ),
    Premade(
        "thyme",
        "Father Thyme",
        "Cleric",
        "Elf",
        "Sage",
        (WIS, CON, DEX, INT, CHA, STR),
        ("insight", "medicine"),
        "Patron saint of punctuality. Firmly believes every time-travel paradox is just bad scheduling.",
    ),
    # Druid
    Premade(
        "willow",
        "Willow Greenbottom",
        "Druid",
        "Halfling",
        "Sage",
        (WIS, CON, DEX, INT, CHA, STR),
        ("nature", "animal_handling"),
        "Carries a potted sapling named Gerald everywhere. Gerald only ever says his own name. She finds this "
        "deeply moving.",
    ),
    Premade(
        "hollowoak",
        "Old Man Hollow-Oak",
        "Druid",
        "Gnome",
        "Acolyte",
        (WIS, CON, INT, DEX, CHA, STR),
        ("nature", "survival"),
        "Yells at clouds, and sometimes the clouds yell back. Wants everyone off his lawn. His lawn is the forest.",
    ),
    Premade(
        "thornwyn",
        "Thornwyn Rootwell",
        "Druid",
        "Human",
        "Soldier",
        (WIS, CON, DEX, STR, INT, CHA),
        ("survival", "perception"),
        "Survival expert who will eat anything if it builds character. Improvises, adapts, overcomes, and "
        "narrates all three.",
    ),
    # Fighter
    Premade(
        "lance",
        "Sir Lance-a-Little",
        "Fighter",
        "Human",
        "Soldier",
        (STR, CON, DEX, WIS, CHA, INT),
        ("perception", "history"),
        "Insists every wound is just a scratch, no matter how many limbs the situation involves.",
    ),
    Premade(
        "mara",
        "Mara Onemove",
        "Fighter",
        "Elf",
        "Soldier",
        (DEX, CON, STR, WIS, INT, CHA),
        ("acrobatics", "perception"),
        "Knows exactly one sword move and has practised it ten thousand times. You should be afraid.",
    ),
    Premade(
        "gus",
        "Gus 'One More Rep' Ironsides",
        "Fighter",
        "Dwarf",
        "Criminal",
        (STR, CON, DEX, WIS, CHA, INT),
        ("athletics", "survival"),
        "Has never skipped leg day. Calls his shield 'the bench' and his greatsword 'cardio'.",
    ),
    # Monk
    Premade(
        "wuwei",
        "Master Wu-Wei Noodlefoot",
        "Monk",
        "Human",
        "Acolyte",
        (DEX, WIS, CON, STR, INT, CHA),
        ("acrobatics", "athletics"),
        "Teaches enlightenment through chores. His students are starting to suspect the chores are just chores.",
    ),
    Premade(
        "pip",
        "Pip Quickfist",
        "Monk",
        "Halfling",
        "Criminal",
        (DEX, WIS, CON, STR, CHA, INT),
        ("acrobatics", "athletics"),
        "Once started running and didn't stop for three years. Collected a following, then a beard, then "
        "enlightenment.",
    ),
    Premade(
        "kai",
        "Grandmother Kai",
        "Monk",
        "Elf",
        "Sage",
        (DEX, WIS, CON, INT, STR, CHA),
        ("insight", "religion"),
        "Looks frail; folds steel. Has unlocked her final form exactly once and refuses to talk about it.",
    ),
    # Paladin
    Premade(
        "gallant",
        "Sir Gallant Shinyboots",
        "Paladin",
        "Human",
        "Soldier",
        (STR, CHA, CON, WIS, DEX, INT),
        ("persuasion", "insight"),
        "Polishes his armour until it blinds the enemy. He follows a code. The code is mostly about polishing.",
    ),
    Premade(
        "verity",
        "Dame Verity Goodwin",
        "Paladin",
        "Dwarf",
        "Acolyte",
        (STR, CHA, CON, WIS, DEX, INT),
        ("athletics", "persuasion"),
        "So lawful good it's a little exhausting. Has filed a formal complaint against a dragon for hoarding "
        "without a permit.",
    ),
    Premade(
        "ardent",
        "Ser Ardent Pointsworth",
        "Paladin",
        "Dragonborn",
        "Soldier",
        (STR, CHA, CON, WIS, DEX, INT),
        ("persuasion", "medicine"),
        "Believes there is only one way, and it is whichever way he is currently pointing.",
    ),
    # Ranger
    Premade(
        "robyn",
        "Robyn Lockshot",
        "Ranger",
        "Human",
        "Criminal",
        (DEX, WIS, CON, STR, CHA, INT),
        ("perception", "survival", "nature"),
        "Steals from the rich and gives to the poor, minus a modest handling fee. Splits arrows for fun.",
    ),
    Premade(
        "twig",
        "Twig Tracksworth",
        "Ranger",
        "Halfling",
        "Soldier",
        (DEX, WIS, CON, INT, CHA, STR),
        ("survival", "stealth", "perception"),
        "Can track a rabbit across bare rock and a lost sock across a crowded tavern. Has never lost a trail; "
        "frequently loses lunch.",
    ),
    Premade(
        "danger",
        "Ranger Danger Smith",
        "Ranger",
        "Orc",
        "Sage",
        (DEX, WIS, CON, STR, INT, CHA),
        ("survival", "animal_handling", "perception"),
        "Ranger by trade, Danger by middle name, Smith because the forms needed a surname.",
    ),
    # Rogue
    Premade(
        "sly",
        "Sly Ninefingers",
        "Rogue",
        "Halfling",
        "Criminal",
        (DEX, INT, CON, WIS, CHA, STR),
        ("perception", "deception", "investigation", "acrobatics"),
        "Has picked every lock in the city and the pocket of every tax collector. Please don't count her fingers.",
    ),
    Premade(
        "moriarty",
        "Professor Mori Arty",
        "Rogue",
        "Tiefling",
        "Sage",
        (DEX, INT, CHA, CON, WIS, STR),
        ("deception", "investigation", "persuasion", "insight"),
        "A self-styled Napoleon of crime who has so far only stolen napoleons. The pastry. Keeps a rival "
        "detective's portrait on the wall for motivation.",
    ),
    Premade(
        "shade",
        "Shade McQuiet",
        "Rogue",
        "Elf",
        "Criminal",
        (DEX, WIS, CON, INT, CHA, STR),
        ("perception", "acrobatics", "investigation", "athletics"),
        "Moves so silently even she doesn't know where she is. Has a sixth sense for treasure and a seventh for "
        "traps (the seventh is unreliable).",
    ),
    # Sorcerer
    Premade(
        "sparky",
        "Sparky Firehands",
        "Sorcerer",
        "Dragonborn",
        "Criminal",
        (CHA, CON, DEX, WIS, INT, STR),
        ("intimidation", "arcana"),
        "Has set three libraries on fire by accident. Insists only two of them count.",
    ),
    Premade(
        "destiny",
        "Destiny Chosenwell",
        "Sorcerer",
        "Human",
        "Acolyte",
        (CHA, CON, DEX, WIS, INT, STR),
        ("persuasion", "arcana"),
        "Prophesied as The Chosen One. The prophecy had a typo. She is doing her best anyway.",
    ),
    Premade(
        "tempest",
        "Tempest Sneezewind",
        "Sorcerer",
        "Gnome",
        "Sage",
        (CHA, CON, DEX, INT, WIS, STR),
        ("insight", "persuasion"),
        "Every sneeze is a small thunderclap. Carries handkerchiefs rated for lightning.",
    ),
    # Warlock
    Premade(
        "faustina",
        "Faustina Dealwell",
        "Warlock",
        "Tiefling",
        "Sage",
        (CHA, CON, DEX, INT, WIS, STR),
        ("deception", "investigation"),
        "Read the fine print of her pact exactly once. Her patron has been regretting it ever since.",
    ),
    Premade(
        "ichabod",
        "Ichabod Graves",
        "Warlock",
        "Human",
        "Acolyte",
        (CHA, CON, DEX, WIS, INT, STR),
        ("history", "intimidation"),
        "A nervous schoolteacher who made a pact with a headless rider for 'peace of mind'. Ironic, in hindsight.",
    ),
    Premade(
        "glitterpact",
        "Velmorra Glitterpact",
        "Warlock",
        "Elf",
        "Criminal",
        (CHA, DEX, CON, WIS, INT, STR),
        ("arcana", "deception"),
        "Signed her pact in glitter ink. Her patron is a nameless cosmic horror and is, frankly, very into it.",
    ),
    # Wizard
    Premade(
        "archibald",
        "Archibald Fizzwick",
        "Wizard",
        "Elf",
        "Sage",
        (INT, CON, DEX, WIS, CHA, STR),
        ("investigation", "nature"),
        "Sufficiently advanced to be indistinguishable from technology. Claims he invented an 'off' cantrip and "
        "can't find it.",
    ),
    Premade(
        "hermia",
        "Hermia Bookworth",
        "Wizard",
        "Human",
        "Acolyte",
        (INT, CON, DEX, WIS, CHA, STR),
        ("arcana", "investigation"),
        "Has read every book in the library, including the ones that read her back. Her hand is permanently raised.",
    ),
    Premade(
        "owlbert",
        "Owlbert Pointyhat",
        "Wizard",
        "Gnome",
        "Criminal",
        (INT, DEX, CON, WIS, CHA, STR),
        ("arcana", "history"),
        "Keeps an emergency owl in his hat. Nobody, including the owl, knows how it got there.",
    ),
)


def _class(premade: Premade):
    c = catalog.class_by_name(premade.class_name)
    if c is None:
        raise LookupError(f"{premade.name}: no SRD class {premade.class_name!r}")
    return c


def build(premade: Premade) -> dict[str, Any]:
    """The premade as PlayerIn fields, with every number taken from the SRD snapshot."""
    cls = _class(premade)
    scores = dict(zip(premade.priority, catalog.standard_array(), strict=True))
    mods = rules.modifiers(scores)
    background = catalog.backgrounds()[premade.background]
    count, options = catalog.class_skill_choices()[cls.key]
    skills = list(background["skills"])
    for s in [*premade.skills, *options]:
        if len(skills) >= len(background["skills"]) + count:
            break
        if s in options and s not in skills:
            skills.append(s)
    return {
        "name": premade.name,
        "race": premade.species,
        "class_key": cls.key,
        "level": 1,
        "background": premade.background,
        **scores,
        "max_hp": max(1, catalog.level1_hp_base(cls.key) + mods["constitution"]),
        "armor_class": catalog.unarmored_ac_base() + mods["dexterity"],
        "speed": catalog.species_speed(premade.species),
        "skill_proficiencies": skills,
        "backstory": premade.pitch,
    }


def listing() -> list[dict[str, Any]]:
    out = []
    for p in PREMADES:
        b = build(p)
        out.append({"id": p.id, "class_name": p.class_name, "pitch": p.pitch, **b})
    return out


def by_id(pid: str) -> Premade | None:
    return next((p for p in PREMADES if p.id == pid), None)
