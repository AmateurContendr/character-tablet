/**
 * The "full sheet" record: everything about a character except fast-changing vitals.
 * Stored as a flat map of LWW registers (see lww.ts). Collections use "prefix/<id>" keys so
 * adding/removing one item never conflicts with edits to another.
 */
import type { Ability } from '@/data/srd';
import type { Clock } from './clock';
import { newId } from './clock';
import type { CustomDef } from './custom';
import { liveValue, newer, type LwwEntry, type LwwMap } from './lww';

export const CURRENT_SCHEMA_VERSION = 1;

export type ProfLevel = 'none' | 'proficient' | 'expertise';

export interface ClassLevel {
  /** SRD class key or "custom:<id>". */
  classRef: string;
  subclassRef?: string | null;
  level: number;
  /** Rolled HP per level after level 1 in this class (index 0 = 2nd level gained in this class). Missing → fixed value. */
  hpRolls?: (number | null)[];
}

export interface FeatEntry {
  id: string;
  /** SRD feat key or "custom:<id>". */
  ref: string;
  source: 'background' | 'level' | 'other';
  /** Character level at which it was taken (informational). */
  level?: number;
  /** Ability score increases granted by this feat instance (e.g. Ability Score Improvement). */
  asi?: Partial<Record<Ability, number>>;
  /** Spellcasting ability chosen for feats like Magic Initiate. */
  ability?: Ability;
  note?: string;
}

export interface InventoryEntry {
  id: string;
  /** "srd:<key>" for SRD items/weapons/armor, "magic:<key>" for SRD magic items, "custom:<id>" for user-created. */
  ref: string;
  name: string;
  qty: number;
  equipped: boolean;
  attuned: boolean;
  /** Per-unit weight override (lb). */
  weight?: number | null;
  notes?: string;
  order: number;
}

export interface SpellEntry {
  id: string;
  /** SRD spell key or "custom:<id>". */
  ref: string;
  name: string;
  level: number;
  /** Class key / label this spell is cast through (decides spellcasting ability). */
  source?: string;
  prepared: boolean;
  alwaysPrepared?: boolean;
  notes?: string;
}

export interface Override {
  mode: 'set' | 'bonus';
  value: number;
}

export interface CurrencyRow {
  id: string;
  label: string;
  amount: number;
}

export interface Sheet {
  id: string;
  schemaVersion: number;
  createdAt: number;
  updatedAt: number;
  deleted: boolean;

  name: string;
  player: string;
  alignment: string;
  xp: number | null;
  speciesRef: string | null;
  speciesNote: string;
  backgroundRef: string | null;
  backgroundAsi: Partial<Record<Ability, number>>;
  classes: ClassLevel[];
  abilityBase: Record<Ability, number>;
  abilityMethod: 'standard' | 'pointbuy' | 'manual';
  hpMode: 'fixed' | 'rolled';
  languages: string[];
  tools: string[];
  /** Extra armor/weapon training typed by the user (e.g. from multiclassing). */
  otherProficiencies: string;
  currency: CurrencyRow[];
  carryingCapacity: number | null;
  notes: { backstory: string; personality: string; appearance: string; notes: string };

  skills: Record<string, ProfLevel>;
  saves: Partial<Record<Ability, boolean>>;
  feats: Record<string, FeatEntry>;
  inventory: Record<string, InventoryEntry>;
  spells: Record<string, SpellEntry>;
  overrides: Record<string, Override>;
  custom: Record<string, CustomDef>;
}

export interface SheetDoc {
  id: string;
  schemaVersion: number;
  createdAt: number;
  fields: LwwMap;
}

/** Scalar keys of Sheet stored as one register each. */
export const SCALAR_KEYS = [
  'name', 'player', 'alignment', 'xp', 'speciesRef', 'speciesNote', 'backgroundRef', 'backgroundAsi', 'classes',
  'abilityBase', 'abilityMethod', 'hpMode', 'languages', 'tools', 'otherProficiencies', 'currency', 'carryingCapacity',
  'notes.backstory', 'notes.personality', 'notes.appearance', 'notes.notes', 'deleted',
] as const;
export type ScalarKey = (typeof SCALAR_KEYS)[number];

/** Collection prefixes; key "<prefix>/<id>". */
export const COLLECTIONS = ['skills', 'saves', 'feats', 'inventory', 'spells', 'overrides', 'custom'] as const;
export type CollectionName = (typeof COLLECTIONS)[number];

export const DEFAULT_ABILITIES: Record<Ability, number> = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };

function defaults(): Omit<Sheet, 'id' | 'schemaVersion' | 'createdAt' | 'updatedAt'> {
  return {
    deleted: false,
    name: 'New character',
    player: '',
    alignment: '',
    xp: null,
    speciesRef: null,
    speciesNote: '',
    backgroundRef: null,
    backgroundAsi: {},
    classes: [],
    abilityBase: { ...DEFAULT_ABILITIES },
    abilityMethod: 'standard',
    hpMode: 'fixed',
    languages: [],
    tools: [],
    otherProficiencies: '',
    // "GP" is the SRD's unit for item costs and starting coins (SRD › Equipment; class Starting Equipment).
    currency: [{ id: 'gp', label: 'GP', amount: 0 }],
    carryingCapacity: null,
    notes: { backstory: '', personality: '', appearance: '', notes: '' },
    skills: {},
    saves: {},
    feats: {},
    inventory: {},
    spells: {},
    overrides: {},
    custom: {},
  };
}

export function materializeSheet(doc: SheetDoc): Sheet {
  const s = { ...defaults(), id: doc.id, schemaVersion: doc.schemaVersion, createdAt: doc.createdAt, updatedAt: doc.createdAt } as Sheet;
  const notes = { ...s.notes };
  const colls: Record<CollectionName, Record<string, unknown>> = { skills: {}, saves: {}, feats: {}, inventory: {}, spells: {}, overrides: {}, custom: {} };
  for (const [key, entry] of Object.entries(doc.fields)) {
    if (entry.t > s.updatedAt) s.updatedAt = entry.t;
    const slash = key.indexOf('/');
    if (slash > 0) {
      const prefix = key.slice(0, slash) as CollectionName;
      const id = key.slice(slash + 1);
      if (prefix in colls && !entry.del) colls[prefix][id] = entry.v;
      continue;
    }
    const v = liveValue(entry);
    if (v === undefined) continue;
    if (key.startsWith('notes.')) (notes as Record<string, unknown>)[key.slice(6)] = v;
    else (s as unknown as Record<string, unknown>)[key] = v;
  }
  s.notes = notes;
  Object.assign(s, colls);
  return s;
}

/** A pending change: set a scalar or collection key, or delete (tombstone) a collection key. */
export type SheetChange = { key: string; value: unknown } | { key: string; delete: true };

export const set = <K extends ScalarKey>(key: K, value: unknown): SheetChange => ({ key, value });
export const setIn = (coll: CollectionName, id: string, value: unknown): SheetChange => ({ key: `${coll}/${id}`, value });
export const removeIn = (coll: CollectionName, id: string): SheetChange => ({ key: `${coll}/${id}`, delete: true });

export function applySheetChanges(doc: SheetDoc, changes: SheetChange[], clock: Clock): SheetDoc {
  const fields: LwwMap = { ...doc.fields };
  for (const c of changes) {
    const t = clock.now();
    const entry: LwwEntry = 'delete' in c ? { v: null, t, d: clock.deviceId, del: true } : { v: c.value, t, d: clock.deviceId };
    if (newer(entry, fields[c.key])) fields[c.key] = entry;
  }
  return { ...doc, fields };
}

export function newSheetDoc(clock: Clock, init: SheetChange[] = [], id = newId()): SheetDoc {
  const doc: SheetDoc = { id, schemaVersion: CURRENT_SCHEMA_VERSION, createdAt: clock.now(), fields: {} };
  const base = defaults();
  const baseChanges: SheetChange[] = [
    set('name', base.name), set('abilityBase', base.abilityBase), set('currency', base.currency), set('classes', []),
  ];
  return applySheetChanges(doc, [...baseChanges, ...init], clock);
}

/** Copy every live field into a fresh document with a new id (used by "Duplicate"). */
export function duplicateSheetDoc(doc: SheetDoc, clock: Clock, newName?: string): SheetDoc {
  const sheet = materializeSheet(doc);
  const changes: SheetChange[] = [];
  for (const [key, e] of Object.entries(doc.fields)) if (!e.del && key !== 'deleted') changes.push({ key, value: e.v });
  changes.push(set('name', newName ?? `${sheet.name} (copy)`));
  const fresh: SheetDoc = { id: newId(), schemaVersion: doc.schemaVersion, createdAt: clock.now(), fields: {} };
  return applySheetChanges(fresh, changes, clock);
}

export function totalLevel(sheet: Pick<Sheet, 'classes'>): number {
  return sheet.classes.reduce((n, c) => n + c.level, 0);
}

export function mergeSheetDocs(a: SheetDoc, b: SheetDoc): SheetDoc {
  if (a.id !== b.id) throw new Error('Cannot merge different characters');
  const fields = { ...a.fields };
  for (const [k, e] of Object.entries(b.fields)) if (newer(e, fields[k])) fields[k] = e;
  return { ...a, schemaVersion: Math.max(a.schemaVersion, b.schemaVersion), createdAt: Math.min(a.createdAt, b.createdAt), fields };
}
