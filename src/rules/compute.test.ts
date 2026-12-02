/**
 * Rules engine tests. Expected values are computed from snapshot tables (not remembered numbers),
 * or come from worked examples quoted in the SRD text itself.
 */
import { describe, expect, it } from 'vitest';
import { core } from '@/data/srd/core';
import type { Ability } from '@/data/srd';
import { fakeClock } from '@/model/clock';
import type { CustomDef } from '@/model/custom';
import { applySheetChanges, materializeSheet, newSheetDoc, set, setIn, type InventoryEntry, type Sheet, type SheetChange } from '@/model/sheet';
import { emptyVitals, type VitalsState } from '@/model/vitals';
import { abilityModifier, compute, proficiencyBonusFor, type RulesData } from './compute';
import { planRest } from './rest';
import { previewLevelUp } from './levelUp';

const data: RulesData = { ...core };
const R = core.rules;
const cls = (name: string) => core.classes.find((c) => c.name === name)!;
const sp = (name: string) => core.species.find((s) => s.name === name)!;
const armor = (name: string) => core.armor.find((a) => a.name === name)!;
const weapon = (name: string) => core.weapons.find((w) => w.name === name)!;
const mod = (score: number) => abilityModifier(score, R);

function sheetWith(changes: SheetChange[]): Sheet {
  const clock = fakeClock();
  return materializeSheet(applySheetChanges(newSheetDoc(clock), changes, clock));
}
function scores(s: Partial<Record<Ability, number>>): SheetChange {
  return set('abilityBase', { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10, ...s });
}
let order = 0;
function inv(ref: string, name: string, equipped = true, extra: Partial<InventoryEntry> = {}): SheetChange {
  const id = `i${++order}`;
  return setIn('inventory', id, { id, ref, name, qty: 1, equipped, attuned: false, order, ...extra });
}
const run = (s: Sheet, v: VitalsState = emptyVitals()) => compute(s, v, data);

describe('core numbers', () => {
  it('ability modifiers follow the SRD table', () => {
    for (const row of R.abilityModifiers) {
      expect(mod(row.min)).toBe(row.value);
      expect(mod(row.max)).toBe(row.value);
    }
  });

  it('proficiency bonus follows the SRD table by total level', () => {
    for (let l = 1; l <= 20; l++) {
      const s = sheetWith([set('classes', [{ classRef: cls('Fighter').key, level: l }])]);
      expect(run(s).profBonus.value).toBe(proficiencyBonusFor(l, R));
    }
  });

  it('SRD example: Wisdom 15 + Perception proficiency → Passive Perception 14 at level 1', () => {
    const s = sheetWith([scores({ wis: 15 }), set('classes', [{ classRef: cls('Fighter').key, level: 1 }]), setIn('skills', 'perception', 'proficient')]);
    expect(run(s).passivePerception.value).toBe(14);
  });

  it('saves use the first class\'s Core Traits saving throws', () => {
    const f = cls('Fighter');
    const s = sheetWith([scores({ str: 16, con: 14 }), set('classes', [{ classRef: f.key, level: 1 }])]);
    const c = run(s);
    for (const a of f.savingThrows) expect(c.saves[a].proficient).toBe(true);
    expect(c.saves.str.stat.value).toBe(mod(16) + proficiencyBonusFor(1, R));
    expect(c.saves.int.proficient).toBe(false);
  });

  it('skills: background proficiency, expertise doubles PB, Jack of All Trades adds half PB', () => {
    const bard = cls('Bard');
    const bg = core.backgrounds[0]!;
    const s = sheetWith([
      scores({ cha: 16 }), set('backgroundRef', bg.key), set('classes', [{ classRef: bard.key, level: 2 }]), setIn('skills', 'persuasion', 'expertise'),
    ]);
    const c = run(s);
    const pb = proficiencyBonusFor(2, R);
    expect(c.skills.persuasion!.stat.value).toBe(mod(16) + pb * R.expertiseMultiplier);
    expect(c.skills[bg.skillProficiencies[0]!]!.prof).toBe('proficient');
    const jack = bard.features.find((f) => f.name === 'Jack of All Trades')!;
    const lacking = R.skills.find((k) => k.key !== 'persuasion' && !bg.skillProficiencies.includes(k.key))!;
    expect(c.skills[lacking.key]!.stat.value).toBe(mod(10) + (jack.levels[0]!.level <= 2 ? Math.floor(pb / 2) : 0));
  });
});

describe('hit points', () => {
  it('level 1 and fixed per-level HP from the SRD tables, Con applied every level', () => {
    const f = cls('Fighter');
    const s = sheetWith([scores({ con: 14 }), set('classes', [{ classRef: f.key, level: 3 }])]);
    const expected = R.level1HitPoints.Fighter! + mod(14) + 2 * (R.fixedHitPointsPerLevel.Fighter! + mod(14));
    expect(run(s).hpMax.value).toBe(expected);
  });

  it('multiclass: level-1 HP only for the first class; rolled values used when chosen', () => {
    const s = sheetWith([scores({ con: 12 }), set('hpMode', 'rolled'), set('classes', [
      { classRef: cls('Wizard').key, level: 2, hpRolls: [3] },
      { classRef: cls('Fighter').key, level: 1, hpRolls: [7] },
    ])]);
    expect(run(s).hpMax.value).toBe(R.level1HitPoints.Wizard! + mod(12) + (3 + mod(12)) + (7 + mod(12)));
  });

  it('Dwarven Toughness adds 1 per level', () => {
    const base = [scores({}), set('classes', [{ classRef: cls('Fighter').key, level: 4 }])];
    const a = run(sheetWith(base)).hpMax.value;
    const b = run(sheetWith([...base, set('speciesRef', sp('Dwarf').key)])).hpMax.value;
    expect(b - a).toBe(4);
  });

  it('current HP reflects vitals damage', () => {
    const s = sheetWith([set('classes', [{ classRef: cls('Fighter').key, level: 1 }])]);
    const c = run(s, { ...emptyVitals(), damage: 3, temp: 2 });
    expect(c.hp).toEqual({ current: c.hp.max - 3, max: c.hp.max, temp: 2 });
  });
});

describe('armor class', () => {
  it('unarmored: base + Dex; heavy armor ignores Dex; light adds Dex; Shield adds its value', () => {
    const base = [scores({ dex: 16, str: 15 }), set('classes', [{ classRef: cls('Fighter').key, level: 1 }])];
    expect(run(sheetWith(base)).ac.value).toBe(R.unarmoredBase + mod(16));
    const cm = armor('Chain Mail');
    expect(run(sheetWith([...base, inv(`srd:${cm.key}`, cm.name)])).ac.value).toBe(cm.base);
    const la = armor('Leather Armor');
    const sh = armor('Shield');
    expect(run(sheetWith([...base, inv(`srd:${la.key}`, la.name), inv(`srd:${sh.key}`, sh.name)])).ac.value).toBe(la.base + mod(16) + sh.base);
  });

  it('medium armor caps Dex', () => {
    const ha = armor('Half Plate Armor');
    const s = sheetWith([scores({ dex: 18 }), set('classes', [{ classRef: cls('Fighter').key, level: 1 }]), inv(`srd:${ha.key}`, ha.name)]);
    expect(run(s).ac.value).toBe(ha.base + Math.min(mod(18), ha.dexCap!));
  });

  it('Unarmored Defense from SRD text: Barbarian keeps Shield, Monk loses it', () => {
    const sh = armor('Shield');
    const barb = sheetWith([scores({ dex: 14, con: 16 }), set('classes', [{ classRef: cls('Barbarian').key, level: 1 }]), inv(`srd:${sh.key}`, sh.name)]);
    expect(run(barb).ac.value).toBe(10 + mod(14) + mod(16) + sh.base);
    const monk = sheetWith([scores({ dex: 16, wis: 16 }), set('classes', [{ classRef: cls('Monk').key, level: 1 }])]);
    expect(run(monk).ac.value).toBe(10 + mod(16) + mod(16));
    const monkShield = sheetWith([scores({ dex: 16, wis: 16 }), set('classes', [{ classRef: cls('Monk').key, level: 1 }]), inv(`srd:${sh.key}`, sh.name)]);
    // With a Shield the Monk formula is unavailable; the better of the remaining options is used.
    expect(run(monkShield).ac.value).toBe(Math.max(R.unarmoredBase + mod(16) + sh.base, 10 + mod(16) + mod(16)));
  });

  it('Defense feat adds its bonus only while armored', () => {
    const defense = core.feats.find((f) => f.name === 'Defense')!;
    const la = armor('Leather Armor');
    const base = [scores({ dex: 14 }), set('classes', [{ classRef: cls('Fighter').key, level: 1 }]), setIn('feats', 'f1', { id: 'f1', ref: defense.key, source: 'level' })];
    expect(run(sheetWith(base)).ac.value).toBe(R.unarmoredBase + mod(14));
    expect(run(sheetWith([...base, inv(`srd:${la.key}`, la.name)])).ac.value).toBe(la.base + mod(14) + 1);
  });
});

describe('spellcasting', () => {
  it('spell save DC and attack use the SRD formulas', () => {
    const w = cls('Wizard');
    const s = sheetWith([scores({ int: 17 }), set('classes', [{ classRef: w.key, level: 5 }])]);
    const c = run(s);
    const pb = proficiencyBonusFor(5, R);
    expect(c.spellcasting[0]!.ability).toBe('int');
    expect(c.spellcasting[0]!.dc.value).toBe(R.spellSaveDcBase + mod(17) + pb);
    expect(c.spellcasting[0]!.attack.value).toBe(mod(17) + pb);
    expect(c.slots.map((x) => x.max)).toEqual(w.spellSlots[5]!.filter((n) => n > 0));
  });

  it('SRD example: Ranger 4 / Sorcerer 3 counts as level 5 on the Multiclass Spellcaster table', () => {
    const s = sheetWith([set('classes', [{ classRef: cls('Ranger').key, level: 4 }, { classRef: cls('Sorcerer').key, level: 3 }])]);
    expect(run(s).slots.map((x) => x.max)).toEqual(R.multiclassSlots[5]!.filter((n) => n > 0));
  });

  it('Warlock Pact Magic slots are separate', () => {
    const wl = cls('Warlock');
    const c = run(sheetWith([set('classes', [{ classRef: wl.key, level: 5 }])]), { ...emptyVitals(), pactSlotsUsed: 1 });
    expect(c.pact).toEqual({ ...wl.pactSlots![5]!, used: 1 });
    expect(c.slots).toEqual([]);
  });
});

describe('attacks', () => {
  it('melee uses Str, ranged uses Dex, Finesse uses the better; proficiency from class training', () => {
    const base = [scores({ str: 16, dex: 14 }), set('classes', [{ classRef: cls('Wizard').key, level: 1 }])];
    const ls = weapon('Longsword');
    const dg = weapon('Dagger');
    const lb = weapon('Longbow');
    const c = run(sheetWith([...base, inv(`srd:${ls.key}`, ls.name), inv(`srd:${dg.key}`, dg.name), inv(`srd:${lb.key}`, lb.name)]));
    const pb = proficiencyBonusFor(1, R);
    const row = (n: string) => c.attacks.find((a) => a.name === n)!;
    // Wizard: "Simple weapons" only.
    expect(row('Longsword').hit.value).toBe(mod(16));
    expect(row('Dagger').hit.value).toBe(Math.max(mod(16), mod(14)) + pb);
    expect(row('Longbow').hit.value).toBe(mod(14));
    expect(row('Longbow').ranged).toBe(true);
    expect(row('Longsword').damage.value).toBe(mod(16));
    expect(row('Longsword').damageDice).toBe(ls.damageDice);
  });

  it('Rogue is proficient with martial weapons that have the Finesse or Light property', () => {
    const rapier = core.weapons.find((w) => w.category === 'martial' && w.finesse)!;
    const heavy = core.weapons.find((w) => w.category === 'martial' && !w.properties.some((p) => p.name === 'Finesse' || p.name === 'Light'))!;
    const c = run(sheetWith([set('classes', [{ classRef: cls('Rogue').key, level: 1 }]), inv(`srd:${rapier.key}`, rapier.name), inv(`srd:${heavy.key}`, heavy.name)]));
    expect(c.attacks.find((a) => a.name === rapier.name)!.proficient).toBe(true);
    expect(c.attacks.find((a) => a.name === heavy.name)!.proficient).toBe(false);
  });
});

describe('resources, exhaustion, overrides, custom effects', () => {
  it('class table resources and species uses equal to PB', () => {
    const b = cls('Barbarian');
    const s = sheetWith([set('classes', [{ classRef: b.key, level: 3 }]), set('speciesRef', sp('Dragonborn').key)]);
    const c = run(s);
    const rages = c.resources.find((r) => r.id === b.resources[0]!.key)!;
    expect(rages.max).toBe(Number(b.resources[0]!.values[3]));
    expect(c.resources.find((r) => r.label === 'Breath Weapon')!.max).toBe(proficiencyBonusFor(3, R));
  });

  it('Exhaustion reduces Speed by the SRD amount per level', () => {
    const s = sheetWith([set('speciesRef', sp('Human').key), set('classes', [{ classRef: cls('Fighter').key, level: 1 }])]);
    const c = run(s, { ...emptyVitals(), exhaustion: 2 });
    expect(c.speed.value).toBe(sp('Human').speed - 2 * R.exhaustion.speedPenaltyPerLevel);
    expect(c.exhaustion.d20Penalty).toBe(2 * R.exhaustion.d20PenaltyPerLevel);
  });

  it('overrides: set replaces, bonus adds, both keep the computed value', () => {
    const base = [scores({ dex: 14 }), set('classes', [{ classRef: cls('Fighter').key, level: 1 }])];
    const set17 = run(sheetWith([...base, setIn('overrides', 'ac', { mode: 'set', value: 17 })]));
    expect(set17.ac.value).toBe(17);
    expect(set17.ac.computed).toBe(R.unarmoredBase + mod(14));
    const plus2 = run(sheetWith([...base, setIn('overrides', 'initiative', { mode: 'bonus', value: 2 })]));
    expect(plus2.initiative.value).toBe(mod(14) + 2);
    expect(plus2.initiative.override?.mode).toBe('bonus');
  });

  it('custom feature effects: bonuses, proficiencies, resources, AC formula; inactive above its level', () => {
    const def: CustomDef = {
      id: 'x1', kind: 'feature', name: 'Homebrew Gift', description: 'User-created', source: 'custom', createdAt: 0, level: 1,
      effects: [
        { type: 'bonus', target: 'ac', value: 1 },
        { type: 'bonus', target: 'speed', value: 5 },
        { type: 'proficiency', kind: 'skill', key: 'stealth', level: 'expertise' },
        { type: 'resource', id: 'gift', label: 'Gift', max: 3, recharge: { short: 'none', long: 'all' } },
      ],
    };
    const s = sheetWith([scores({ dex: 14 }), set('speciesRef', sp('Human').key), set('classes', [{ classRef: cls('Fighter').key, level: 1 }]), setIn('custom', def.id, def)]);
    const c = run(s);
    expect(c.ac.value).toBe(R.unarmoredBase + mod(14) + 1);
    expect(c.speed.value).toBe(sp('Human').speed + 5);
    expect(c.skills.stealth!.prof).toBe('expertise');
    expect(c.resources.find((r) => r.id === 'gift')!.max).toBe(3);
    expect(c.features.some((f) => f.custom && f.name === 'Homebrew Gift')).toBe(true);
    const later = run(sheetWith([setIn('custom', def.id, { ...def, level: 5 }), set('classes', [{ classRef: cls('Fighter').key, level: 1 }])]));
    expect(later.resources.find((r) => r.id === 'gift')).toBeUndefined();
  });

  it('custom species and class work without SRD data', () => {
    const species: CustomDef = { id: 's1', kind: 'species', name: 'Starfolk', description: '', source: 'custom', createdAt: 0, effects: [], speed: 35 };
    const klass: CustomDef = { id: 'c1', kind: 'class', name: 'Spellblade', description: '', source: 'custom', createdAt: 0, effects: [], hitDie: 8, hpLevel1: 9, hpPerLevel: 5, savingThrows: ['dex', 'int'], spellcastingAbility: 'int', casterType: 'HALF' };
    const s = sheetWith([scores({ con: 14, int: 16 }), setIn('custom', 's1', species), setIn('custom', 'c1', klass), set('speciesRef', 'custom:s1'), set('classes', [{ classRef: 'custom:c1', level: 2 }])]);
    const c = run(s);
    expect(c.speed.value).toBe(35);
    expect(c.hpMax.value).toBe(9 + mod(14) + 5 + mod(14));
    expect(c.saves.int.proficient).toBe(true);
    expect(c.spellcasting[0]!.ability).toBe('int');
    expect(c.hitDice).toEqual([{ die: 8, total: 2, used: 0 }]);
  });
});

describe('rests and level-up', () => {
  it('short rest restores "one" and "all short" resources; long rest restores the rest, slots, exhaustion', () => {
    const b = cls('Barbarian');
    const s = sheetWith([set('classes', [{ classRef: b.key, level: 3 }])]);
    const v = { ...emptyVitals(), resourcesUsed: { [b.resources[0]!.key]: 2 }, exhaustion: 2 };
    const c = run(s, v);
    expect(planRest('short', c, R).resources).toEqual({ [b.resources[0]!.key]: 1 });
    const long = planRest('long', c, R);
    expect(long.resources).toEqual({ [b.resources[0]!.key]: 'all' });
    expect(long.exhaustionRemoved).toBe(R.exhaustion.longRestRemoves);
    expect(long.clearTemp).toBe(true);
  });

  it('Warlock pact slots return on a short rest; Wizard slots only on a long rest', () => {
    const wl = run(sheetWith([set('classes', [{ classRef: cls('Warlock').key, level: 3 }])]));
    expect(planRest('short', wl, R).pactSlots).toBe(true);
    const wz = run(sheetWith([set('classes', [{ classRef: cls('Wizard').key, level: 3 }])]));
    expect(planRest('short', wz, R).slots).toBe(false);
    expect(planRest('long', wz, R).slots).toBe(true);
  });

  it('level-up preview shows new features, subclass choice, PB and HP', () => {
    const f = cls('Fighter');
    const s = sheetWith([set('classes', [{ classRef: f.key, level: 2 }])]);
    const p = previewLevelUp(s, data, f.key, 14);
    expect(p.toClassLevel).toBe(3);
    expect(p.choosesSubclass).toBe(f.subclassLevel === 3);
    expect(p.features.map((x) => x.name)).toEqual(f.features.filter((x) => x.levels.some((l) => l.level === 3)).map((x) => x.name));
    expect(p.hpFixed).toBe(R.fixedHitPointsPerLevel.Fighter! + mod(14));
  });
});
