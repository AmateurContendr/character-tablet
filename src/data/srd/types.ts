/**
 * Types for the committed SRD 5.2.1 snapshot (Open5e v2, document `srd-2024`), after cleaning by
 * scripts/snapshot-srd.mjs. Only fields the app uses are typed; the JSON may carry more.
 */
export const SRD_DOC_KEY = 'srd-2024' as const;
export type SrdDocKey = typeof SRD_DOC_KEY;

export interface SrdEntryBase {
  key: string;
  name: string;
  document: SrdDocKey;
}

export interface RawClassFeature {
  key: string;
  name: string;
  desc: string;
  feature_type: 'CLASS_LEVEL_FEATURE' | 'CLASS_TABLE_DATA' | 'CORE_TRAITS_TABLE' | 'PROFICIENCY_BONUS' | 'SPELL_SLOTS' | string;
  gained_at: { level: number; detail: string | null }[];
  data_for_class_table: { level: number; column_value: string }[];
}

export interface RawClass extends SrdEntryBase {
  desc: string;
  features: RawClassFeature[];
  hit_dice: string | null;
  caster_type: 'NONE' | 'FULL' | 'HALF' | 'PACT' | string;
  subclass_of: { key: string; name: string } | null;
}

export interface RawSpeciesTrait { name: string; desc: string; type: string | null; order: number }
export interface RawSpecies extends SrdEntryBase {
  desc: string;
  is_subspecies: boolean;
  traits: RawSpeciesTrait[];
}

export interface RawBackgroundBenefit { name: string; desc: string; type: string }
export interface RawBackground extends SrdEntryBase {
  desc: string;
  benefits: RawBackgroundBenefit[];
}

export interface RawFeat extends SrdEntryBase {
  desc: string;
  type: string;
  prerequisite: string;
  has_prerequisite: boolean;
  benefits: { desc: string }[];
}

export interface SrdSpell extends SrdEntryBase {
  desc: string;
  higher_level: string;
  level: number;
  school: { name: string; key: string };
  classes: { name: string; key: string }[];
  casting_time: string;
  reaction_condition: string | null;
  range_text: string;
  range: number | null;
  ritual: boolean;
  concentration: boolean;
  duration: string;
  verbal: boolean;
  somatic: boolean;
  material: boolean;
  material_specified: string | null;
  material_cost: string | null;
  material_consumed: boolean;
  saving_throw_ability: string | null;
  attack_roll: boolean;
  damage_roll: string;
  damage_types: string[];
}

export interface RawWeaponProperty {
  property: { name: string; type: string | null; desc: string };
  detail: string | null;
}
export interface SrdWeapon extends SrdEntryBase {
  damage_dice: string;
  damage_type: { name: string; key: string };
  properties: RawWeaponProperty[];
  range: number | null;
  long_range: number | null;
  is_simple: boolean;
  is_improvised: boolean;
}

export interface SrdArmor extends SrdEntryBase {
  category: 'light' | 'medium' | 'heavy' | string;
  ac_display: string;
  ac_base: number;
  ac_add_dexmod: boolean;
  ac_cap_dexmod: number | null;
  grants_stealth_disadvantage: boolean;
  strength_score_required: number | null;
}

export interface SrdItem extends SrdEntryBase {
  desc: string;
  category: { name: string; key: string } | null;
  weapon: (Omit<SrdWeapon, 'document'> & { is_martial?: boolean }) | null;
  armor: Omit<SrdArmor, 'document'> | null;
  weight: string;
  weight_unit: string;
  cost: string;
}

export interface SrdMagicItem extends SrdItem {
  rarity: { name: string; key: string; rank: number } | null;
  requires_attunement: boolean;
  attunement_detail: string | null;
}

export interface SrdCondition extends SrdEntryBase {
  desc: string;
}

export interface RawRule {
  key: string;
  name: string;
  desc: string;
  index: number;
  ruleset: string;
  document: SrdDocKey;
}
export interface RawRuleset extends SrdEntryBase {
  desc: string;
  rules: RawRule[];
}

export interface SrdWeaponPropertyDef extends SrdEntryBase {
  desc: string;
  type: string | null;
}

export interface SrdCreature extends SrdEntryBase {
  type: { name: string; key: string } | null;
  size: { name: string; key: string } | null;
  challenge_rating: number | string | null;
  armor_class: number | null;
  hit_points: number | null;
  hit_dice: string | null;
  ability_scores: Record<string, number>;
  [k: string]: unknown;
}

export interface SnapshotMeta {
  source: string;
  sourceUrl: string;
  documentKey: SrdDocKey;
  documentName: string;
  documentTitle: string;
  publisher: string;
  license: string;
  fetchedAt: string;
  counts: Record<string, number>;
}
