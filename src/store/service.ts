/**
 * Application service over a CharacterRepository: creates/updates characters, applies vitals ops,
 * handles tombstones, import/export, and notifies subscribers. UI hooks sit on top of this.
 */
import { makeExport, parseExport, reidentify, type CharacterBundle, type ExportFile } from '@/model/bundle';
import { monotonicClock, newId, type Clock } from '@/model/clock';
import {
  applySheetChanges, duplicateSheetDoc, materializeSheet, mergeSheetDocs, newSheetDoc, set, type Sheet, type SheetChange, type SheetDoc,
} from '@/model/sheet';
import {
  applyOp, compareOps, emptyVitals, makeOp, mergeOps, replay, type VitalsOp, type VitalsOpBody, type VitalsRules, type VitalsState,
} from '@/model/vitals';
import type { CharacterRepository, StoredVitals } from './repository';

export interface CharacterSummary {
  id: string;
  name: string;
  classes: Sheet['classes'];
  speciesRef: string | null;
  updatedAt: number;
}

export interface LoadedCharacter {
  sheet: Sheet;
  vitals: VitalsState;
}

type Listener = (characterId: string | null) => void;

const META_DEVICE = 'deviceId';
export const META_LAST_BACKUP = 'lastBackupAt';

export class CharacterService {
  private listeners = new Set<Listener>();
  private channel: BroadcastChannel | null = null;
  private clockPromise: Promise<Clock> | null = null;
  /** Serializes writes so concurrent taps never interleave read-modify-write cycles. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private repo: CharacterRepository,
    /** May be a promise so the service (listing, metadata) works before the SRD core chunk loads. */
    private rulesSource: VitalsRules | Promise<VitalsRules>,
    clock?: Clock,
  ) {
    if (clock) this.clockPromise = Promise.resolve(clock);
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel('character-tablet-changes');
        this.channel.onmessage = (e: MessageEvent<string | null>) => this.emit(e.data, false);
      } catch { this.channel = null; }
    }
  }

  /** Stable per-device id, persisted so op logs and LWW writes are attributable (Run B sync). */
  clock(): Promise<Clock> {
    this.clockPromise ??= (async () => {
      let id = await this.repo.getMeta<string>(META_DEVICE);
      if (!id) {
        id = newId();
        await this.repo.setMeta(META_DEVICE, id);
      }
      return monotonicClock(id);
    })();
    return this.clockPromise;
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private emit(id: string | null, broadcast = true) {
    for (const l of this.listeners) l(id);
    if (broadcast) this.channel?.postMessage(id);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  // ---- Queries -------------------------------------------------------------------------------

  async list(): Promise<CharacterSummary[]> {
    const docs = await this.repo.allSheets();
    return docs
      .map(materializeSheet)
      .filter((s) => !s.deleted)
      .map((s) => ({ id: s.id, name: s.name, classes: s.classes, speciesRef: s.speciesRef, updatedAt: s.updatedAt }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async load(id: string): Promise<LoadedCharacter | undefined> {
    const doc = await this.repo.getSheet(id);
    if (!doc) return undefined;
    const sheet = materializeSheet(doc);
    if (sheet.deleted) return undefined;
    const v = await this.repo.getVitals(id);
    return { sheet, vitals: v?.state ?? emptyVitals() };
  }

  async bundle(id: string): Promise<CharacterBundle | undefined> {
    const sheet = await this.repo.getSheet(id);
    if (!sheet) return undefined;
    const v = await this.repo.getVitals(id);
    const ops = (await this.repo.getOps(id)).sort(compareOps);
    return { schemaVersion: sheet.schemaVersion, sheet, vitals: { base: v?.base ?? emptyVitals(), ops } };
  }

  // ---- Sheet changes -------------------------------------------------------------------------

  create(init: SheetChange[] = []): Promise<string> {
    return this.serial(async () => {
      const clock = await this.clock();
      const doc = newSheetDoc(clock, init);
      await this.repo.putSheet(doc);
      await this.repo.putVitals({ characterId: doc.id, base: emptyVitals(), state: emptyVitals(), lastTs: 0 });
      this.emit(doc.id);
      return doc.id;
    });
  }

  update(id: string, changes: SheetChange[]): Promise<void> {
    if (changes.length === 0) return Promise.resolve();
    return this.serial(async () => {
      const clock = await this.clock();
      const doc = await this.repo.getSheet(id);
      if (!doc) throw new Error(`Character ${id} not found`);
      await this.repo.putSheet(applySheetChanges(doc, changes, clock));
      this.emit(id);
    });
  }

  /** Tombstone: the record stays (so Run B can sync the deletion) but is hidden everywhere. */
  remove(id: string): Promise<void> {
    return this.update(id, [set('deleted', true)]);
  }

  restore(id: string): Promise<void> {
    return this.update(id, [set('deleted', false)]);
  }

  duplicate(id: string): Promise<string> {
    return this.serial(async () => {
      const clock = await this.clock();
      const doc = await this.repo.getSheet(id);
      if (!doc) throw new Error(`Character ${id} not found`);
      const copy = duplicateSheetDoc(doc, clock);
      const v = await this.repo.getVitals(id);
      await this.repo.putSheet(copy);
      // A duplicate starts with the original's current vitals as its base and an empty log.
      const state = v?.state ?? emptyVitals();
      await this.repo.putVitals({ characterId: copy.id, base: state, state, lastTs: 0 });
      this.emit(copy.id);
      return copy.id;
    });
  }

  // ---- Vitals ops ----------------------------------------------------------------------------

  act(id: string, body: VitalsOpBody | VitalsOpBody[]): Promise<VitalsState> {
    const bodies = Array.isArray(body) ? body : [body];
    return this.serial(async () => {
      const clock = await this.clock();
      const rules = await this.rulesSource;
      const ops = bodies.map((b) => makeOp(id, b, clock));
      const stored = await this.repo.getVitals(id) ?? { characterId: id, base: emptyVitals(), state: emptyVitals(), lastTs: 0 };
      await this.repo.addOps(ops);
      let next: StoredVitals;
      if (ops.every((o) => o.ts >= stored.lastTs)) {
        next = { ...stored, state: ops.reduce((s, o) => applyOp(s, o, rules), stored.state), lastTs: Math.max(stored.lastTs, ...ops.map((o) => o.ts)) };
      } else {
        const all = await this.repo.getOps(id);
        next = { ...stored, state: replay(all, rules, stored.base), lastTs: Math.max(...all.map((o) => o.ts)) };
      }
      await this.repo.putVitals(next);
      this.emit(id);
      return next.state;
    });
  }

  /** Recent ops (newest first) for an undo/history view. */
  async history(id: string, limit = 30): Promise<VitalsOp[]> {
    const ops = await this.repo.getOps(id);
    return ops.sort(compareOps).reverse().slice(0, limit);
  }

  /**
   * Undo = remove the op from the log and replay. Locally safe; in Run B undo becomes a
   * compensating op once an op has been synced.
   */
  undo(id: string, opId: string): Promise<VitalsState> {
    return this.serial(async () => {
      const rules = await this.rulesSource;
      const stored = await this.repo.getVitals(id);
      const ops = (await this.repo.getOps(id)).filter((o) => o.id !== opId);
      await this.repo.replaceOps(id, ops);
      const base = stored?.base ?? emptyVitals();
      const state = replay(ops, rules, base);
      await this.repo.putVitals({ characterId: id, base, state, lastTs: ops.reduce((m, o) => Math.max(m, o.ts), 0) });
      this.emit(id);
      return state;
    });
  }

  // ---- Import / export -----------------------------------------------------------------------

  async exportFile(ids?: string[]): Promise<ExportFile> {
    const list = ids ?? (await this.list()).map((c) => c.id);
    const bundles = (await Promise.all(list.map((id) => this.bundle(id)))).filter((b): b is CharacterBundle => !!b);
    return makeExport(bundles);
  }

  async markBackedUp(when = Date.now()): Promise<void> {
    await this.repo.setMeta(META_LAST_BACKUP, when);
    this.emit(null);
  }

  getMeta<T>(key: string) { return this.repo.getMeta<T>(key); }
  async setMeta<T>(key: string, value: T) { await this.repo.setMeta(key, value); this.emit(null); }

  /**
   * Import characters from an export file. Existing ids are merged (LWW fields + op union) unless
   * `asCopy` is set, in which case they get new ids.
   */
  import(text: string, opts: { asCopy?: boolean } = {}): Promise<string[]> {
    const bundles = parseExport(text);
    return this.serial(async () => {
      const clock = await this.clock();
      const rules = await this.rulesSource;
      const ids: string[] = [];
      for (let b of bundles) {
        const existing = await this.repo.getSheet(b.sheet.id);
        if (existing && opts.asCopy) b = reidentify(b, clock);
        const target = await this.repo.getSheet(b.sheet.id);
        const sheet: SheetDoc = target ? mergeSheetDocs(target, b.sheet) : b.sheet;
        await this.repo.putSheet(sheet);
        const storedOps = target ? await this.repo.getOps(b.sheet.id) : [];
        const ops = mergeOps(storedOps, b.vitals.ops);
        const prev = target ? await this.repo.getVitals(b.sheet.id) : undefined;
        const base = prev?.base ?? b.vitals.base;
        await this.repo.replaceOps(b.sheet.id, ops);
        await this.repo.putVitals({ characterId: b.sheet.id, base, state: replay(ops, rules, base), lastTs: ops.reduce((m, o) => Math.max(m, o.ts), 0) });
        ids.push(b.sheet.id);
      }
      this.emit(null);
      return ids;
    });
  }
}
