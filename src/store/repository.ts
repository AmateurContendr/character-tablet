/**
 * Persistence port. The UI and the service never touch IndexedDB directly; Run B adds a remote
 * implementation (or a syncing decorator) behind this same interface.
 */
import type { SheetDoc } from '@/model/sheet';
import type { VitalsOp, VitalsState } from '@/model/vitals';

export interface StoredVitals {
  characterId: string;
  /** State before the first op in the log (after compaction). */
  base: VitalsState;
  /** Materialized current state (base + ops). */
  state: VitalsState;
  /** Timestamp of the newest op applied (for fast append). */
  lastTs: number;
}

export interface CharacterRepository {
  /** All sheets, including tombstoned ones (callers filter). */
  allSheets(): Promise<SheetDoc[]>;
  getSheet(id: string): Promise<SheetDoc | undefined>;
  putSheet(doc: SheetDoc): Promise<void>;

  getVitals(id: string): Promise<StoredVitals | undefined>;
  putVitals(v: StoredVitals): Promise<void>;
  getOps(characterId: string): Promise<VitalsOp[]>;
  addOps(ops: VitalsOp[]): Promise<void>;
  replaceOps(characterId: string, ops: VitalsOp[]): Promise<void>;

  /** Physically remove everything for a character (only for purging tombstones / tests). */
  purge(characterId: string): Promise<void>;

  getMeta<T>(key: string): Promise<T | undefined>;
  setMeta<T>(key: string, value: T): Promise<void>;
}
