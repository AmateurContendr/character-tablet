/** Loot Drops add-on: types shared by its page, the Vault and Create Encounter. All numbers come from the back end. */

export const LOOT = 'loot-drops';

export type LootGroup = 'Gear' | 'Weapon' | 'Armor' | 'Potion' | 'Magic item';
export const LOOT_GROUPS: LootGroup[] = ['Gear', 'Weapon', 'Armor', 'Potion', 'Magic item'];

export interface LootLine {
  /** Compendium key; null for the DM's own item. */
  key: string | null;
  name: string;
  group: LootGroup;
  quantity: number;
  unit_value_cp: number;
  rarity: string;
  user_created: boolean;
  table: string;
  description?: string;
}

export interface LootAttributes { races: string[]; classes: string[]; factions: string[]; value_gp: number }

export interface LootTotals { total_cp: number; goods_cp: number; coins_cp: number; total_gp: number }

export interface LootDraft extends LootTotals { lines: LootLine[]; coins: Record<string, number>; tables: string[] }

export interface LootDrop extends LootDraft {
  id: number; name: string; attributes: LootAttributes; notes: string;
  encounter_id: number | null; encounter_name: string | null; created_at: string; updated_at: string;
}

export interface LootTableInfo { id: string; name: string; description: string; races: string[]; classes: string[]; factions: string[] }

export interface LootOptions {
  species: string[]; creature_types: string[]; classes: string[]; factions: string[];
  gp_per_xp: number; default_gp_per_xp: number; formula: string; tables: LootTableInfo[]; pack_items: number;
}

export interface LootSuggestion { races: string[]; classes: string[]; factions: string[]; enemy_xp: number; gp_per_xp: number; value_gp: number; formula: string }

export const emptyAttributes: LootAttributes = { races: [], classes: [], factions: [], value_gp: 0 };

/** "1,234 gp", "2 gp 5 sp" style: whole gold with the rest in silver and copper. */
export function gpText(cp: number) {
  const gp = Math.floor(cp / 100);
  const sp = Math.floor((cp % 100) / 10);
  const c = cp % 10;
  const parts = [gp ? `${gp.toLocaleString()} gp` : '', sp ? `${sp} sp` : '', c ? `${c} cp` : ''].filter(Boolean);
  return parts.join(' ') || '0 gp';
}
