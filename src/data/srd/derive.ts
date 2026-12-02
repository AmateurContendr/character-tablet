/**
 * Derives typed, app-friendly structures from the raw SRD 5.2.1 snapshot.
 *
 * Every number here is parsed out of SRD text/tables in the snapshot; none is typed in by hand.
 * Each derivation names the SRD section it reads. Where Open5e's structured fields disagree with
 * the SRD text they were generated from, the SRD text wins (see DECISIONS.md, "Open5e data quirks").
 */
import { parseMarkdownTables, parseRange, parseSigned, type MdTable } from './markdown';
import type {
  RawBackground, RawClass, RawClassFeature, RawFeat, RawRuleset, RawSpecies, SrdArmor, SrdCondition,
  SrdItem, SrdWeapon,
} from './types';

export type Ability = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
export const ABILITY_KEYS: readonly Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

export interface AbilityInfo { key: Ability; name: string; measures: string }
export interface SkillInfo { key: string; name: string; ability: Ability; examples: string }
export interface RangeRow<T> { min: number; max: number; value: T }

export interface RulesTables {
  abilities: AbilityInfo[];
  /** SRD › Playing the Game › The Six Abilities › Ability Modifiers table. */
  abilityModifiers: RangeRow<number>[];
  /** SRD › Playing the Game › Proficiency › Proficiency Bonus table (level or CR). */
  proficiencyBonus: RangeRow<number>[];
  skills: SkillInfo[];
  /** SRD › Character Creation › Step 3: Ability Scores › Standard Array. */
  standardArray: number[];
  /** SRD › Character Creation › Step 3 › Point Cost (budget + cost table). */
  pointBuy: { budget: number; costs: Record<number, number> };
  /** SRD › Character Creation › Step 3 › Ability Scores › "can raise a score above N". */
  backgroundAsiMax: number;
  /** SRD › Character Creation › Step 5 › Level 1 Hit Points by Class table: class name → base. */
  level1HitPoints: Record<string, number>;
  /** SRD › Character Creation › Gaining a Level › Fixed Hit Points by Class table: class name → fixed. */
  fixedHitPointsPerLevel: Record<string, number>;
  /** SRD › Multiclassing › Spellcasting › Multiclass Spellcaster table: level → slots[1..9]. */
  multiclassSlots: Record<number, number[]>;
  /** SRD › Multiclassing › Spellcasting › Spell Slots: which classes count fully / by half (round up). */
  multiclassCasterClasses: { full: string[]; half: string[] };
  /** SRD › Proficiency › "the Expertise feature ... doubles the Proficiency Bonus for certain ability checks". */
  expertiseMultiplier: number;
  /** SRD › Character Creation › Choose Languages. */
  languages: { standard: string[]; rare: string[] };
  /** SRD › Rules Glossary › Exhaustion (condition text). */
  exhaustion: { maxLevel: number; d20PenaltyPerLevel: number; speedPenaltyPerLevel: number; longRestRemoves: number };
  /** SRD › Damage and Healing › Death Saving Throws: "Three Successes/Failures". */
  deathSaves: { successesToStabilize: number; failuresToDie: number };
  /** SRD › Character Creation › Step 5 › Passive Perception formula base ("10 + ..."). */
  passiveBase: number;
  /** SRD › Character Creation › Step 5 › Armor Class: "base Armor Class is 10 plus your Dexterity modifier". */
  unarmoredBase: number;
  /** SRD › Character Creation › Step 5 › Spellcasting: "Spell save DC = 8 + ...". */
  spellSaveDcBase: number;
}

// ---------------------------------------------------------------------------------------------
// Helpers

function ruleset(rulesets: RawRuleset[], key: string): RawRuleset {
  const r = rulesets.find((x) => x.key === key);
  if (!r) throw new Error(`SRD ruleset missing: ${key}`);
  return r;
}
function rule(rulesets: RawRuleset[], key: string): string {
  for (const rs of rulesets) {
    const r = rs.rules.find((x) => x.key === key);
    if (r) return r.desc;
  }
  throw new Error(`SRD rule missing: ${key}`);
}
function table(text: string, pred: (t: MdTable) => boolean, what: string): MdTable {
  const t = parseMarkdownTables(text).find(pred);
  if (!t) throw new Error(`SRD table not found: ${what}`);
  return t;
}
function must<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`SRD parse failed: ${what}`);
  return v;
}
function num(re: RegExp, text: string, what: string): number {
  const m = re.exec(text);
  return Number(must(m?.[1], what));
}

export function abilityFromName(name: string): Ability {
  const k = name.trim().slice(0, 3).toLowerCase() as Ability;
  if (!ABILITY_KEYS.includes(k)) throw new Error(`Unknown ability name: ${name}`);
  return k;
}
/** "Strength and Constitution", "Strength or Dexterity", "Dexterity and Wisdom" → abilities. */
export function abilitiesIn(text: string): Ability[] {
  const out: Ability[] = [];
  for (const m of text.matchAll(/Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma/g)) {
    const a = abilityFromName(m[0]);
    if (!out.includes(a)) out.push(a);
  }
  return out;
}

export const slugify = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ---------------------------------------------------------------------------------------------
// Rules tables

export function deriveRulesTables(rulesets: RawRuleset[], conditions: SrdCondition[]): RulesTables {
  // SRD › Playing the Game › The Six Abilities (ruleset srd-2024_the-six-abilities), "Ability Descriptions" table.
  const six = table(ruleset(rulesets, 'srd-2024_the-six-abilities').desc, (t) => t.headers[0] === 'Ability', 'Ability Descriptions');
  const abilities: AbilityInfo[] = six.rows.map(([name = '', measures = '']) => ({ key: abilityFromName(name), name, measures }));

  // SRD › The Six Abilities › Ability Modifiers (rule srd-2024_the-six-abilities_ability-modifiers).
  const modT = table(rule(rulesets, 'srd-2024_the-six-abilities_ability-modifiers'), (t) => t.headers[0] === 'Score' && t.headers[1] === 'Modifier', 'Ability Modifiers');
  const abilityModifiers = modT.rows.map(([score = '', mod = '']) => {
    const [min, max] = parseRange(score);
    return { min, max, value: parseSigned(mod) };
  });

  // SRD › Playing the Game › Proficiency (ruleset srd-2024_proficiency), "Proficiency Bonus" table.
  const pbT = table(ruleset(rulesets, 'srd-2024_proficiency').desc, (t) => t.title === 'Proficiency Bonus', 'Proficiency Bonus');
  const proficiencyBonus = pbT.rows.map(([lvl = '', bonus = '']) => {
    const [min, max] = parseRange(lvl);
    return { min, max, value: parseSigned(bonus) };
  });

  // SRD › Proficiency › Skill Proficiencies (rule srd-2024_proficiency_skill-proficiencies), "Skills" table.
  const skT = table(rule(rulesets, 'srd-2024_proficiency_skill-proficiencies'), (t) => t.title === 'Skills', 'Skills');
  const skills = skT.rows.map(([name = '', ability = '', examples = '']) => ({ key: slugify(name), name, ability: abilityFromName(ability), examples }));

  // SRD › Character Creation › Step 3: Ability Scores (rule srd-2024_create-your-character_ability-scores).
  const asText = rule(rulesets, 'srd-2024_create-your-character_ability-scores');
  const saMatch = must(/Use the following six scores for your abilities:\s*([\d,\s]+)\./.exec(asText), 'Standard Array');
  const standardArray = must(saMatch[1], 'Standard Array').split(',').map((s) => Number(s.trim()));
  const budget = num(/You have (\d+) points to spend/, asText, 'Point Cost budget');
  const pcT = table(asText, (t) => t.headers[0] === 'Score' && t.headers[1] === 'Cost', 'Ability Score Point Costs');
  const costs: Record<number, number> = {};
  for (const r of pcT.rows) {
    for (let i = 0; i + 1 < r.length; i += 2) costs[Number(r[i])] = Number(r[i + 1]);
  }
  const backgroundAsiMax = num(/None of these increases can raise a score above (\d+)/, asText, 'background ASI max');

  // SRD › Character Creation › Step 5: Character Creation Details (rule ..._character-creation-details).
  const details = rule(rulesets, 'srd-2024_create-your-character_character-creation-details');
  const l1T = table(details, (t) => t.headers[0] === 'Class' && t.headers[1] === 'Hit Point Maximum', 'Level 1 Hit Points by Class');
  const level1HitPoints = classHpTable(l1T);
  const passiveBase = num(/\*Passive Perception\* = (\d+) \+/, details, 'Passive Perception base');
  const unarmoredBase = num(/base Armor Class is (\d+) plus your Dexterity modifier/, details, 'unarmored AC base');
  const spellSaveDcBase = num(/\*Spell save DC\* = (\d+) \+/, details, 'Spell save DC base');

  // SRD › Character Creation › Gaining a Level (rule ..._gaining-a-level), Fixed Hit Points by Class.
  const fxT = table(rule(rulesets, 'srd-2024_create-your-character_gaining-a-level'), (t) => t.headers[0] === 'Class' && t.headers[1] === 'Hit Points per Level', 'Fixed Hit Points by Class');
  const fixedHitPointsPerLevel = classHpTable(fxT);

  // SRD › Multiclassing › Spellcasting (rule srd-2024_multiclassing_spellcasting), Multiclass Spellcaster table.
  const mcT = table(rule(rulesets, 'srd-2024_multiclassing_spellcasting'), (t) => t.headers[0] === 'Level' && t.headers.length === 10, 'Multiclass Spellcaster');
  const multiclassSlots: Record<number, number[]> = {};
  for (const [lvl = '', ...slots] of mcT.rows) multiclassSlots[Number(lvl)] = slots.map((s) => (/^\d+$/.test(s) ? Number(s) : 0));

  const mcText = rule(rulesets, 'srd-2024_multiclassing_spellcasting');
  const names = (re: RegExp) => must(re.exec(mcText)?.[1], String(re)).replace(/\band\b/g, ',').split(',').map((x) => x.trim()).filter(Boolean);
  const multiclassCasterClasses = {
    full: names(/All your levels in the (.+?) classes/),
    half: names(/Half your levels \(round up\) in the (.+?) classes/),
  };

  // SRD › Proficiency (ruleset) mentions Expertise "doubles the Proficiency Bonus".
  const profAll = [ruleset(rulesets, 'srd-2024_proficiency').desc, ...ruleset(rulesets, 'srd-2024_proficiency').rules.map((r) => r.desc)].join('\n');
  must(/Expertise feature[^.]*doubles the Proficiency Bonus/.exec(profAll), 'Expertise doubles');
  const expertiseMultiplier = 2;

  // SRD › Character Creation › Step 2 › Choose Languages (rule ..._character-origin).
  const origin = rule(rulesets, 'srd-2024_create-your-character_character-origin');
  const langTables = parseMarkdownTables(origin);
  const stdT = must(langTables.find((t) => t.headers[1] === 'Language' && t.headers[0]?.includes('d12')), 'Standard Languages');
  const rareT = must(langTables.find((t) => t.headers[0] === 'Language' && t.headers[1] === 'Language'), 'Rare Languages');
  const standard = stdT.rows.map((r) => r[1] ?? '').filter(Boolean);
  const rare = rareT.rows.flat().map((s) => s.replace(/\*$/, '').trim()).filter(Boolean).sort();

  // SRD › Rules Glossary › Exhaustion (condition srd-2024_exhaustion).
  const ex = must(conditions.find((c) => c.key === 'srd-2024_exhaustion'), 'Exhaustion condition').desc;
  const exhaustion = {
    maxLevel: num(/You die if your Exhaustion level is (\d+)/, ex, 'exhaustion max'),
    d20PenaltyPerLevel: num(/reduced by (\d+) times your Exhaustion level/, ex, 'exhaustion d20 penalty'),
    speedPenaltyPerLevel: num(/equal to (\d+) times your Exhaustion level/, ex, 'exhaustion speed penalty'),
    longRestRemoves: wordNumber(must(/Finishing a Long Rest removes (\w+) of your Exhaustion levels/.exec(ex)?.[1], 'exhaustion long rest')),
  };

  // SRD › Damage and Healing › Dropping to 0 Hit Points › Death Saving Throws.
  const dz = rule(rulesets, 'srd-2024_damage-and-healing_dropping-to-zero-hit-points');
  const deathSaves = {
    successesToStabilize: wordNumber(must(/On your (\w+) success, you become Stable/.exec(dz)?.[1], 'death save successes')),
    failuresToDie: wordNumber(must(/On your (\w+) failure, you die/.exec(dz)?.[1], 'death save failures')),
  };

  return {
    abilities, abilityModifiers, proficiencyBonus, skills, standardArray, pointBuy: { budget, costs },
    backgroundAsiMax, level1HitPoints, fixedHitPointsPerLevel, multiclassSlots, multiclassCasterClasses, expertiseMultiplier, languages: { standard, rare },
    exhaustion, deathSaves, passiveBase, unarmoredBase, spellSaveDcBase,
  };
}

function wordNumber(w: string): number {
  const words: Record<string, number> = { one: 1, two: 2, three: 3, first: 1, second: 2, third: 3, 1: 1, 2: 2, 3: 3 };
  return must(words[w.toLowerCase()], `number word ${w}`);
}

/** "Fighter, Paladin, or Ranger | 10 + Con. modifier" → { Fighter: 10, Paladin: 10, Ranger: 10 }. */
function classHpTable(t: MdTable): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [classes = '', formula = ''] of t.rows) {
    const base = num(/^(\d+)/, formula.trim(), `HP formula ${formula}`);
    for (const c of classes.split(/,|\bor\b/).map((s) => s.trim()).filter(Boolean)) out[c] = base;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Classes

export interface ClassFeatureInfo { key: string; name: string; desc: string; levels: { level: number; detail: string | null }[] }
export interface ClassColumn { key: string; label: string; values: Record<number, string> }
/** How a rest restores uses, parsed from SRD feature sentences. */
export interface Recharge { short: 'none' | 'one' | 'all'; long: 'none' | 'all' }
export interface ResourceColumn extends ClassColumn {
  recharge: Recharge;
  featureKey?: string;
}

export interface SubclassInfo {
  key: string;
  name: string;
  classKey: string;
  features: ClassFeatureInfo[];
}

export interface ClassInfo {
  key: string;
  name: string;
  /** Hit Point Die size, from the Core Traits table "Hit Point Die" row (e.g. "D10 per Fighter level"). */
  hitDie: number;
  primaryAbilities: Ability[];
  /** From the Core Traits table (SRD text), not Open5e's `saving_throws` field (see DECISIONS.md). */
  savingThrows: Ability[];
  skillChoice: { count: number; options: string[] | 'any' };
  weaponProficiencies: string;
  armorTraining: string;
  armor: { light: boolean; medium: boolean; heavy: boolean; shields: boolean };
  weapons: { simple: boolean; martial: boolean };
  toolProficiencies: string;
  startingEquipment: string;
  casterType: 'NONE' | 'FULL' | 'HALF' | 'PACT';
  spellcastingAbility?: Ability;
  /** From the Spellcasting / Pact Magic feature text ("You regain all expended slots when you finish a Long Rest"). */
  slotRecharge?: Recharge;
  /** "X Subclass" feature level. */
  subclassLevel?: number;
  features: ClassFeatureInfo[];
  columns: ClassColumn[];
  resources: ResourceColumn[];
  /** level (1–20) → slots for spell levels 1..9 (Spellcasting feature classes). */
  spellSlots: Record<number, number[]>;
  /** Warlock Pact Magic: level → { count, slotLevel }. */
  pactSlots?: Record<number, { count: number; slotLevel: number }>;
  cantrips?: Record<number, number>;
  preparedSpells?: Record<number, number>;
  subclasses: SubclassInfo[];
}

/** Columns that count choices rather than spendable uses. Code classification, not game data. */
const NON_RESOURCE_COLUMNS = /^(Cantrips|Prepared Spells|Weapon Mastery|Eldritch Invocations|Spell Slots|Slot Level|Proficiency Bonus|Rage Damage|Martial Arts|Sneak Attack|Bardic Die|Unarmored Movement)/i;

function featureInfo(f: RawClassFeature): ClassFeatureInfo {
  const levels = [...f.gained_at].sort((a, b) => a.level - b.level).filter((g, i, arr) => i === 0 || g.level !== arr[i - 1]!.level);
  return { key: f.key, name: f.name, desc: f.desc, levels };
}

function columnValues(f: RawClassFeature): Record<number, string> {
  const values: Record<number, string> = {};
  for (const d of f.data_for_class_table) values[d.level] = d.column_value; // duplicate rows collapse
  return values;
}

function coreTraits(cls: RawClass): Record<string, string> {
  const ct = must(cls.features.find((f) => f.feature_type === 'CORE_TRAITS_TABLE'), `${cls.name} core traits`);
  const t = must(parseMarkdownTables(ct.desc)[0], `${cls.name} core traits table`);
  const out: Record<string, string> = {};
  for (const [k = '', v = ''] of t.rows) out[k] = v;
  return out;
}

function parseSkillChoice(text: string, skills: SkillInfo[]): ClassInfo['skillChoice'] {
  // e.g. "Choose 2: Acrobatics, Animal Handling, ..." or "Choose any 3 skills".
  const any = /Choose any (\d+) skills/i.exec(text);
  if (any) return { count: Number(any[1]), options: 'any' };
  const m = must(/Choose (\d+):\s*(.+)$/i.exec(text), `skill choice "${text}"`);
  const listed = (m[2] ?? '').replace(/\bor\b/g, ',').split(',').map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, '');
  const options = listed.map((n) => must(skills.find((s) => norm(s.name) === norm(n)), `skill ${n}`).key);
  return { count: Number(m[1]), options };
}

/**
 * Parses SRD recharge sentences, e.g.
 *  - "You regain one expended use when you finish a Short Rest, and you regain all expended uses when you finish a Long Rest."
 *  - "...unavailable until you finish a Short or Long Rest, at the end of which you regain all your expended points."
 *  - "You regain all expended Sorcery Points when you finish a Long Rest."
 */
export function detectRecharge(desc: string): Recharge {
  if (/finish a Short or Long Rest/i.test(desc)) return { short: 'all', long: 'all' };
  const shortOne = /regain one (?:of its )?expended uses? when you finish a Short Rest/i.test(desc);
  const longAll = /regain all [^.]*when you finish a Long Rest/i.test(desc);
  return { short: shortOne ? 'one' : 'none', long: longAll ? 'all' : 'none' };
}

/** Open5e mislabels some column features; fix labels from the matching SRD feature name. */
function columnLabel(f: RawClassFeature, cls: RawClass): string {
  if (f.key.endsWith('-uses')) {
    const base = f.key.slice(0, -'-uses'.length);
    const named = cls.features.find((x) => x.key === base);
    if (named && named.name !== f.name) return named.name; // e.g. srd-2024_druid_wild-shape-uses → "Wild Shape"
  }
  return f.name;
}

function ordinalToNumber(s: string): number {
  return num(/^(\d+)/, s, `ordinal ${s}`);
}

export function deriveClasses(raw: RawClass[], skills: SkillInfo[]): ClassInfo[] {
  const bases = raw.filter((c) => !c.subclass_of);
  const subs = raw.filter((c) => c.subclass_of);
  return bases.map((cls) => {
    const ct = coreTraits(cls);
    const hitDie = num(/^D(\d+)/i, must(ct['Hit Point Die'], `${cls.name} hit die`), `${cls.name} hit die`);
    const armorText = ct['Armor Training'] ?? 'None';
    const weaponText = ct['Weapon Proficiencies'] ?? '';
    const levelFeatures = cls.features.filter((f) => f.feature_type === 'CLASS_LEVEL_FEATURE' && f.gained_at.length > 0)
      .map(featureInfo)
      .sort((a, b) => (a.levels[0]?.level ?? 0) - (b.levels[0]?.level ?? 0) || a.name.localeCompare(b.name));

    const columns: ClassColumn[] = cls.features
      .filter((f) => f.data_for_class_table.length > 0 && f.feature_type !== 'SPELL_SLOTS' && f.feature_type !== 'PROFICIENCY_BONUS')
      .map((f) => ({ key: f.key, label: columnLabel(f, cls), values: columnValues(f) }));

    const resources: ResourceColumn[] = columns
      .filter((c) => !NON_RESOURCE_COLUMNS.test(c.label) && Object.values(c.values).every((v) => /^\d+$/.test(v)))
      .map((c) => {
        const stem = c.label.replace(/s$/, '');
        const linked = cls.features.find((f) => f.feature_type === 'CLASS_LEVEL_FEATURE' && f.gained_at.length > 0 && (f.name === c.label || f.name === stem || f.name.startsWith(stem)))
          ?? cls.features.find((f) => f.feature_type === 'CLASS_LEVEL_FEATURE' && new RegExp(`\\b${stem}`, 'i').test(f.desc) && /finish a (Short|Long)/.test(f.desc));
        return { ...c, recharge: linked ? detectRecharge(linked.desc) : { short: 'none', long: 'none' }, featureKey: linked?.key };
      });

    // SPELL_SLOTS features ("1st".."9th") → per-level slot arrays.
    const spellSlots: Record<number, number[]> = {};
    for (const f of cls.features.filter((x) => x.feature_type === 'SPELL_SLOTS')) {
      const slotLevel = ordinalToNumber(f.name);
      for (const [lvl, v] of Object.entries(columnValues(f))) {
        const arr = (spellSlots[Number(lvl)] ??= [0, 0, 0, 0, 0, 0, 0, 0, 0]);
        arr[slotLevel - 1] = /^\d+$/.test(v) ? Number(v) : 0;
      }
    }

    const col = (label: string) => columns.find((c) => c.label === label);
    let pactSlots: ClassInfo['pactSlots'];
    const pactCount = col('Spell Slots');
    const pactLevel = col('Slot Level');
    if (pactCount && pactLevel) {
      pactSlots = {};
      for (let l = 1; l <= 20; l++) {
        const c = pactCount.values[l];
        const s = pactLevel.values[l];
        if (c && s) pactSlots[l] = { count: Number(c), slotLevel: ordinalToNumber(s) };
      }
    }
    const toNums = (c?: ClassColumn) => (c ? Object.fromEntries(Object.entries(c.values).map(([k, v]) => [Number(k), Number(v)])) : undefined);

    // Spellcasting ability: SRD class "Spellcasting"/"Pact Magic" feature, "Spellcasting Ability." paragraph.
    let spellcastingAbility: Ability | undefined;
    const scf = cls.features.find((f) => f.name === 'Spellcasting' || f.name === 'Pact Magic');
    if (scf) {
      const m = /(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) is (?:your|the) spellcasting ability/.exec(scf.desc);
      if (m?.[1]) spellcastingAbility = abilityFromName(m[1]);
    }
    const slotRecharge = scf ? detectRecharge(scf.desc) : undefined;

    const subclassFeature = cls.features.find((f) => f.key.startsWith(`${cls.key}_${slugify(cls.name)}-subclass`) && f.gained_at.length > 0);
    const subclasses: SubclassInfo[] = subs
      .filter((s) => s.subclass_of?.key === cls.key)
      .map((s) => ({
        key: s.key,
        name: s.name,
        classKey: cls.key,
        features: s.features.filter((f) => f.gained_at.length > 0).map(featureInfo)
          .sort((a, b) => (a.levels[0]?.level ?? 0) - (b.levels[0]?.level ?? 0)),
      }));

    const caster = (['NONE', 'FULL', 'HALF', 'PACT'] as const).find((c) => c === cls.caster_type) ?? 'NONE';

    return {
      key: cls.key,
      name: cls.name,
      hitDie,
      primaryAbilities: abilitiesIn(ct['Primary Ability'] ?? ''),
      savingThrows: abilitiesIn(must(ct['Saving Throw Proficiencies'], `${cls.name} saves`)),
      skillChoice: parseSkillChoice(must(ct['Skill Proficiencies'], `${cls.name} skills`), skills),
      weaponProficiencies: weaponText,
      armorTraining: armorText,
      armor: {
        light: /\bLight\b/i.test(armorText),
        medium: /\bMedium\b/i.test(armorText),
        heavy: /\bHeavy\b/i.test(armorText),
        shields: /\bShields?\b/i.test(armorText),
      },
      weapons: { simple: /\bSimple\b/i.test(weaponText), martial: /\bMartial weapons\b/i.test(weaponText) && !/Martial weapons that have/i.test(weaponText) },
      toolProficiencies: ct['Tool Proficiencies'] ?? '',
      startingEquipment: ct['Starting Equipment'] ?? '',
      casterType: caster,
      spellcastingAbility,
      slotRecharge,
      // Open5e omits the level on some "X Subclass" features (e.g. Bard); fall back to the earliest
      // level of the subclass's own SRD features.
      subclassLevel: subclassFeature?.gained_at[0]?.level
        ?? Math.min(...subclasses.flatMap((s) => s.features.flatMap((f) => f.levels.map((l) => l.level)))),
      features: levelFeatures,
      columns,
      resources,
      spellSlots,
      pactSlots,
      cantrips: toNums(col('Cantrips')),
      preparedSpells: toNums(col('Prepared Spells')),
      subclasses,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------------------------
// Species, backgrounds, feats

export interface SpeciesInfo { key: string; name: string; size: string; speed: number; traits: { name: string; desc: string }[] }

export function deriveSpecies(raw: RawSpecies[]): SpeciesInfo[] {
  return raw.filter((s) => !s.is_subspecies).map((s) => {
    const size = s.traits.find((t) => t.type === 'SIZE')?.desc ?? '';
    const speedText = s.traits.find((t) => t.type === 'SPEED')?.desc ?? '';
    return {
      key: s.key,
      name: s.name,
      size,
      speed: num(/(\d+)\s*feet/, speedText, `${s.name} speed`),
      traits: [...s.traits].sort((a, b) => a.order - b.order).filter((t) => t.type !== 'SIZE' && t.type !== 'SPEED').map((t) => ({ name: t.name, desc: t.desc })),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export interface BackgroundInfo {
  key: string;
  name: string;
  abilityOptions: Ability[];
  featName: string;
  featKey?: string;
  skillProficiencies: string[];
  toolProficiency: string;
  equipment: string;
}

export function deriveBackgrounds(raw: RawBackground[], skills: SkillInfo[], feats: FeatInfo[]): BackgroundInfo[] {
  return raw.map((b) => {
    const get = (type: string) => b.benefits.find((x) => x.type === type)?.desc ?? '';
    const featName = get('feat');
    const featBase = featName.replace(/\s*\(.*\)\s*$/, '');
    const skillNames = get('skill_proficiency').split(/\band\b|,/).map((s) => s.trim()).filter(Boolean);
    return {
      key: b.key,
      name: b.name,
      abilityOptions: abilitiesIn(get('ability_score')),
      featName,
      featKey: feats.find((f) => f.name === featBase)?.key,
      skillProficiencies: skillNames.map((n) => must(skills.find((s) => s.name === n), `background skill ${n}`).key),
      toolProficiency: get('tool_proficiency'),
      equipment: get('equipment'),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export interface FeatInfo { key: string; name: string; type: string; prerequisite: string; desc: string; benefits: string[]; repeatable: boolean }

export function deriveFeats(raw: RawFeat[]): FeatInfo[] {
  return raw.map((f) => ({
    key: f.key,
    name: f.name,
    type: f.type,
    prerequisite: f.prerequisite,
    desc: f.desc,
    benefits: f.benefits.map((b) => b.desc),
    // SRD feat text: "You can take this feat more than once."
    repeatable: f.benefits.some((b) => /take this feat more than once/i.test(b.desc)),
  })).sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------------------------
// Equipment

export interface WeaponPropertyRef { name: string; detail: string | null; mastery: boolean; desc: string }
export interface WeaponInfo {
  key: string;
  name: string;
  damageDice: string;
  damageType: string;
  category: 'simple' | 'martial';
  /** Ranged if it has the Ammunition property (SRD › Equipment › Weapon Properties). */
  ranged: boolean;
  finesse: boolean;
  properties: WeaponPropertyRef[];
  mastery?: string;
  range?: { normal: number; long: number | null };
  weight: number;
  costGp: number;
}

export interface ArmorInfo {
  key: string;
  name: string;
  category: 'light' | 'medium' | 'heavy' | 'shield';
  acDisplay: string;
  base: number;
  addDex: boolean;
  dexCap: number | null;
  stealthDisadvantage: boolean;
  strengthRequired: number | null;
  weight: number;
  costGp: number;
}

export interface ItemInfo {
  key: string;
  name: string;
  desc: string;
  category: string;
  weight: number;
  costGp: number;
  weaponKey?: string;
  armorKey?: string;
}

const toNum = (s: string | null | undefined) => (s ? Number.parseFloat(s) || 0 : 0);

export function deriveWeapons(raw: SrdWeapon[], items: SrdItem[]): WeaponInfo[] {
  return raw.filter((w) => !w.is_improvised).map((w) => {
    const item = items.find((i) => i.key === w.key);
    const props = w.properties.map((p) => ({ name: p.property.name, detail: p.detail, mastery: p.property.type === 'Mastery', desc: p.property.desc }));
    const has = (n: string) => props.some((p) => !p.mastery && p.name === n);
    return {
      key: w.key,
      name: w.name,
      damageDice: w.damage_dice,
      damageType: w.damage_type.name,
      category: w.is_simple ? 'simple' : 'martial',
      ranged: has('Ammunition'),
      finesse: has('Finesse'),
      properties: props,
      mastery: props.find((p) => p.mastery)?.name,
      range: w.range ? { normal: w.range, long: w.long_range } : undefined,
      weight: toNum(item?.weight),
      costGp: toNum(item?.cost),
    } satisfies WeaponInfo;
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export function deriveArmor(raw: SrdArmor[], items: SrdItem[]): ArmorInfo[] {
  return raw.map((a) => {
    const item = items.find((i) => i.key === a.key);
    // Open5e lists the Shield with category "heavy"; the SRD Armor table puts it in its own
    // "Shield" category with "+2" AC. Fixed here by key (see DECISIONS.md).
    const isShield = a.key === 'srd-2024_shield';
    const category = isShield ? 'shield' : (['light', 'medium', 'heavy'] as const).find((c) => c === a.category) ?? 'heavy';
    return {
      key: a.key,
      name: a.name,
      category,
      acDisplay: isShield ? `+${a.ac_base}` : a.ac_display,
      base: a.ac_base,
      addDex: a.ac_add_dexmod,
      dexCap: a.ac_cap_dexmod,
      stealthDisadvantage: a.grants_stealth_disadvantage,
      strengthRequired: a.strength_score_required,
      weight: toNum(item?.weight),
      costGp: toNum(item?.cost),
    } satisfies ArmorInfo;
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export function deriveItems(raw: SrdItem[]): ItemInfo[] {
  return raw.map((i) => ({
    key: i.key,
    name: i.name,
    desc: i.desc,
    category: i.category?.name ?? 'Other',
    weight: toNum(i.weight),
    costGp: toNum(i.cost),
    weaponKey: i.weapon?.key,
    armorKey: i.armor?.key,
  })).sort((a, b) => a.name.localeCompare(b.name));
}
