/** Large SRD datasets, each in its own chunk so the app shell stays small. */
import type { SrdCreature, SrdMagicItem, SrdSpell } from './types';

export async function loadSpellsData(): Promise<SrdSpell[]> {
  const m = await import('./snapshot/spells.json');
  return (m.default as unknown as SrdSpell[]).slice().sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
}
export async function loadMagicItemsData(): Promise<SrdMagicItem[]> {
  const m = await import('./snapshot/magicitems.json');
  return (m.default as unknown as SrdMagicItem[]).slice().sort((a, b) => a.name.localeCompare(b.name));
}
export async function loadCreaturesData(): Promise<SrdCreature[]> {
  const m = await import('./snapshot/creatures.json');
  return (m.default as unknown as SrdCreature[]).slice().sort((a, b) => a.name.localeCompare(b.name));
}
