/**
 * User-created content. Same role as SRD entries, always labeled "User-created" in the UI.
 * Custom entries can carry structured effects the rules engine understands.
 */
import type { Ability } from '@/data/srd';

export type CustomKind = 'species' | 'background' | 'class' | 'subclass' | 'feature' | 'feat' | 'spell' | 'item';

export const CUSTOM_KIND_LABEL: Record<CustomKind, string> = {
  species: 'Species',
  background: 'Background',
  class: 'Class',
  subclass: 'Subclass',
  feature: 'Feature',
  feat: 'Feat',
  spell: 'Spell',
  item: 'Item',
};

/**
 * Stat identifiers that effects and overrides can target:
 *  ability.<ab> (score), save.<ab>, saves (all), skill.<key>, checks (all skill checks),
 *  passive.perception, ac, initiative, speed, hpMax, profBonus, spellDc, spellAttack,
 *  attack (all weapon attacks), damage (all weapon damage), carry (capacity).
 */
export type StatTarget = string;

export type ProficiencyKind = 'skill' | 'save' | 'armor' | 'weapon' | 'tool' | 'language';

export type Effect =
  | { type: 'bonus'; target: StatTarget; value: number; when?: string }
  | { type: 'proficiency'; kind: ProficiencyKind; key: string; level?: 'proficient' | 'expertise' }
  | { type: 'resource'; id: string; label: string; max: number; recharge: { short: 'none' | 'one' | 'all'; long: 'none' | 'all' } }
  | { type: 'acFormula'; label: string; base: number; abilities: Ability[]; allowShield: boolean }
  | { type: 'spellcasting'; label: string; ability: Ability }
  | { type: 'note'; text: string };

export interface CustomSpellData {
  level: number;
  school?: string;
  castingTime?: string;
  range?: string;
  components?: string;
  duration?: string;
  concentration?: boolean;
  ritual?: boolean;
}

export interface CustomItemData {
  category?: string;
  weight?: number;
  costGp?: number;
  requiresAttunement?: boolean;
  /** Optional weapon stats so the attack row can be computed. */
  weapon?: { damageDice: string; damageType: string; ranged: boolean; finesse: boolean; martial: boolean };
  /** Optional armor stats for AC. */
  armor?: { category: 'light' | 'medium' | 'heavy' | 'shield'; base: number; addDex: boolean; dexCap: number | null };
}

export interface CustomDef {
  id: string;
  kind: CustomKind;
  name: string;
  description: string;
  source: 'custom';
  effects: Effect[];
  /** Kind-specific data. */
  speed?: number;
  size?: string;
  hitDie?: number;
  /** Custom class: HP at character level 1 and fixed HP per later level (before Constitution). */
  hpLevel1?: number;
  hpPerLevel?: number;
  casterType?: 'NONE' | 'FULL' | 'HALF' | 'PACT';
  savingThrows?: Ability[];
  spellcastingAbility?: Ability;
  parentClass?: string;
  /** Level at which a feature applies (features/subclass features). */
  level?: number;
  spell?: CustomSpellData;
  item?: CustomItemData;
  createdAt: number;
}

export function isCustomRef(key: string | null | undefined): boolean {
  return !!key && key.startsWith('custom:');
}
export const customRef = (id: string) => `custom:${id}`;
export const customIdFromRef = (ref: string) => ref.slice('custom:'.length);
