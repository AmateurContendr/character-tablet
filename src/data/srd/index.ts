/**
 * Public, typed interface over the SRD 5.2.1 snapshot. The UI must import from here
 * (`@/data/srd`), never from snapshot files (enforced by ESLint).
 */
import type { SrdCore } from './core';
import type { SrdCreature, SrdMagicItem, SrdSpell } from './types';

export type { SrdCore } from './core';
export type * from './types';
export type {
  Ability, AbilityInfo, SkillInfo, RulesTables, ClassInfo, ClassFeatureInfo, ClassColumn, ResourceColumn, SubclassInfo,
  SpeciesInfo, BackgroundInfo, FeatInfo, WeaponInfo, ArmorInfo, ItemInfo, WeaponPropertyRef,
} from './derive';
export { ABILITY_KEYS } from './derive';
export { SRD_DOC_KEY } from './types';

let corePromise: Promise<SrdCore> | undefined;
let coreValue: SrdCore | undefined;
export function loadCore(): Promise<SrdCore> {
  corePromise ??= import('./core').then((m) => (coreValue = m.core));
  return corePromise;
}
/** Synchronous access once loaded (undefined before). */
export function peekCore(): SrdCore | undefined {
  return coreValue;
}

function memo<T>(fn: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | undefined;
  return () => (p ??= fn());
}
export const loadSpells: () => Promise<SrdSpell[]> = memo(() => import('./lazy').then((m) => m.loadSpellsData()));
export const loadMagicItems: () => Promise<SrdMagicItem[]> = memo(() => import('./lazy').then((m) => m.loadMagicItemsData()));
export const loadCreatures: () => Promise<SrdCreature[]> = memo(() => import('./lazy').then((m) => m.loadCreaturesData()));
