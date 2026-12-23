import { useQuery } from '@/api/client';
import type { IconName } from '@/ui/components/Icon';
import type { Item, Player } from '@/api/types';

/** An add-on as the DM's Add-ons page lists it. */
export const ADDON_CATEGORIES = ['Scheduling', 'Time', 'World & Exploration', 'Story', 'Notes & Trackers', 'Items', 'DM Tools', 'Misc.'] as const;
export type AddonCategory = typeof ADDON_CATEGORIES[number];

/** Keep the marketplace and both menus in the same category order. */
export function groupAddons<T extends { category: AddonCategory }>(entries: T[]) {
  return ADDON_CATEGORIES.map(category => ({
    category,
    entries: entries.filter(a => (ADDON_CATEGORIES.includes(a.category) ? a.category : 'Misc.') === category),
  })).filter(group => group.entries.length > 0);
}

export type Addon = {
  key: string; name: string; title: string; summary: string; description: string; icon: IconName;
  category: AddonCategory;
  enabled: boolean; visible_to_players: boolean; ready: boolean;
  /** False for DM-only add-ons (Loot Drops): players never see them. */
  for_players: boolean;
  /** Comes with a content pack; `locked` while none of the campaign's packs unlocks it (still listed if switched on). */
  needs_pack: boolean; locked: boolean;
  /** "Coming soon": off in every campaign, and can't be switched on yet. */
  coming_soon: boolean;
};
/** How the Add-ons page sorts and filters add-ons, in this order. */
export const ADDON_STATUSES = ['Active', 'Inactive', 'Coming soon'] as const;
export type AddonStatus = typeof ADDON_STATUSES[number];

export const addonStatus = (a: Pick<Addon, 'enabled' | 'coming_soon'>): AddonStatus =>
  a.coming_soon ? 'Coming soon' : a.enabled ? 'Active' : 'Inactive';

/** Active first, then inactive, then coming soon; by name within each. */
export const sortAddons = <T extends Pick<Addon, 'name' | 'enabled' | 'coming_soon'>>(list: T[]) =>
  [...list].sort((a, b) => ADDON_STATUSES.indexOf(addonStatus(a)) - ADDON_STATUSES.indexOf(addonStatus(b)) || a.name.localeCompare(b.name));

/** An add-on as a player's menu lists it (only switched-on, visible ones). */
export type PlayerAddon = Pick<Addon, 'key' | 'name' | 'title' | 'summary' | 'icon' | 'ready' | 'category'>;

/** A found shard is an item: `where` is the container holding it (a character's inventory, a chest...). */
export type TrackerPiece = {
  id: string; label: string; found: boolean; image_url?: string; weight?: number;
  where?: { container_id: number; label: string } | null; item_id?: number | null;
};
export type ShardPlace = { container_id: number; label: string; player: boolean };
export type Tracker = {
  title: string; width: number | null; height: number | null; base_url: string | null;
  pieces: TrackerPiece[]; found_count: number; total: number | null; visible_to_players: boolean; builtin: boolean;
  /** Players: shown as loose shards, with no total (total is null). */
  scrambled: boolean;
  /** Lightest and heaviest a shard can be, in lb. */
  weight_range: [number, number];
  /** DM only: where a found shard can be put. */
  places?: ShardPlace[];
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
export const SCRYING = 'scrying';

/** A teammate, as the Scrying add-on's Teammates list shows them. */
export type TeammateRow = { id: number; name: string; race: string; class_name: string; level: number; has_portrait: boolean };
/** Another player's character, read-only: no notes, backstory, coins, unshared items or faction standing. */
export type Teammate = Pick<Player,
  'id' | 'name' | 'race' | 'gender' | 'class_name' | 'subclass' | 'level' | 'background' | 'strength' | 'dexterity'
  | 'constitution' | 'intelligence' | 'wisdom' | 'charisma' | 'max_hp' | 'current_hp' | 'temp_hp' | 'armor_class'
  | 'speed' | 'conditions' | 'concentrating_on' | 'save_proficiencies' | 'skill_proficiencies' | 'skill_expertise'
  | 'proficiencies' | 'spellcasting_ability' | 'spell_slots' | 'spells' | 'features' | 'class_features' | 'derived'
  | 'hit_die'> & {
  attacks: { name: string; ability: string; damage_dice: string; damage_type: string; to_hit: number; damage_bonus: number }[];
  shared_items: Item[]; has_portrait: boolean; hidden: string[];
};

/** DM: whether Scrying is switched on in this campaign (undefined while loading). */
export function useScryingOn(cid: number | null, isDmOf: boolean): boolean | undefined {
  const dm = useQuery<Addon[]>(cid && isDmOf ? `/api/campaigns/${cid}/addons` : null).data;
  return dm && dm.some((a) => a.key === SCRYING && a.enabled);
}
export const COMMISSION = 'item-commission';
export const SHOP = 'shop';
export const CALENDAR = 'calendar';
export const CURRENCY = 'currency';
export const TRAVEL = 'travel';
export const SCROLL_SCRIBE = 'scroll-scribe';

export type CalendarMonth = { name: string; days: number };
export type CalendarPreset = {
  key: string; kind: 'real' | 'pack'; name: string; source: string; default_year: number; year_label: string; months: CalendarMonth[];
};
export type CalendarDay = { year: number; month: number; day: number; month_name: string; weekday: string | null; label: string };
export type CalendarHoliday = { month: number; day: number; name: string };
export type CalendarEvent = { id: string; year: number; month: number; day: number; title: string; note: string; hidden: boolean };
export type CalendarView = {
  title: string;
  calendar: {
    kind: 'real' | 'custom' | 'pack'; name: string; source: string; year_label: string; months: CalendarMonth[]; days_in_year: number;
    /** Named days that come round every year (from a content-pack calendar). */
    holidays: CalendarHoliday[];
  } | null;
  today: CalendarDay | null;
  /** The campaign's events, oldest first (players don't get hidden ones). */
  events?: CalendarEvent[];
  /** DM only: the real calendar and the content-pack calendars to choose from. */
  presets?: CalendarPreset[];
};
export type Pace = { name: string; feet_per_minute: number; miles_per_hour: number; miles_per_day: number; effect: string };
export type Journey = { pace: string; miles: number; days: number; hours: number; calendar_days: number; miles_per_day: number; miles_per_hour: number; effect: string };
export type Trip = Journey & { id: string; origin: string; destination: string; note: string; set_out: string | null; arrived: string | null };
export type TravelView = { title: string; paces: Pace[]; trips: Trip[]; calendar: CalendarDay | null };

export const FACTIONS = 'factions';
export const RELATIONSHIPS = 'relationships';

export type FactionRank = { id: string; title: string; renown: number; requirements: string; perks: string };
export type FactionStatus = 'none' | 'member' | 'enemy';
export type Standing = {
  renown: number; status: FactionStatus; rank: number | null; rank_title: string;
  next_rank: number | null; next_title: string; next_renown: number | null; ready_for_promotion: boolean;
};
export type FactionLog = { id: number; faction_id: number; player_id: number; kind: string; change: number; text: string; reason: string; created_at: string | null };
type FactionCommon = {
  id: number; name: string; summary: string; alignment: string; values: string; methods: string;
  recruiter_name: string; recruiter_note: string; enemies: string[]; ranks: FactionRank[];
};
export type FactionDm = FactionCommon & {
  recruiter_npc_id: number | null; enemy_ids: number[]; dm_notes: string; visible_to_players: boolean;
  standings: (Standing & { player_id: number; player_name: string })[];
};
export type FactionsDmView = {
  title: string; factions: FactionDm[]; players: { id: number; name: string }[]; npcs: { id: number; name: string }[]; log: FactionLog[];
};
export type FactionPlayer = FactionCommon & { standing: Standing };
export type FactionsPlayerView = { title: string; factions: FactionPlayer[]; log: FactionLog[] };

export type MapNode = { ref: string; name: string; type: 'npc' | 'pc' | 'faction'; x: number; y: number; visible?: boolean };
export type MapLink = {
  id: number; a_ref: string; b_ref: string; kind: string; label: string; directed: boolean; note: string;
  dm_note?: string; secret?: boolean;
};
export type RelationshipMap = {
  title: string; width: number; height: number; kinds: string[]; nodes: MapNode[]; links: MapLink[];
  /** DM only: everyone who can go on the map. */
  options?: { ref: string; name: string; type: MapNode['type'] }[];
};

export const BASTION = 'bastion';
export const BATTLE_MAP = 'battle-map';
export type BastionOption = { order: string; name: string; text: string; days: number; cost: number; min_level: number };
export type BastionOrder = { key: string; name: string; description: string; options: BastionOption[] };
export type BastionFacility = {
  id: number; kind: 'special' | 'basic'; name: string; catalog: string; size: string; size_key: string; description: string;
  current_order: string; order_key: string; order_option: string; order_days_left: number; build_days_left: number;
  enlarging_to: string; state: 'ready' | 'building' | 'damaged' | 'closed'; free: boolean; staff: string[];
  orders: BastionOrder[];
  enlarge: { to: string; to_name: string; cost: number; days: number; text: string; price: string } | null;
};
export type BastionHireling = {
  id: number; name: string; specialty: string; wage_cp: number; wage: Record<string, number>;
  facility_id: number | null; facility_name: string; notes: string;
};
export type BastionEvent = { id: number; title: string; text: string; when: string; secret?: boolean };
export type BastionSlots = { top_level: number; slots: number; used: number; next: { level: number; slots: number } | null };
export type BastionSchedule = { turn: number; turn_days: number; days_since: number | null; due: number | null; last_turn?: string; next_turn?: string };
export type BastionInfo = {
  id: number; name: string; owner_ids: number[]; owner_id: number | null; owners: { id: number; name: string; level: number }[];
  owner_name: string; location: string; description: string; defenders: number;
  slots: BastionSlots; schedule: BastionSchedule; free_left: { key: string; name: string }[];
  facilities: BastionFacility[]; hirelings: BastionHireling[]; wages_per_day: Record<string, number>; wages_per_day_cp: number;
  events: BastionEvent[]; dm_notes?: string; visible_to_players?: boolean; mine?: boolean;
};
export type BastionSize = { key: string; name: string; squares: number };
export type BastionSpecial = {
  name: string; level: number; prerequisite: string; size: string; size_name: string; hirelings: number; orders: string[];
  description: string; options: BastionOption[]; repeatable: boolean;
  enlarge: { to: string; cost: number; days: number; text: string } | null;
};
export type BastionRules = {
  name: string; description: string; source: string; kind: 'builtin' | 'pack' | 'custom'; builtin: boolean;
  currency: string; turn_days: number; sizes: BastionSize[];
  menu: (BastionSize & { cost: number; days: number; price: string })[];
  enlarge: { from: string; to: string; from_name: string; to_name: string; cost: number; days: number; price: string }[];
  starting_basic: string[]; special_slots: { level: number; slots: number }[];
  basic_facilities: { name: string; description: string }[];
  orders: { key: string; name: string; description: string; whole_bastion: boolean }[];
  hold_order: string | null; special_facilities: BastionSpecial[];
  events: { die: string; rows: { min: number; max: number; name: string; text: string }[] };
};
export type BastionView = {
  title: string; bastions: BastionInfo[];
  /** DM view: the whole rules in use. Player view: only name, source and turn length. */
  rules: BastionRules | { name: string; source: string; turn_days: number };
  /** DM only. */
  players?: { id: number; name: string; level: number }[];
  suggested_wages?: { service: string; cost_cp: number; coins: Record<string, number> }[];
  today?: string;
};

/** Where an add-on's API lives for this view: the DM's routes, or the player's own. */
export function addonBase(cid: number, pid: number | null) {
  return pid ? `/api/campaigns/${cid}/as-player/${pid}` : `/api/campaigns/${cid}`;
}

/** Whether an add-on is on in this view: for the DM, switched on; for a player, also enabled for players. */
export function useAddonOn(cid: number | null, pid: number | null, key: string): boolean {
  const dm = useQuery<Addon[]>(cid && !pid ? `/api/campaigns/${cid}/addons` : null).data;
  const pl = useQuery<PlayerAddon[]>(cid && pid ? `/api/campaigns/${cid}/as-player/${pid}/addons` : null, { pollMs: 30_000 }).data;
  if (pid) return !!pl?.some((a) => a.key === key);
  return !!dm?.some((a) => a.key === key && a.enabled);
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

export const SENDING = 'sending-stones';
export type StonePlace = { kind: 'player' | 'npc' | 'vault' | 'location' | 'container' | 'nowhere'; label: string; player_id: number | null };
export type SendingStone = {
  id: number; item_id: number; item_name: string; name: string; label: string; note: string;
  linked: boolean; used_today: boolean; free_reply: boolean; can_send: boolean;
  /** DM only. */
  place?: StonePlace;
  partner?: { id: number; name: string; place: StonePlace | null } | null;
};
export type SendingMessage = {
  id: number; text: string; reply: boolean; when: string; at: string;
  /** DM only. */
  from_name?: string; to_name?: string;
  /** Players: which of their stones, and whether they sent or received it. */
  direction?: 'sent' | 'received'; stone?: string;
};
export type SendingView = {
  title: string; today: string | null; word_limit: number; calendar?: boolean;
  stones: SendingStone[]; messages: SendingMessage[];
};
