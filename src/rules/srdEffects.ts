/**
 * Effects derived from SRD 5.2.1 feature text in the snapshot. Each parser reads the feature's own
 * sentence (quoted in comments) instead of hard-coding numbers, so the numbers trace back to the SRD.
 */
import { abilitiesIn, abilityFromName, detectRecharge, type Ability } from '@/data/srd/derive';
import type { Effect } from '@/model/custom';

export interface FeatureText { key: string; name: string; desc: string }

/**
 * Alternative AC formulas, e.g. Barbarian/Monk "Unarmored Defense", Draconic Sorcery "Draconic Resilience":
 * "While you aren't wearing any armor, your base Armor Class equals 10 plus your Dexterity and Constitution modifiers."
 */
export function acFormulaFrom(f: FeatureText): Effect | null {
  const m = /your base Armor Class equals (\d+) plus your ([A-Za-z]+) and ([A-Za-z]+) modifiers/.exec(f.desc);
  if (!m) return null;
  const abilities = [abilityFromName(m[2]!), abilityFromName(m[3]!)];
  // Monk: "While you aren't wearing armor or wielding a Shield" → shield not allowed.
  const allowShield = !/wielding a Shield/i.test(f.desc);
  return { type: 'acFormula', label: f.name, base: Number(m[1]), abilities, allowShield };
}

/**
 * HP maximum increases:
 *  - Dwarven Toughness: "Your Hit Point maximum increases by 1, and it increases by 1 again whenever you gain a level."
 *  - Draconic Resilience: "Your Hit Point maximum increases by 3, and it increases by 1 whenever you gain another Sorcerer level."
 */
export function hpBonusFrom(f: FeatureText, levels: { character: number; cls?: number; gainedAt?: number }): number {
  const m = /Hit Point maximum increases by (\d+), and it increases by (\d+) (again )?whenever you gain (a level|another ([A-Za-z]+) level)/.exec(f.desc);
  if (!m) return 0;
  const first = Number(m[1]);
  const per = Number(m[2]);
  if (m[5]) {
    const lvl = levels.cls ?? 0;
    const at = levels.gainedAt ?? lvl;
    return lvl >= at ? first + per * (lvl - at) : 0;
  }
  return first + per * Math.max(0, levels.character - 1);
}

/** Barbarian Fast Movement: "Your speed increases by 10 feet while you aren't wearing Heavy armor." */
export function speedBonusFrom(f: FeatureText): { value: number; unlessHeavy: boolean; unlessArmor: boolean } | null {
  const m = /speed increases by (\d+) feet while you aren't wearing (Heavy armor|armor)/i.exec(f.desc);
  if (!m) return null;
  return { value: Number(m[1]), unlessHeavy: /Heavy/i.test(m[2]!), unlessArmor: !/Heavy/i.test(m[2]!) };
}

/** Bard Jack of All Trades: "add half your Proficiency Bonus (round down) to any ability check ... that uses a skill proficiency you lack". */
export function isJackOfAllTrades(f: FeatureText): boolean {
  return /add half your Proficiency Bonus \(round down\) to any ability check you make that uses a skill proficiency you lack/.test(f.desc);
}

/** Alert feat: "When you roll Initiative, you can add your Proficiency Bonus to the roll." */
export function addsPbToInitiative(text: string): boolean {
  return /When you roll Initiative, you can add your Proficiency Bonus to the roll/.test(text);
}

/** Defense feat: "While you're wearing Light, Medium, or Heavy armor, you gain a +1 bonus to Armor Class." */
export function armoredAcBonus(text: string): number {
  const m = /While you're wearing Light, Medium, or Heavy armor, you gain a \+(\d+) bonus to Armor Class/.exec(text);
  return m ? Number(m[1]) : 0;
}

/**
 * Limited-use features: "...a number of times equal to your Proficiency Bonus, and you regain all expended
 * uses when you finish a Long Rest" / "...equal to your Charisma modifier (minimum of once)...".
 */
export function usesFrom(desc: string): { basis: 'pb' | Ability; minimumOne: boolean; recharge: ReturnType<typeof detectRecharge> } | null {
  const m = /a number of times equal to your (Proficiency Bonus|(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) modifier)( \(minimum of once\))?/.exec(desc);
  if (!m) return null;
  const recharge = detectRecharge(desc);
  if (recharge.short === 'none' && recharge.long === 'none') return null;
  return { basis: m[2] ? abilityFromName(m[2]) : 'pb', minimumOne: !!m[3], recharge };
}

/** Magic items: "You have a +1 bonus to Armor Class while wearing this armor." / "...+1 bonus to attack rolls and damage rolls made with this magic weapon." */
export function magicAcBonus(desc: string): number {
  const m = /\+(\d) bonus to (?:its )?Armor Class/i.exec(desc) ?? /bonus to Armor Class[^.]*\+(\d)/i.exec(desc);
  return m ? Number(m[1]) : 0;
}
export function magicWeaponBonus(desc: string): number {
  const m = /\+(\d) bonus to attack rolls and damage rolls/i.exec(desc);
  return m ? Number(m[1]) : 0;
}

/** Feats like Magic Initiate: "Intelligence, Wisdom, or Charisma is your spellcasting ability for this feat's spells". */
export function featSpellAbilities(text: string): Ability[] {
  const m = /((?:Intelligence|Wisdom|Charisma)(?:, (?:Intelligence|Wisdom|Charisma))*,? or (?:Intelligence|Wisdom|Charisma)) is your spellcasting ability for this feat/.exec(text);
  return m ? abilitiesIn(m[1]!) : [];
}

/** Weapon training text from a class's Core Traits, e.g. "Simple weapons and Martial weapons that have the Finesse or Light property". */
export function parseWeaponTraining(text: string): { simple: boolean; martial: boolean; martialWith: string[] } {
  const partial = /Martial weapons that have the (.+?) property/i.exec(text);
  return {
    simple: /\bSimple\b/i.test(text),
    martial: /\bMartial\b/i.test(text) && !partial,
    martialWith: partial ? partial[1]!.split(/\s+or\s+|,\s*/).map((s) => s.trim()) : [],
  };
}
