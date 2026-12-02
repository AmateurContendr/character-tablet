/**
 * Pure rules engine: Sheet + Vitals + SRD data → every number shown on the sheet.
 * No React, no storage, no clocks. Each rule cites its SRD 5.2.1 source (snapshot entry).
 */
import type {
  Ability, ArmorInfo, BackgroundInfo, ClassInfo, FeatInfo, ItemInfo, RulesTables, SpeciesInfo, SrdMagicItem, SrdSpell, WeaponInfo,
} from '@/data/srd';
import { ABILITY_KEYS } from '@/data/srd';
import type { CustomDef, Effect } from '@/model/custom';
import { customIdFromRef, isCustomRef } from '@/model/custom';
import type { InventoryEntry, ProfLevel, Sheet } from '@/model/sheet';
import type { VitalsState } from '@/model/vitals';
import { currentHp } from '@/model/vitals';
import { makeStat, type Stat, type StatPart } from './stat';
import {
  acFormulaFrom, addsPbToInitiative, armoredAcBonus, featSpellAbilities, hpBonusFrom, isJackOfAllTrades, magicAcBonus,
  magicWeaponBonus, parseWeaponTraining, speedBonusFrom, usesFrom,
} from './srdEffects';

export interface RulesData {
  rules: RulesTables;
  classes: ClassInfo[];
  species: SpeciesInfo[];
  backgrounds: BackgroundInfo[];
  feats: FeatInfo[];
  weapons: WeaponInfo[];
  armor: ArmorInfo[];
  items: ItemInfo[];
  /** Optional (lazy-loaded); without it, magic items fall back to their stored name/weight. */
  magicItems?: Map<string, SrdMagicItem>;
  spells?: Map<string, SrdSpell>;
}

export type Recharge = { short: 'none' | 'one' | 'all'; long: 'none' | 'all' };

export interface ResourceInfo { id: string; label: string; max: number; recharge: Recharge; source: string }

export interface FeatureEntry {
  key: string;
  name: string;
  desc: string;
  source: string;
  level?: number;
  custom?: boolean;
  /** Linked limited-use counter. */
  resourceId?: string;
}

export interface AttackRow {
  id: string;
  name: string;
  hit: Stat;
  damage: Stat;
  damageDice: string;
  damageType: string;
  proficient: boolean;
  ranged: boolean;
  equipped: boolean;
  properties: string[];
  mastery?: string;
  range?: string;
}

export interface SpellcastingSource {
  id: string;
  label: string;
  ability: Ability;
  dc: Stat;
  attack: Stat;
  cantrips?: number;
  prepared?: number;
}

export interface ClassSummary {
  ref: string;
  name: string;
  level: number;
  hitDie: number;
  subclassName?: string;
  custom: boolean;
  info?: ClassInfo;
}

export interface ResolvedItem {
  name: string;
  desc: string;
  weight: number;
  category: string;
  requiresAttunement: boolean;
  rarity?: string;
  weapon?: { damageDice: string; damageType: string; ranged: boolean; finesse: boolean; category: 'simple' | 'martial'; properties: string[]; mastery?: string; range?: string };
  armor?: { category: 'light' | 'medium' | 'heavy' | 'shield'; base: number; addDex: boolean; dexCap: number | null; stealthDisadvantage: boolean; strengthRequired: number | null };
  acBonus: number;
  weaponBonus: number;
  custom: boolean;
}

export interface Computed {
  level: number;
  classes: ClassSummary[];
  speciesName: string | null;
  backgroundName: string | null;
  profBonus: Stat;
  abilities: Record<Ability, { score: Stat; mod: number }>;
  saves: Record<Ability, { stat: Stat; proficient: boolean }>;
  skills: Record<string, { stat: Stat; prof: ProfLevel; ability: Ability; name: string; notes: string[] }>;
  passivePerception: Stat;
  ac: Stat;
  acNotes: string[];
  initiative: Stat;
  speed: Stat;
  hpMax: Stat;
  hp: { current: number; max: number; temp: number };
  hitDice: { die: number; total: number; used: number }[];
  spellcasting: SpellcastingSource[];
  slots: { level: number; max: number; used: number }[];
  pact?: { count: number; slotLevel: number; used: number };
  resources: (ResourceInfo & { used: number })[];
  attacks: AttackRow[];
  features: FeatureEntry[];
  proficiencies: { armor: string[]; weapons: string[]; tools: string[]; languages: string[] };
  carried: { weight: number; capacity: Stat | null };
  exhaustion: { level: number; d20Penalty: number; speedPenalty: number };
  warnings: string[];
}

// ---------------------------------------------------------------------------------------------

/** SRD › The Six Abilities › Ability Modifiers table. */
export function abilityModifier(score: number, rules: RulesTables): number {
  const row = rules.abilityModifiers.find((r) => score >= r.min && score <= r.max);
  if (row) return row.value;
  const lo = rules.abilityModifiers[0]!;
  const hi = rules.abilityModifiers[rules.abilityModifiers.length - 1]!;
  return score < lo.min ? lo.value : hi.value;
}

/** SRD › Proficiency › Proficiency Bonus table ("Level or CR"). */
export function proficiencyBonusFor(level: number, rules: RulesTables): number {
  const row = rules.proficiencyBonus.find((r) => level >= r.min && level <= r.max);
  return row?.value ?? rules.proficiencyBonus[0]!.value;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function mapRawWeapon(w: NonNullable<SrdMagicItem['weapon']>): ResolvedItem['weapon'] {
  const props = w.properties.map((p) => ({ name: p.property.name, mastery: p.property.type === 'Mastery', detail: p.detail }));
  return {
    damageDice: w.damage_dice,
    damageType: w.damage_type.name,
    ranged: props.some((p) => !p.mastery && p.name === 'Ammunition'),
    finesse: props.some((p) => !p.mastery && p.name === 'Finesse'),
    category: w.is_simple ? 'simple' : 'martial',
    properties: props.filter((p) => !p.mastery).map((p) => (p.detail ? `${p.name} (${p.detail})` : p.name)),
    mastery: props.find((p) => p.mastery)?.name,
    range: w.range ? `${w.range}/${w.long_range ?? w.range}` : undefined,
  };
}

export function resolveItem(entry: Pick<InventoryEntry, 'ref' | 'name'>, sheet: Pick<Sheet, 'custom'>, data: RulesData): ResolvedItem {
  const base: ResolvedItem = { name: entry.name, desc: '', weight: 0, category: 'Other', requiresAttunement: false, acBonus: 0, weaponBonus: 0, custom: false };
  if (entry.ref.startsWith('srd:')) {
    const key = entry.ref.slice(4);
    const item = data.items.find((i) => i.key === key);
    const weapon = data.weapons.find((w) => w.key === key);
    const armor = data.armor.find((a) => a.key === key);
    return {
      ...base,
      name: item?.name ?? weapon?.name ?? armor?.name ?? entry.name,
      desc: item?.desc ?? '',
      weight: item?.weight ?? weapon?.weight ?? armor?.weight ?? 0,
      category: item?.category ?? (weapon ? 'Weapon' : armor ? 'Armor' : 'Other'),
      weapon: weapon && {
        damageDice: weapon.damageDice, damageType: weapon.damageType, ranged: weapon.ranged, finesse: weapon.finesse, category: weapon.category,
        properties: weapon.properties.filter((p) => !p.mastery).map((p) => (p.detail ? `${p.name} (${p.detail})` : p.name)),
        mastery: weapon.mastery,
        range: weapon.range ? `${weapon.range.normal}/${weapon.range.long ?? weapon.range.normal}` : undefined,
      },
      armor: armor && { category: armor.category, base: armor.base, addDex: armor.addDex, dexCap: armor.dexCap, stealthDisadvantage: armor.stealthDisadvantage, strengthRequired: armor.strengthRequired },
    };
  }
  if (entry.ref.startsWith('magic:')) {
    const m = data.magicItems?.get(entry.ref.slice(6));
    if (!m) return base;
    const a = m.armor;
    return {
      ...base,
      name: m.name,
      desc: m.desc,
      weight: Number.parseFloat(m.weight) || 0,
      category: m.category?.name ?? 'Magic item',
      requiresAttunement: m.requires_attunement,
      rarity: m.rarity?.name,
      weapon: m.weapon ? mapRawWeapon(m.weapon) : undefined,
      armor: a ? {
        // Shield fix as in src/data/srd/derive.ts (Open5e lists it as "heavy").
        category: a.key === 'srd-2024_shield' ? 'shield' : (a.category as 'light' | 'medium' | 'heavy'),
        base: a.ac_base, addDex: a.ac_add_dexmod, dexCap: a.ac_cap_dexmod, stealthDisadvantage: a.grants_stealth_disadvantage, strengthRequired: a.strength_score_required,
      } : undefined,
      acBonus: magicAcBonus(m.desc),
      weaponBonus: magicWeaponBonus(m.desc),
    };
  }
  if (isCustomRef(entry.ref)) {
    const c = sheet.custom[customIdFromRef(entry.ref)];
    if (!c) return { ...base, custom: true };
    const it = c.item ?? {};
    return {
      ...base,
      name: c.name,
      desc: c.description,
      weight: it.weight ?? 0,
      category: it.category ?? 'Item',
      requiresAttunement: !!it.requiresAttunement,
      weapon: it.weapon && { damageDice: it.weapon.damageDice, damageType: it.weapon.damageType, ranged: it.weapon.ranged, finesse: it.weapon.finesse, category: it.weapon.martial ? 'martial' : 'simple', properties: [] },
      armor: it.armor && { ...it.armor, stealthDisadvantage: false, strengthRequired: null },
      custom: true,
    };
  }
  return base;
}

// ---------------------------------------------------------------------------------------------

interface ActiveEffect { effect: Effect; source: string }

export function compute(sheet: Sheet, vitals: VitalsState, data: RulesData): Computed {
  const { rules } = data;
  const ov = sheet.overrides;
  const warnings: string[] = [];
  const features: FeatureEntry[] = [];
  const effects: ActiveEffect[] = [];
  const resources: ResourceInfo[] = [];
  const customOf = (ref: string | null | undefined): CustomDef | undefined => (ref && isCustomRef(ref) ? sheet.custom[customIdFromRef(ref)] : undefined);

  // ---- Level and classes (SRD › Character Creation › Gaining a Level) ----
  const level = sheet.classes.reduce((n, c) => n + c.level, 0);
  const pbStat = makeStat('profBonus', [{ label: `Level ${Math.max(1, level)}`, value: proficiencyBonusFor(Math.max(1, level), rules) }], ov);
  const pb = pbStat.value;

  const classes: ClassSummary[] = sheet.classes.map((c) => {
    const info = data.classes.find((x) => x.key === c.classRef);
    const custom = customOf(c.classRef);
    const sub = c.subclassRef ? info?.subclasses.find((s) => s.key === c.subclassRef) ?? customOf(c.subclassRef) : undefined;
    return {
      ref: c.classRef,
      name: info?.name ?? custom?.name ?? 'Unknown class',
      level: c.level,
      hitDie: info?.hitDie ?? custom?.hitDie ?? 0,
      subclassName: sub?.name,
      custom: !info,
      info,
    };
  });

  // ---- Collect effects from every active source ----
  for (const def of Object.values(sheet.custom)) {
    const active =
      (def.kind === 'feature' && (def.level === undefined || def.level <= level)) ||
      (def.kind === 'species' && sheet.speciesRef === `custom:${def.id}`) ||
      (def.kind === 'background' && sheet.backgroundRef === `custom:${def.id}`) ||
      (def.kind === 'class' && sheet.classes.some((c) => c.classRef === `custom:${def.id}`)) ||
      (def.kind === 'subclass' && sheet.classes.some((c) => c.subclassRef === `custom:${def.id}` && (def.level === undefined || def.level <= c.level))) ||
      (def.kind === 'feat' && Object.values(sheet.feats).some((f) => f.ref === `custom:${def.id}`)) ||
      (def.kind === 'item' && Object.values(sheet.inventory).some((i) => i.ref === `custom:${def.id}` && i.equipped && (!def.item?.requiresAttunement || i.attuned)));
    if (!active) continue;
    for (const e of def.effects) effects.push({ effect: e, source: def.name });
    if (def.kind === 'feature' || def.kind === 'subclass') {
      const res = def.effects.find((e) => e.type === 'resource');
      features.push({ key: `custom:${def.id}`, name: def.name, desc: def.description, source: 'User-created', level: def.level, custom: true, resourceId: res?.type === 'resource' ? res.id : undefined });
    }
  }
  for (const { effect, source } of effects) {
    if (effect.type === 'resource') resources.push({ id: effect.id, label: effect.label, max: effect.max, recharge: effect.recharge, source });
  }
  const bonusesFor = (target: string): StatPart[] =>
    effects.flatMap(({ effect, source }) => (effect.type === 'bonus' && effect.target === target ? [{ label: source, value: effect.value }] : []));

  // ---- Ability scores (SRD › Step 3 › Adjust Ability Scores; feats) ----
  const abilities = {} as Computed['abilities'];
  for (const a of ABILITY_KEYS) {
    const parts: StatPart[] = [{ label: 'Base', value: sheet.abilityBase[a] ?? 10 }];
    const bg = sheet.backgroundAsi[a];
    if (bg) parts.push({ label: 'Background', value: bg });
    for (const f of Object.values(sheet.feats)) {
      const v = f.asi?.[a];
      if (v) parts.push({ label: featName(f.ref, sheet, data), value: v });
    }
    parts.push(...bonusesFor(`ability.${a}`));
    const score = makeStat(`ability.${a}`, parts, ov);
    abilities[a] = { score, mod: abilityModifier(score.value, rules) };
  }
  const mod = (a: Ability) => abilities[a].mod;

  // ---- Species ----
  const species = data.species.find((s) => s.key === sheet.speciesRef);
  const customSpecies = customOf(sheet.speciesRef);
  if (species) {
    for (const t of species.traits) {
      const f: FeatureEntry = { key: `${species.key}:${t.name}`, name: t.name, desc: t.desc, source: species.name };
      const hpBonus = hpBonusFrom({ key: f.key, name: t.name, desc: t.desc }, { character: Math.max(1, level) });
      if (hpBonus) effects.push({ effect: { type: 'bonus', target: 'hpMax', value: hpBonus }, source: t.name });
      const uses = usesFrom(t.desc);
      if (uses) {
        const id = `species:${slug(t.name)}`;
        resources.push({ id, label: t.name, max: usesMax(uses, pb, mod), recharge: uses.recharge, source: species.name });
        f.resourceId = id;
      }
      features.push(f);
    }
  } else if (customSpecies) {
    features.push({ key: `custom:${customSpecies.id}`, name: customSpecies.name, desc: customSpecies.description, source: 'User-created species', custom: true });
  }

  // ---- Background ----
  const background = data.backgrounds.find((b) => b.key === sheet.backgroundRef);
  const customBackground = customOf(sheet.backgroundRef);

  // ---- Class features (SRD › Classes › <Class> Features table) ----
  let jackOfAllTrades = false;
  const speedFeatures: { value: number; unlessHeavy: boolean; unlessArmor: boolean; source: string }[] = [];
  for (const c of classes) {
    if (!c.info) {
      const def = customOf(c.ref);
      if (def) features.push({ key: c.ref, name: def.name, desc: def.description, source: 'User-created class', custom: true });
      continue;
    }
    const subInfo = c.info.subclasses.find((s) => sheet.classes.some((x) => x.classRef === c.ref && x.subclassRef === s.key));
    const all = [
      ...c.info.features.map((f) => ({ f, source: c.name })),
      ...(subInfo?.features ?? []).map((f) => ({ f, source: subInfo!.name })),
    ];
    for (const { f, source } of all) {
      const gained = f.levels[0]?.level ?? 1;
      if (gained > c.level) continue;
      const entry: FeatureEntry = { key: f.key, name: f.name, desc: f.desc, source, level: gained };
      const ac = acFormulaFrom(f);
      if (ac) effects.push({ effect: ac, source: f.name });
      const hp = hpBonusFrom(f, { character: level, cls: c.level, gainedAt: gained });
      if (hp) effects.push({ effect: { type: 'bonus', target: 'hpMax', value: hp }, source: f.name });
      const sp = speedBonusFrom(f);
      const columnFeature = c.info.columns.find((col) => col.key === f.key);
      if (sp && !columnFeature) speedFeatures.push({ ...sp, source: f.name });
      if (sp && columnFeature) {
        // e.g. Monk Unarmored Movement: the class table column ("+15 ft.") gives the current value;
        // the feature sentence gives the condition ("while you aren't wearing armor or wielding a Shield").
        const n = Number(/(\d+)/.exec(columnFeature.values[c.level] ?? '')?.[1] ?? 0);
        if (n) speedFeatures.push({ ...sp, value: n, source: f.name });
      }
      if (isJackOfAllTrades(f)) jackOfAllTrades = true;
      const uses = usesFrom(f.desc);
      const column = c.info.resources.find((r) => r.featureKey === f.key);
      if (uses && !column) {
        const id = `feature:${f.key}`;
        resources.push({ id, label: f.name, max: usesMax(uses, pb, mod), recharge: uses.recharge, source });
        entry.resourceId = id;
      }
      if (column) entry.resourceId = column.key;
      features.push(entry);
    }
    // Class table resource columns (e.g. Rages, Channel Divinity, Focus Points).
    for (const r of c.info.resources) {
      const v = Number(r.values[c.level] ?? 0);
      if (v > 0) resources.push({ id: r.key, label: r.label, max: v, recharge: r.recharge, source: c.name });
    }
  }

  // ---- Feats ----
  let initiativeFromFeats = 0;
  let armoredAc = 0;
  const featSpellcasting: { id: string; label: string; options: Ability[] }[] = [];
  for (const fe of Object.values(sheet.feats)) {
    const srd = data.feats.find((f) => f.key === fe.ref);
    if (srd) {
      const text = srd.benefits.join('\n');
      if (addsPbToInitiative(text)) initiativeFromFeats += pb;
      armoredAc += armoredAcBonus(text);
      const opts = featSpellAbilities(text);
      if (opts.length) featSpellcasting.push({ id: fe.id, label: srd.name, options: opts });
      features.push({ key: `feat:${fe.id}`, name: srd.name, desc: srd.benefits.map((b) => `- ${b}`).join('\n'), source: `Feat (${srd.type})` });
    } else {
      const def = customOf(fe.ref);
      if (def) features.push({ key: `feat:${fe.id}`, name: def.name, desc: def.description, source: 'User-created feat', custom: true });
    }
  }

  // ---- Proficiencies ----
  // SRD › Multiclassing › Proficiencies: later classes give "only some" proficiencies (not in the
  // snapshot), so automatic training comes from the first class; the rest is entered manually.
  const first = classes[0];
  const firstInfo = first?.info;
  const firstCustom = first ? customOf(first.ref) : undefined;
  const weaponTraining = parseWeaponTraining(firstInfo?.weaponProficiencies ?? '');
  const armorTraining = firstInfo?.armor ?? { light: false, medium: false, heavy: false, shields: false };
  const profEffects = (kind: string) => effects.flatMap(({ effect }) => (effect.type === 'proficiency' && effect.kind === kind ? [effect] : []));
  const armorProfs = new Set<string>(profEffects('armor').map((e) => e.key.toLowerCase()));
  const hasArmorTraining = (cat: string) => (armorTraining as Record<string, boolean>)[cat === 'shield' ? 'shields' : cat] || armorProfs.has(cat) || armorProfs.has(`${cat}s`);
  const weaponProfKeys = new Set(profEffects('weapon').map((e) => e.key.toLowerCase()));

  // ---- Saving throws (SRD › Step 5 › Saving Throws) ----
  const saveProfs = new Set<Ability>([
    ...(firstInfo?.savingThrows ?? firstCustom?.savingThrows ?? []),
    ...ABILITY_KEYS.filter((a) => sheet.saves[a]),
    ...profEffects('save').map((e) => e.key as Ability),
  ]);
  const saves = {} as Computed['saves'];
  for (const a of ABILITY_KEYS) {
    const proficient = saveProfs.has(a);
    const parts: StatPart[] = [{ label: `${cap(a)} modifier`, value: mod(a) }];
    if (proficient) parts.push({ label: 'Proficiency', value: pb });
    parts.push(...bonusesFor(`save.${a}`), ...bonusesFor('saves'));
    saves[a] = { stat: makeStat(`save.${a}`, parts, ov), proficient };
  }

  // ---- Skills (SRD › Step 5 › Skills; Expertise "doubles the Proficiency Bonus") ----
  const skillProf = (key: string): ProfLevel => {
    let level: ProfLevel = 'none';
    const raise = (l: ProfLevel) => { if (l === 'expertise' || (l === 'proficient' && level === 'none')) level = l; };
    if (background?.skillProficiencies.includes(key)) raise('proficient');
    raise(sheet.skills[key] ?? 'none');
    for (const e of profEffects('skill')) if (e.key === key) raise(e.level ?? 'proficient');
    return level;
  };
  const wearing = equippedArmor(sheet, data);
  const skills: Computed['skills'] = {};
  for (const s of rules.skills) {
    const prof = skillProf(s.key);
    const parts: StatPart[] = [{ label: `${cap(s.ability)} modifier`, value: mod(s.ability) }];
    if (prof === 'proficient') parts.push({ label: 'Proficiency', value: pb });
    if (prof === 'expertise') parts.push({ label: 'Expertise', value: pb * rules.expertiseMultiplier });
    if (prof === 'none' && jackOfAllTrades) parts.push({ label: 'Jack of All Trades', value: Math.floor(pb / 2) });
    parts.push(...bonusesFor(`skill.${s.key}`), ...bonusesFor('checks'));
    const notes: string[] = [];
    if (s.name === 'Stealth' && wearing.armor?.resolved.armor?.stealthDisadvantage) notes.push(`Disadvantage (${wearing.armor.resolved.name})`);
    skills[s.key] = { stat: makeStat(`skill.${s.key}`, parts, ov), prof, ability: s.ability, name: s.name, notes };
  }

  // ---- Passive Perception (SRD › Step 5: "10 + Wisdom (Perception) check modifier") ----
  const perception = skills.perception?.stat.value ?? mod('wis');
  const passivePerception = makeStat('passive.perception', [{ label: 'Base', value: rules.passiveBase }, { label: 'Perception', value: perception }, ...bonusesFor('passive.perception')], ov);

  // ---- Armor Class (SRD › Step 5 › Armor Class; Equipment armor table; class AC features) ----
  const acNotes: string[] = [];
  const dex = mod('dex');
  type AcOption = { label: string; parts: StatPart[]; shieldOk: boolean };
  const options: AcOption[] = [];
  const armorR = wearing.armor?.resolved;
  if (armorR?.armor) {
    const a = armorR.armor;
    const dexPart = a.addDex ? (a.dexCap === null ? dex : Math.min(dex, a.dexCap)) : 0;
    const parts: StatPart[] = [{ label: armorR.name, value: a.base }];
    if (a.addDex) parts.push({ label: a.dexCap === null ? 'Dex modifier' : `Dex modifier (max ${a.dexCap})`, value: dexPart });
    if (armorR.acBonus) parts.push({ label: `${armorR.name} (magic)`, value: armorR.acBonus });
    if (armoredAc) parts.push({ label: 'Defense', value: armoredAc });
    options.push({ label: armorR.name, parts, shieldOk: true });
    if (!hasArmorTraining(a.category)) warnings.push(`Not trained with ${a.category} armor (${armorR.name}).`);
    if (a.strengthRequired && abilities.str.score.value < a.strengthRequired) acNotes.push(`${armorR.name} needs Strength ${a.strengthRequired}.`);
  } else {
    options.push({ label: 'Unarmored', parts: [{ label: 'Base', value: rules.unarmoredBase }, { label: 'Dex modifier', value: dex }], shieldOk: true });
    for (const { effect } of effects) {
      if (effect.type !== 'acFormula') continue;
      options.push({
        label: effect.label,
        parts: [{ label: effect.label, value: effect.base }, ...effect.abilities.map((ab) => ({ label: `${cap(ab)} modifier`, value: mod(ab) }))],
        shieldOk: effect.allowShield,
      });
    }
  }
  const shieldR = wearing.shield?.resolved;
  const total = (o: AcOption) => o.parts.reduce((n, p) => n + p.value, 0) + (shieldR && o.shieldOk ? (shieldR.armor?.base ?? 0) + shieldR.acBonus : 0);
  const best = options.reduce((b, o) => (total(o) > total(b) ? o : b));
  const acParts = [...best.parts];
  if (shieldR) {
    if (best.shieldOk) {
      acParts.push({ label: shieldR.name, value: shieldR.armor?.base ?? 0 });
      if (shieldR.acBonus) acParts.push({ label: `${shieldR.name} (magic)`, value: shieldR.acBonus });
      if (!hasArmorTraining('shield')) warnings.push(`Not trained with Shields.`);
    } else acNotes.push(`${best.label} doesn't work with a Shield.`);
  }
  for (const r of wearing.others) if (r.resolved.acBonus) acParts.push({ label: r.resolved.name, value: r.resolved.acBonus });
  acParts.push(...bonusesFor('ac'));
  if (options.length > 1 && !armorR) acNotes.push(`Using ${best.label}.`);
  if (wearing.extraArmor) warnings.push('More than one suit of armor is equipped; only the best counts.');
  const ac = makeStat('ac', acParts, ov);

  // ---- Initiative (SRD › Step 5: "Write your Dexterity modifier") ----
  const initParts: StatPart[] = [{ label: 'Dex modifier', value: dex }];
  if (initiativeFromFeats) initParts.push({ label: 'Alert', value: initiativeFromFeats });
  initParts.push(...bonusesFor('initiative'));
  const initiative = makeStat('initiative', initParts, ov);

  // ---- Speed (species; class features; Exhaustion "Speed Reduced") ----
  const exhaustionLevel = vitals.exhaustion;
  const speedPenalty = exhaustionLevel * rules.exhaustion.speedPenaltyPerLevel;
  const speedParts: StatPart[] = [{ label: species?.name ?? customSpecies?.name ?? 'Base', value: species?.speed ?? customSpecies?.speed ?? 0 }];
  for (const s of speedFeatures) {
    const blocked = (s.unlessHeavy && armorR?.armor?.category === 'heavy') || (s.unlessArmor && (!!armorR || !!shieldR));
    if (!blocked) speedParts.push({ label: s.source, value: s.value });
  }
  speedParts.push(...bonusesFor('speed'));
  if (speedPenalty) speedParts.push({ label: 'Exhaustion', value: -speedPenalty });
  const speedStat = makeStat('speed', speedParts, ov);
  const speed = { ...speedStat, value: Math.max(0, speedStat.value) };

  // ---- Hit Points (SRD › Step 5 Level 1 HP table; Gaining a Level Fixed HP table, "minimum of 1") ----
  const con = mod('con');
  const hpParts: StatPart[] = [];
  sheet.classes.forEach((c, idx) => {
    const info = classes[idx]?.info;
    const def = customOf(c.classRef);
    const name = classes[idx]?.name ?? '';
    const l1 = info ? rules.level1HitPoints[info.name] : def?.hpLevel1;
    const fixed = info ? rules.fixedHitPointsPerLevel[info.name] : def?.hpPerLevel;
    if (l1 === undefined || fixed === undefined) {
      if (c.level > 0) warnings.push(`Set HP values for ${name} (user-created class).`);
      return;
    }
    let sum = 0;
    for (let l = 1; l <= c.level; l++) {
      // "You gain the level 1 Hit Points for a class only when your total character level is 1." (Multiclassing)
      if (idx === 0 && l === 1) sum += l1 + con;
      else {
        const rolled = sheet.hpMode === 'rolled' ? c.hpRolls?.[idx === 0 ? l - 2 : l - 1] : null;
        sum += Math.max(1, (rolled ?? fixed) + con);
      }
    }
    hpParts.push({ label: `${name} ${c.level}`, value: sum });
  });
  if (hpParts.length === 0) hpParts.push({ label: 'Base', value: 0 });
  hpParts.push(...bonusesFor('hpMax'));
  const hpMax = makeStat('hpMax', hpParts, ov);
  const max = Math.max(0, hpMax.value);
  const hp = { current: currentHp(vitals, max), max, temp: vitals.temp };

  // ---- Hit Point Dice ----
  const diceMap = new Map<number, number>();
  for (const c of classes) if (c.hitDie) diceMap.set(c.hitDie, (diceMap.get(c.hitDie) ?? 0) + c.level);
  const hitDice = [...diceMap.entries()].sort((a, b) => b[0] - a[0]).map(([die, totalDice]) => ({ die, total: totalDice, used: Math.min(totalDice, vitals.hitDiceUsed[die] ?? 0) }));

  // ---- Spellcasting (SRD › Step 5 › Spellcasting formulas; Multiclassing › Spellcasting) ----
  const spellcasting: SpellcastingSource[] = [];
  const addSource = (id: string, label: string, ability: Ability, extra?: Partial<SpellcastingSource>) => {
    const dc = makeStat(`spellDc.${id}`, [{ label: 'Base', value: rules.spellSaveDcBase }, { label: `${cap(ability)} modifier`, value: mod(ability) }, { label: 'Proficiency', value: pb }, ...bonusesFor('spellDc')], ov);
    const attack = makeStat(`spellAttack.${id}`, [{ label: `${cap(ability)} modifier`, value: mod(ability) }, { label: 'Proficiency', value: pb }, ...bonusesFor('spellAttack')], ov);
    spellcasting.push({ id, label, ability, dc, attack, ...extra });
  };
  for (const c of classes) {
    const ability = c.info?.spellcastingAbility ?? customOf(c.ref)?.spellcastingAbility;
    if (!ability) continue;
    addSource(c.ref, c.name, ability, { cantrips: c.info?.cantrips?.[c.level], prepared: c.info?.preparedSpells?.[c.level] });
  }
  for (const fs of featSpellcasting) {
    const chosen = sheet.feats[fs.id]?.ability;
    const label = sheet.feats[fs.id]?.note ? `${fs.label} (${sheet.feats[fs.id]!.note})` : fs.label;
    addSource(`feat:${fs.id}`, label, chosen && fs.options.includes(chosen) ? chosen : fs.options[0]!);
  }
  for (const { effect, source } of effects) if (effect.type === 'spellcasting') addSource(`custom:${slug(source)}`, effect.label || source, effect.ability);

  // Slots: one Spellcasting class → its own table; several → Multiclass Spellcaster table.
  const casterClasses = classes.filter((c) => {
    const t = c.info?.casterType ?? customOf(c.ref)?.casterType;
    return t === 'FULL' || t === 'HALF';
  });
  let slotMax: number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  if (casterClasses.length === 1 && casterClasses[0]!.info) {
    const c = casterClasses[0]!;
    slotMax = c.info!.spellSlots[c.level] ?? slotMax;
  } else if (casterClasses.length >= 1) {
    let eff = 0;
    for (const c of casterClasses) {
      const t = c.info?.casterType ?? customOf(c.ref)?.casterType;
      if (rules.multiclassCasterClasses.full.includes(c.name) || (c.custom && t === 'FULL')) eff += c.level;
      else if (rules.multiclassCasterClasses.half.includes(c.name) || (c.custom && t === 'HALF')) eff += Math.ceil(c.level / 2);
    }
    slotMax = rules.multiclassSlots[Math.min(20, eff)] ?? slotMax;
  }
  const slots = slotMax.map((m, i) => ({ level: i + 1, max: m, used: Math.min(m, vitals.slotsUsed[i + 1] ?? 0) })).filter((s) => s.max > 0);
  const pactClass = classes.find((c) => c.info?.pactSlots);
  const pactRow = pactClass?.info?.pactSlots?.[pactClass.level];
  const pact = pactRow ? { ...pactRow, used: Math.min(pactRow.count, vitals.pactSlotsUsed) } : undefined;

  // ---- Weapon attacks (SRD › Step 5 › Attacks: melee = Str + PB, ranged = Dex + PB; Finesse property) ----
  const attacks: AttackRow[] = [];
  const entries = Object.values(sheet.inventory).sort((a, b) => Number(b.equipped) - Number(a.equipped) || a.order - b.order);
  for (const inv of entries) {
    const r = resolveItem(inv, sheet, data);
    const w = r.weapon;
    if (!w) continue;
    const ability: Ability = w.ranged ? 'dex' : w.finesse ? (mod('dex') > mod('str') ? 'dex' : 'str') : 'str';
    const key = inv.ref.startsWith('srd:') ? inv.ref.slice(4) : '';
    const propNames = w.properties.map((p) => p.replace(/\s*\(.*$/, ''));
    const proficient =
      (w.category === 'simple' && (weaponTraining.simple || weaponProfKeys.has('simple'))) ||
      (w.category === 'martial' && (weaponTraining.martial || weaponProfKeys.has('martial') || weaponTraining.martialWith.some((p) => propNames.includes(p)))) ||
      (!!key && weaponProfKeys.has(key.toLowerCase())) || weaponProfKeys.has(r.name.toLowerCase());
    const magic = r.requiresAttunement && !inv.attuned ? 0 : r.weaponBonus;
    const hitParts: StatPart[] = [{ label: `${cap(ability)} modifier`, value: mod(ability) }];
    if (proficient) hitParts.push({ label: 'Proficiency', value: pb });
    if (magic) hitParts.push({ label: 'Magic', value: magic });
    hitParts.push(...bonusesFor('attack'));
    const dmgParts: StatPart[] = [{ label: `${cap(ability)} modifier`, value: mod(ability) }];
    if (magic) dmgParts.push({ label: 'Magic', value: magic });
    dmgParts.push(...bonusesFor('damage'));
    attacks.push({
      id: inv.id,
      name: inv.name || r.name,
      hit: makeStat(`attack.${inv.id}`, hitParts, ov),
      damage: makeStat(`damage.${inv.id}`, dmgParts, ov),
      damageDice: w.damageDice,
      damageType: w.damageType,
      proficient,
      ranged: w.ranged,
      equipped: inv.equipped,
      properties: w.properties,
      mastery: w.mastery,
      range: w.range,
    });
  }

  // ---- Carrying (capacity is manual: the Rules Glossary formula is not in the snapshot) ----
  const weight = Object.values(sheet.inventory).reduce((n, i) => n + (i.weight ?? resolveItem(i, sheet, data).weight) * i.qty, 0);
  const capacity = sheet.carryingCapacity !== null || ov.carry ? makeStat('carry', [{ label: 'Entered', value: sheet.carryingCapacity ?? 0 }, ...bonusesFor('carry')], ov) : null;

  // ---- Background feature summary ----
  if (background) {
    features.push({
      key: background.key,
      name: background.name,
      desc: [`**Ability Scores:** ${background.abilityOptions.map(cap).join(', ')}`, `**Feat:** ${background.featName}`, `**Tool Proficiency:** ${background.toolProficiency}`, `**Equipment:** ${background.equipment}`].join('\n\n'),
      source: 'Background',
    });
  } else if (customBackground) {
    features.push({ key: `custom:${customBackground.id}`, name: customBackground.name, desc: customBackground.description, source: 'User-created background', custom: true });
  }

  const languages = [...new Set([...sheet.languages, ...profEffects('language').map((e) => e.key)])];
  const tools = [...new Set([...sheet.tools, ...profEffects('tool').map((e) => e.key)])];
  const armorList = firstInfo ? [firstInfo.armorTraining] : [];
  const weaponList = firstInfo ? [firstInfo.weaponProficiencies] : [];
  for (const e of profEffects('armor')) armorList.push(e.key);
  for (const e of profEffects('weapon')) weaponList.push(e.key);
  if (sheet.otherProficiencies.trim()) armorList.push(sheet.otherProficiencies.trim());

  return {
    level,
    classes,
    speciesName: species?.name ?? customSpecies?.name ?? null,
    backgroundName: background?.name ?? customBackground?.name ?? null,
    profBonus: pbStat,
    abilities,
    saves,
    skills,
    passivePerception,
    ac,
    acNotes,
    initiative,
    speed,
    hpMax,
    hp,
    hitDice,
    spellcasting,
    slots,
    pact,
    resources: dedupeResources(resources).map((r) => ({ ...r, used: Math.min(r.max, vitals.resourcesUsed[r.id] ?? 0) })),
    attacks,
    features,
    proficiencies: { armor: armorList.filter(Boolean), weapons: weaponList.filter(Boolean), tools, languages },
    carried: { weight: Math.round(weight * 100) / 100, capacity },
    exhaustion: { level: exhaustionLevel, d20Penalty: exhaustionLevel * rules.exhaustion.d20PenaltyPerLevel, speedPenalty },
    warnings,
  };
}

function usesMax(u: NonNullable<ReturnType<typeof usesFrom>>, pb: number, mod: (a: Ability) => number): number {
  const n = u.basis === 'pb' ? pb : mod(u.basis);
  return u.minimumOne ? Math.max(1, n) : Math.max(0, n);
}

function dedupeResources(rs: ResourceInfo[]): ResourceInfo[] {
  const seen = new Map<string, ResourceInfo>();
  for (const r of rs) if (!seen.has(r.id) || r.max > seen.get(r.id)!.max) seen.set(r.id, r);
  return [...seen.values()];
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function featName(ref: string, sheet: Sheet, data: RulesData): string {
  return data.feats.find((f) => f.key === ref)?.name ?? (isCustomRef(ref) ? sheet.custom[customIdFromRef(ref)]?.name : undefined) ?? 'Feat';
}

interface Worn { entry: InventoryEntry; resolved: ResolvedItem }
function equippedArmor(sheet: Sheet, data: RulesData): { armor?: Worn; shield?: Worn; others: Worn[]; extraArmor: boolean } {
  const worn = Object.values(sheet.inventory).filter((i) => i.equipped).map((entry) => ({ entry, resolved: resolveItem(entry, sheet, data) }));
  const armors = worn.filter((w) => w.resolved.armor && w.resolved.armor.category !== 'shield');
  const shields = worn.filter((w) => w.resolved.armor?.category === 'shield');
  const armorBase = (w: Worn) => (w.resolved.armor?.base ?? 0) + w.resolved.acBonus;
  const armor = armors.sort((a, b) => armorBase(b) - armorBase(a))[0];
  const shield = shields.sort((a, b) => armorBase(b) - armorBase(a))[0];
  // Non-armor magic items that grant AC (e.g. a Ring of Protection) apply when worn and attuned if required.
  const others = worn.filter((w) => !w.resolved.armor && w.resolved.acBonus && (!w.resolved.requiresAttunement || w.entry.attuned));
  return { armor, shield, others, extraArmor: armors.length > 1 };
}
