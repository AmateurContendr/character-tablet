// Front-end mirrors of the FastAPI response shapes (backend/app/services/views.py).

export type Ability = 'strength' | 'dexterity' | 'constitution' | 'intelligence' | 'wisdom' | 'charisma';
export const ABILITIES: Ability[] = ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'];
export type Coins = Record<string, number>;
export type Disposition = 'friendly' | 'neutral' | 'hostile';

export interface Currency {
  id: number; name: string; abbreviation: string; value_in_copper: number; standard: boolean; convertible: boolean;
  /** Whether the campaign uses the coin (shown in purses and money forms). Unused smaller coins keep small change. */
  active: boolean;
  /** Currency add-on: what one is worth in gold. */
  in_gp?: string;
}

export interface Derived {
  modifiers: Record<Ability, number>;
  proficiency_bonus: number;
  saves: Record<Ability, number>;
  skills: Record<string, number>;
  passive_perception: number;
  passive_insight: number;
  passive_investigation: number;
  initiative_bonus: number;
  spellcasting_ability: Ability | null;
  spell_save_dc: number | null;
  spell_attack_bonus: number | null;
}

export interface Attack {
  name: string; ability: Ability; proficient: boolean; damage_dice: string; damage_type: string;
  magic_bonus: number; notes: string; to_hit: number; damage_bonus: number;
}

export interface CreatureBase {
  id: number; campaign_id: number; kind: 'player' | 'npc'; name: string;
  strength: number; dexterity: number; constitution: number; intelligence: number; wisdom: number; charisma: number;
  max_hp: number; current_hp: number; temp_hp: number; armor_class: number; speed: number;
  conditions: string[]; concentrating_on: string | null;
  save_proficiencies: string[]; skill_proficiencies: string[]; skill_expertise: string[];
  spellcasting_ability: Ability | null; location_id: number | null; location_name: string | null; race: string;
  attacks: Attack[]; derived: Derived; wallet?: Coins; inventory_container_id?: number | null;
}

export interface Spell { name: string; level: number; srd_key: string | null; prepared: boolean; concentration: boolean }
export interface Feature { name: string; desc: string; source: string; level?: number }

export interface Player extends CreatureBase {
  kind: 'player';
  downtime_exhaustion?: number; downtime_disadvantage?: boolean;
  player_name: string; class_key: string | null; class_name: string; subclass: string; level: number;
  background: string; proficiencies: string[]; spells: Spell[]; features: Feature[]; backstory: string; notes: string;
  gender: string;
  /** DM only: the stored picture name (show it from /api/players/{id}/portrait). */
  portrait_file?: string | null;
  /** DM only: never sent to the player views. */
  dm_notes?: string;
  hit_die: number | null;
  spell_slots: { max: number[]; used: number[]; pact_max: number; pact_used: number; pact_level?: number | null };
  class_features?: Feature[];
}

export interface Npc extends CreatureBase {
  kind: 'npc';
  disposition: Disposition; statblock_key: string | null; challenge_rating: string;
  actions: { name: string; desc: string; action_type?: string }[]; traits: { name: string; desc: string }[];
  appearance: string; faction: string; voice: string; mannerisms: string; goals: string; secrets: string;
  personality: string; gender: string; role: string; npc_class: string; alignment: string; tags: string[];
  revealed: boolean; active: boolean;
  /** DM only: the stored portrait name (from a content-pack creature); show it from /api/npcs/{id}/portrait. */
  portrait_file?: string | null;
}

export type Creature = Player | Npc;

export interface Item {
  id: number; campaign_id: number; name: string; type: string; quantity: number; weight: number; value_cp: number;
  rarity: string; description: string; magic_properties: string; requires_attunement: boolean;
  attuned_to_id: number | null; container_id: number | null; location_id: number | null;
  /** srd = SRD 5.2.1, app = the app's built-in food (App-made), custom = user-created. */
  source: 'srd' | 'app' | 'custom'; srd_key: string | null;
  /** Verified source label; an exact-name SRD match is a reference, not a change of origin. */
  source_label?: string | null; source_is_reference?: boolean;
  /** Held by a character and visible to the whole party. */
  shared?: boolean;
  /** Its location in words: where a player first obtained it, or (not obtained yet) where it is now, or "Vault". */
  place?: string | null;
  /** Where a player first obtained it (optional). */
  found_location_id?: number | null;
  /** Lying at a location for players there to claim. */
  claimable?: boolean;
}

/** Loot a character got at a location: claimed, or given by the DM while the party was there. */
export interface LootClaim {
  id: number; name: string; type: string; quantity: number; weight: number; value_cp: number; how: 'claimed' | 'given';
  /** Set for claimed coins, null for an item. */
  coins: Coins | null;
  player_id: number; player_name: string; created_at: string;
}

export interface ContainerTree {
  id: number; campaign_id: number; name: string; type: string; owner_creature_id: number | null;
  owner_location_id: number | null; parent_id: number | null; notes: string; hidden_from_players: boolean;
  items: Item[]; coins: Coins; containers: ContainerTree[]; total_weight: number;
}

export interface Campaign {
  id: number; name: string; description: string; notes: string; created_at: string;
  /** Set when this campaign was imported from a file; unknown for older campaigns. */
  imported_at?: string | null;
  /** Where the party is now (set by the DM). */
  current_location_id?: number | null;
  party_fund?: ContainerTree; currencies?: Currency[];
  /** Your role in this campaign (only on the campaign list). */
  role?: 'dm' | 'player'; co_dm?: boolean; player_id?: number | null;
  /** Campaign list only: everyone with access (DMs included), and when anything in it last changed. */
  member_count?: number; last_updated?: string;
}

// --- Accounts -------------------------------------------------------------------------------------------------
export interface MyCampaign { id: number; name: string; role: 'dm' | 'player'; co_dm?: boolean; player_id: number | null; player_name: string | null }
export interface Me {
  id: number; email: string; display_name: string; campaigns: MyCampaign[];
  /** Chosen when the account is created. Sign in with it or the email. */
  username: string | null;
  /** Signed in from a create-account link but no user name yet: the account isn't created until one is chosen. */
  needs_username: boolean;
  /** Profile picture version (changes with the picture), or null for initials. */
  avatar: string | null;
  /** Chooses which accounts can create campaigns (Account settings › Admin). Only the server's account tool makes Admins. */
  is_admin: boolean;
  /** May create and import campaigns (which makes you their DM): allowed by an Admin, or an Admin. */
  can_create: boolean;
  /** Cloudflare signed them in (api/gate.ts), so signing out happens there too. */
  gate?: boolean;
}
export interface AdminAccount { user_id: number; username: string; display_name: string; is_admin: boolean; can_create: boolean }
/** `google`: the server has Google sign-in set up on an address Google accepts, so the button is shown. */
/** What the Cloudflare gate says on a server that uses its sign-in: the proved email and what can happen next. */
export interface GateState {
  email: string; state: 'open' | 'closed' | 'deleting' | 'invalid' | 'unreachable'; delete_after: string | null;
}
export interface AuthConfig {
  /** Null when the app's own sign-in is used. */
  gate?: GateState | null;
  delivery: 'email' | 'console'; signups: boolean; google?: boolean;
  /** "needs_https": the server has Google keys, but this address is one Google refuses (plain http on an IP). */
  google_setup?: 'ready' | 'needs_https' | 'off';
}
export interface Member {
  id: number; email: string; username: string | null; display_name: string; role: 'dm' | 'player';
  player_id: number | null; player_name: string | null; signed_in_before: boolean;
  /** The account's user ID (people can be added by it). */
  user_id: number;
  /** A fake demo account (address at demo.invalid). */
  demo: boolean;
  /** With role "dm": a Co-DM, not the campaign's one DM. */
  co_dm: boolean;
}

// --- Compendium -------------------------------------------------------------------------------------------------
export interface SpellRow {
  key: string; name: string; level: number; school: string; classes: string[]; casting_time: string; range: string;
  duration: string; concentration: boolean; ritual: boolean; source: string; user_created: boolean; homebrew_id?: number | null; mine?: boolean;
}
export interface SpellDetail extends SpellRow {
  components: string; description: string; higher_levels: string; damage: string; damage_types: string[];
  saving_throw: string; attack_roll: boolean;
}
export interface WeaponRow {
  key: string; name: string; category: string; damage: string; damage_type: string; properties: string[];
  mastery: string; range: string; cost_gp: number | null; weight: number | null; source: string; user_created: boolean; homebrew_id?: number | null; mine?: boolean;
}
export interface WeaponDetail extends WeaponRow {
  property_details: { name: string; detail: string; mastery: boolean; desc: string }[]; description: string;
}
export interface CreatureRow {
  key: string; name: string; cr: string; cr_value: number; type: string; size: string; alignment: string;
  armor_class: number; hit_points: number; xp: number | null; source: string; user_created: boolean; homebrew_id?: number | null; mine?: boolean;
}
export interface StatblockEntry { name: string; usage?: string; desc: string }
export interface CreatureDetail extends CreatureRow {
  armor_detail: string; hit_dice: string; speed: string; initiative: string;
  abilities: { ability: string; abbr: string; score: number; mod: string; save: string }[];
  skills: string[]; vulnerabilities: string; resistances: string; immunities: string; senses: string;
  passive_perception: number | null; languages: string; experience_points: number | null; proficiency_bonus: string;
  traits: StatblockEntry[]; actions: StatblockEntry[]; bonus_actions: StatblockEntry[]; reactions: StatblockEntry[];
  legendary_actions: StatblockEntry[];
  /** A content-pack creature's portrait (served from the pack), or "". */
  portrait?: string;
}
export interface PotionRow {
  key: string; name: string; rarity: string; cost_gp: number | null; weight: number | null;
  requires_attunement: boolean; source: string; user_created: boolean; homebrew_id?: number | null; mine?: boolean;
}
export interface PotionDetail extends PotionRow { attunement_detail: string; description: string }
export type ItemKind = 'mundane' | 'wondrous' | 'magic';
/** Built-in food's attributes (Library › Food). */
export interface FoodInfo { storage: string; storage_label: string; tags: string[]; price: string }
export interface ItemRow extends PotionRow { kind: ItemKind; kind_label: string; category: string; app_made?: boolean; food?: FoodInfo | null }
export interface ItemDetail extends ItemRow {
  attunement_detail: string; description: string; storage_detail?: string; price_basis?: string;
  /** A content-pack item's picture (served from the pack), or "". */
  picture?: string;
}
export interface FoodOption { id: string; name: string; description: string }
export type BookmarkKind = 'spells' | 'weapons' | 'creatures' | 'items' | 'potions' | 'conditions';
export interface Bookmark { kind: BookmarkKind; key: string; name: string; created_at: string }
export interface ConditionRow { key: string; name: string; description: string; source: string }
export interface CompendiumFilters {
  spell_levels: number[]; schools: string[]; classes: string[]; weapon_properties: string[]; masteries: string[];
  creature_types: string[]; sizes: string[]; challenge_ratings: string[]; potion_rarities: string[];
  item_kinds: { value: ItemKind; label: string }[]; item_categories: string[]; item_rarities: string[];
  sources: string[]; food_storage: FoodOption[]; food_tags: FoodOption[];
}
export interface PackEntry { index: number; name: string }

export interface PacksStatus {
  packs: {
    key: string; name: string; description: string; file: string; counts: Record<string, number>;
    /** What a DM can add to a campaign from the pack (pictures, maps, trackers, factions, menus come from .tabletpack files). */
    maps: PackEntry[]; trackers: PackEntry[]; commission_menus: PackEntry[]; bastion_rules?: PackEntry[]; factions: string[];
    /** On your account (true), or seen only because a campaign you're in runs on it (false). */
    installed: boolean;
    /** A book pack’s Library entries: they show to its owner and the campaign’s DMs, never to players. */
    private?: boolean;
    /** On your account but switched off on the Content page: new campaigns can't pick it. */
    disabled?: boolean;
    /** Packs this one is built on (their keys); a campaign that picks it runs on them too. */
    includes?: string[];
    /** Campaign templates it offers on Create New Campaign ("<pack key>:<index>"). */
    templates?: { key: string; name: string; description: string }[];
  }[];
  errors: { file: string; error: string }[];
}

export interface Location {
  id: number; campaign_id: number; name: string; details: string; dm_notes: string; parent_id: number | null;
  revealed: boolean; npcs: { id: number; name: string; disposition: Disposition; role: string }[];
  players: { id: number; name: string }[]; items_of_interest: Item[]; loot_claimed: LootClaim[];
  /** Coins lying here for players to claim, and the container that holds them (null until some are dropped). */
  loot_coins: Coins; loot_coins_container_id: number | null; containers: ContainerTree[];
  children: { id: number; name: string }[]; sub_map_id: number | null;
  nicknames: string[] | null; population: string | null; population_stats: string | null;
}

export const PIN_TYPES = ['home', 'shop', 'inn', 'tavern', 'shrine', 'farm', 'civic', 'landmark', 'exit'] as const;
export type PinType = (typeof PIN_TYPES)[number];
/** A pin; player views carry only id, x, y, label, type, location_id and location_name. */
export interface Pin {
  id: number; map_id?: number; x: number; y: number; label: string; type: PinType; location_id: number | null;
  location_name: string | null; revealed?: boolean; confidence?: string | null; marker_id?: string | null;
}
export interface MapImage { key: string; role: string; width: number | null; height: number | null; url: string }
export interface MapT {
  id: number; campaign_id?: number; name: string; location_id: number | null; image_url: string | null;
  image_width: number | null; image_height: number | null; pins: Pin[]; images: MapImage[]; is_default: boolean;
  revealed?: boolean; pack_id?: string | null;
}

export interface Transaction {
  id: number; kind: 'coin' | 'item'; currency_abbr: string; item_name: string; amount: number;
  from_ref: string; to_ref: string; from_label: string; to_label: string; reason: string; timestamp: string;
  group_id: string | null;
}

export interface Participant {
  id: number; encounter_id: number; creature_id: number; initiative: number | null; tiebreak: number;
  visible_to_players: boolean; creature: Creature; kind: 'player' | 'npc'; is_current: boolean;
  /** The d20 told at the table, when Initiative was entered as a roll. */
  roll: number | null;
  side: Side; initiative_modifier: number;
  /** Moved by hand to a place its Initiative would not give it (shown with *). */
  out_of_place: boolean;
  economy: Economy;
}
export type Side = 'friendly' | 'enemy';
export type NpcInitiativeMode = 'auto' | 'each' | 'group';

export interface Encounter {
  id: number; campaign_id: number; name: string; location_id: number | null; status: 'planned' | 'active' | 'ended';
  round: number; turn_index: number; loot_container_id: number | null; participants: Participant[];
  current_participant_id: number | null; created_at: string | null; started_at: string | null; ended_at: string | null;
  hand_ordered: boolean; initiative_mode: 'auto' | 'manual' | null; npc_mode: NpcInitiativeMode | null; npc_group_roll: number | null;
  /** Compendium creatures planned for the fight; Play turns them into campaign NPCs. */
  plan: PlannedCreature[];
  /** Present but not fighting (spectating or waiting): not in initiative, no XP. */
  noncombatants: { creature_id: number; name: string; kind: 'player' | 'npc'; xp: number | null; level: number | null }[];
  difficulty: EncounterDifficulty;
  updated_at: string | null; location_name: string | null;
  /** The encounter's loot container (hidden from players until handed out). */
  loot: ContainerTree | null;
  /** Saved Loot Drops (Loot Drops add-on) whose contents went in the loot. */
  loot_drops?: { id: number; name: string }[];
}

export type DifficultyRating = 'none' | 'low' | 'moderate' | 'high' | 'over';
/** SRD 5.2.1 › Gameplay Toolbox › Combat Encounter Difficulty, computed by the back end. */
export interface EncounterDifficulty {
  characters: number; levels: number[]; budgets: Record<'low' | 'moderate' | 'high', number>;
  enemy_xp: number; rating: DifficultyRating; unknown_xp: number; allies: number; source: string;
}
export interface PlannedCreature {
  statblock_key: string; count: number; side: EncounterSlot; name: string; cr: string; type: string; xp: number | null;
}
export interface EncounterSideIn { creature_ids: number[]; statblocks: { statblock_key: string; count: number }[] }
/** Where a creature stands in an encounter being built: a fighting side, or present but not fighting. */
export type EncounterSlot = Side | 'noncombatant';
export interface EncounterRosterIn { friendly: EncounterSideIn; enemy: EncounterSideIn; noncombatant?: EncounterSideIn }
export interface DifficultyPreview extends EncounterDifficulty {
  plan: PlannedCreature[]; creature_xp: Record<string, number | null>;
}

export interface EncounterEvent { id: number; created_at: string; round: number; text: string }
export interface EncounterLog {
  events: EncounterEvent[];
  /** DM: how everyone stood at the end; players get names only. */
  summary: { name: string; kind?: string; current_hp?: number; max_hp?: number; conditions?: string[] }[];
}
export interface EncounterHistoryItem { id: number; name: string; status: string; round: number; started_at: string | null; ended_at: string | null }

export interface PlayerEncounter {
  id: number; name: string; status: string; round: number; current_hidden: boolean;
  order: { participant_id: number; name: string; kind: string; initiative: number | null; side: Side; out_of_place: boolean; is_me: boolean; is_current: boolean; economy?: Economy }[];
}

/** This turn's resources. Each action is counted in halves: 2 unused, 1 half spent (Multiattack), 0 spent. */
export interface Economy { actions: number[]; bonus: boolean; reaction: boolean; hasted: boolean; haste_turns: number | null }
export type MoveCost = 'action' | 'bonus' | 'reaction';
export interface Move { id: string; name: string; cost: MoveCost; group: string; detail: string; desc: string; multiattack: boolean }
/** One combatant's combat panel: numbers, moves, resources and potions (all from the back end). */
export interface CombatCard {
  participant_id: number; creature_id: number; name: string; kind: 'player' | 'npc'; side: Side;
  is_current: boolean; running: boolean;
  hp: { current: number; max: number; temp: number }; conditions: string[];
  stats: {
    abilities: { key: string; abbr: string; score: number; modifier: number }[];
    saves: { key: string; bonus: number; proficient: boolean }[];
    skills: { key: string; name: string; ability: string; bonus: number }[];
    speed: number; armor_class: number; initiative_bonus: number; proficiency_bonus: number;
    spell_save_dc: number | null; spell_attack_bonus: number | null;
  };
  economy: Economy; moves: Move[]; multiattack: string | null;
  potions: { id: number; name: string; quantity: number; description: string }[];
  rules: { using_a_potion: string; haste_limit: string; haste_turns: number };
}

/** Editable stored sheet inputs, with no live resources or computed stats. */
export type CharacterDraft = Pick<Player, Ability | 'name' | 'race' | 'gender' | 'class_key' | 'subclass' | 'level' |
  'background' | 'backstory' | 'max_hp' | 'armor_class' | 'speed' | 'save_proficiencies' | 'skill_proficiencies' |
  'skill_expertise' | 'spellcasting_ability' | 'proficiencies' | 'spells' | 'features'> & {
    attacks: Omit<Attack, 'to_hit' | 'damage_bonus'>[];
  };
export interface CharacterEditRequest {
  id: number; player_id: number; player_name: string; before: Partial<CharacterDraft>; changes: Partial<CharacterDraft>;
  status: 'pending' | 'approved' | 'rejected'; created_at: string; resolved_at: string | null;
}
export interface PlayerNoteEntry {
  id: number | null; kind: 'player_note' | 'dm_note' | 'message' | 'player_change';
  body: string; created_at: string | null; dm_only: boolean;
}
export interface CharacterEditState { draft: CharacterDraft; requests: CharacterEditRequest[] }

export interface PlayerSheet extends Player {
  inventory: ContainerTree; other_containers: ContainerTree[]; transactions: Transaction[];
}

export interface NpcPublic {
  id: number; name: string; race: string; gender: string; appearance: string; faction: string;
  location_name: string | null; my_note?: string;
  /** A cache key when the NPC has a picture (shown from the player view's /npcs/{id}/portrait), or null. */
  portrait?: string | null;
}

export interface GeneratedNpc {
  race: string; gender: string; role: string; class: string; alignment: string; disposition: Disposition;
  statblock_key: string | null; cr: string; name: string; appearance: string; trait: string; quirk: string; voice: string;
  mannerism: string; goal: string; secret: string;
}

export type Option = { value: string; label: string };
export type GenOptions = Record<'race' | 'class' | 'gender' | 'role' | 'alignment' | 'disposition' | 'cr', Option[]>;

export interface Statblock {
  key: string; name: string; challenge_rating: number; armor_class: number; hit_points: number; hit_dice: string;
  alignment: string; type: { name: string }; size: { name: string }; speed: Record<string, unknown>;
  ability_scores: Record<Ability, number>; modifiers: Record<Ability, number>;
  traits: { name: string; desc: string }[]; actions: { name: string; desc: string }[];
  languages: { as_string: string }; passive_perception: number;
}

/** A place inside the current location (a "point of interest"). DM copies carry every column. */
export interface Place { id: number; name: string; details: string; revealed?: boolean; dm_notes?: string }

/** Where the party is now. Players get nothing until the DM reveals the location. */
export interface Here<N = NpcPublic> {
  location: (Place & { trail: string[]; parent_id?: number | null }) | null;
  npcs: N[]; places: Place[];
  /** Loot to claim here, and what was claimed (a player's own; everyone's for the DM). */
  loot: { available: Item[]; coins: Coins; claimed: LootClaim[] };
}

export interface SharedItem extends Item { holder_id: number; holder_name: string }
export interface AppNotification {
  id: number; kind: 'invited' | 'shared' | 'inventory' | 'level' | 'addon' | 'friend' | 'character_edit'; text: string; link: string;
  campaign_id: number | null; campaign_name: string; created_at: string; read: boolean;
}
export interface NotificationList { unread: number; total: number; more: boolean; items: AppNotification[] }
export type LoreFont = 'garamond' | 'caveat' | 'dancing' | 'homemade' | 'kalam' | 'patrick' | 'fell';
export type LoreBackground = 'parchment' | 'paper' | 'stone' | 'wood' | 'leather' | 'night';
export interface LoreDoc {
  id: number; title: string; description: string; body: string; font: LoreFont; background: LoreBackground;
  shared_with?: number[]; updated_at: string;
}

// --- Friends and campaign invites ---------------------------------------------------------------------------------
export interface Person { user_id: number; username: string | null; display_name: string }
/** A friend, or a friend request (incoming: waiting for you; outgoing: you sent it). `id` is the friendship. */
export interface FriendRow extends Person { id: number; since: string }
export interface FriendLists { friends: FriendRow[]; incoming: FriendRow[]; outgoing: FriendRow[] }
/** An open invite to this campaign, as the DM sees it. A link invite's link is shown only when it is made. */
export interface CampaignInvite {
  reusable: boolean;
  id: number; kind: 'link' | 'friend'; role: 'dm' | 'player'; player_id: number | null; player_name: string | null;
  /** "as a DM", "as the player of Kaki", "as a player" (they pick a character). */
  access: string; email: string | null; invitee: Person | null; created_at: string; expires_at: string;
}
/** What an invite is for, as the invited person sees it. */
export interface InvitePreview {
  id: number; campaign_id: number; campaign_name: string; invited_by: string; role: 'dm' | 'player';
  player_id: number | null; player_name: string | null; access: string;
  /** A player invite with no character: they pick one of `free_characters` when accepting. */
  choose_character: boolean; free_characters: { id: number; name: string }[];
  created_at: string; expires_at: string;
}

/** Homebrew made in the Library (app/api/homebrew.py). `data` is the content-pack shape for its kind. */
export type HomebrewKind = 'creatures' | 'spells' | 'weapons' | 'items';
export interface HomebrewEntry {
  id: number; key: string; kind: HomebrewKind; name: string; based_on: string | null;
  data: Record<string, unknown>; created_at: string; updated_at: string;
}
export interface HomebrewTemplate { kind: HomebrewKind; based_on: string | null; based_on_name?: string; data: Record<string, unknown> }

/** Library › My books (app/api/books.py): private to the account. */
export interface BookRow { id: number; title: string; created_at: string; chapter_count: number }
export interface Book {
  id: number; title: string; created_at: string; chapters: { id: number; title: string }[];
  /** What a book pack added to the owner's Library. */
  library: { key: string; name: string; counts: Record<string, number> } | null;
}
export interface BookChapter { id: number; title: string; body: string }
export interface BookHit { chapter_id: number; title: string; before: string; match: string; after: string }

// ---- Virtual tabletop -----------------------------------------------------------------------------------------

export interface SceneToken {
  id: number; creature_id: number | null; name: string; kind: 'player' | 'npc' | 'marker';
  /** Top-left square of the creature's space, and its width in squares. */
  x: number; y: number; size: number;
  side: Side | 'neutral'; bloodied: boolean; dead: boolean; is_current: boolean; is_me: boolean;
  /** DM (and your own token): */
  current_hp?: number; max_hp?: number; temp_hp?: number; armor_class?: number; conditions?: string[];
  /** DM only: */
  hidden?: boolean; dead_override?: boolean | null; size_override?: number | null;
}

export interface TurnOrderRow {
  participant_id: number; creature_id: number; name: string; kind: string; initiative: number | null;
  side: Side; out_of_place: boolean; is_current: boolean; is_me: boolean; visible_to_players?: boolean;
}

export interface SceneTurn {
  encounter_id: number; name: string; status: 'planned' | 'active' | 'ended'; round: number;
  order: TurnOrderRow[]; current_hidden: boolean;
}

export interface SceneView {
  id: number; campaign_id: number; name: string;
  image: { url: string; width: number; height: number; map_id: number; map_name: string } | null;
  grid: { px: number; x: number; y: number; show: boolean; feet: number };
  fog_on: boolean; revealed: [number, number][]; tokens: SceneToken[]; turn: SceneTurn | null;
  /** DM only: */
  map_id?: number | null; image_key?: string; encounter_id?: number | null; player_ids?: number[];
}

export interface SceneSummary { id: number; name: string; map_id?: number | null; player_ids?: number[]; tokens?: number }

export interface ReachOption {
  name: string; kind: 'weapon' | 'spell' | 'action'; normal_ft: number | null; long_ft: number | null; text: string;
  normal_squares: number | null; long_squares: number | null; in_normal: number[]; in_long: number[];
}
export interface Reach { options: ReachOption[]; distances: Record<string, number> }

/** A content pack a campaign runs on (used), or one of the DM's installed packs it could add. */
export interface CampaignPack {
  key: string; name: string; description: string; counts: Record<string, number>; used: boolean; installed: boolean;
  /** On the DM's account but switched off there. */
  disabled?: boolean;
}

/** Home › Characters: a character on your account, copied into campaigns. `data` is the sheet (PlayerIn fields). */
export interface AccountCharacter {
  id: number; name: string; data: Record<string, unknown> & { name: string; level?: number; race?: string; class_key?: string | null };
  packs: string[];
  required_packs: { key: string; name: string; detected: boolean }[];
  summary: { class_name: string; level: number; race: string; background: string };
  copies: { player_id: number; campaign_id: number; campaign_name: string; name: string; level: number | null }[];
  campaigns: { id: number; name: string; role: 'dm' | 'player'; compatible: boolean; missing: string[]; playing: boolean }[];
  updated_at: string | null;
}
