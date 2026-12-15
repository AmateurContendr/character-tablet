import { useQuery } from '@/api/client';
import type { IconName } from '@/ui/components/Icon';

/** An add-on as the DM's Add-ons page lists it. */
export type Addon = {
  key: string; name: string; title: string; summary: string; description: string; icon: IconName;
  enabled: boolean; visible_to_players: boolean; ready: boolean;
  /** False for DM-only add-ons (Loot Drops): players never see them. */
  for_players: boolean;
};
/** An add-on as a player's menu lists it (only switched-on, visible ones). */
export type PlayerAddon = Pick<Addon, 'key' | 'name' | 'title' | 'summary' | 'icon' | 'ready'>;

export type TrackerPiece = { id: string; label: string; found: boolean; image_url?: string };
export type Tracker = {
  title: string; width: number | null; height: number | null; base_url: string | null;
  pieces: TrackerPiece[]; found_count: number; total: number | null; visible_to_players: boolean; builtin: boolean;
  /** Players: shown as loose shards, with no total (total is null). */
  scrambled: boolean;
};

export type MenuOption = {
  id: string; name: string; group: string; cost: number; days: number; rarity: string; details: string;
  properties: string; effect: string; restriction: string; requires_any: string[]; excludes: string[]; tags: string[];
  attunement: boolean; item_type: string; rarity_bonus: number; rarity_cap: string;
};
export type MenuStep = { key: string; title: string; description: string; required: boolean; max: number; options: MenuOption[] };
export type CommissionMenu = { title: string; currency: string; rules: string[]; rarities: string[]; steps: MenuStep[] };

export type OrderLine = {
  step: string; step_title: string; option_id: string; name: string; group: string; details: string; properties: string;
  effect: string; rarity: string; cost: number; days: number; attunement: boolean; warnings?: string[];
};
export type Quote = {
  lines: OrderLine[]; currency: string; total_cost: number; total_cp: number; total_days: number; rarity: string;
  requires_attunement: boolean; item_type: string; warnings: string[];
};
export type CommissionStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'completed';
export type Commission = {
  id: number; status: CommissionStatus; requested_by_id: number | null; requested_by: string; for_player_id: number | null;
  for_player: string; lines: OrderLine[]; note: string; total_cp: number; total_cost: number; currency: string;
  total_days: number; rarity: string; requires_attunement: boolean; dm_note: string; charged: boolean;
  item_id: number | null; item_name: string; created_at: string | null;
};
export type CommissionView = { title: string; menu: CommissionMenu | null; builtin_menu: boolean; commissions: Commission[] };

export const TRACKER = 'shard-tracker';
export const COMMISSION = 'item-commission';
export const SHOP = 'shop';

/** Where an add-on's API lives for this view: the DM's routes, or the player's own. */
export function addonBase(cid: number, pid: number | null) {
  return pid ? `/api/campaigns/${cid}/as-player/${pid}` : `/api/campaigns/${cid}`;
}

/** The add-ons to list in the side menu: for the DM every switched-on add-on, for a player the ones they can see. */
export function useMenuAddons(cid: number | null, pid: number | null, isDmOf: boolean): PlayerAddon[] {
  const dm = useQuery<Addon[]>(cid && isDmOf && !pid ? `/api/campaigns/${cid}/addons` : null).data;
  // Polls so an add-on the DM enables shows up in the player's menu without a reload.
  const pl = useQuery<PlayerAddon[]>(cid && pid ? `/api/campaigns/${cid}/as-player/${pid}/addons` : null, { pollMs: 30_000 }).data;
  if (pid) return pl ?? [];
  return (dm ?? []).filter((a) => a.enabled);
}

export const money = (n: number, currency: string) => `${Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${currency}`;
export const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
