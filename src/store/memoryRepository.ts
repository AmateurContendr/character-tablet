import type { SheetDoc } from '@/model/sheet';
import type { VitalsOp } from '@/model/vitals';
import type { CharacterRepository, StoredVitals } from './repository';

const clone = <T>(v: T): T => structuredClone(v);

/** In-memory repository for tests (and as a reference implementation). */
export class MemoryRepository implements CharacterRepository {
  private sheets = new Map<string, SheetDoc>();
  private vitals = new Map<string, StoredVitals>();
  private ops = new Map<string, VitalsOp>();
  private meta = new Map<string, unknown>();

  async allSheets() { return [...this.sheets.values()].map(clone); }
  async getSheet(id: string) { const s = this.sheets.get(id); return s && clone(s); }
  async putSheet(doc: SheetDoc) { this.sheets.set(doc.id, clone(doc)); }
  async getVitals(id: string) { const v = this.vitals.get(id); return v && clone(v); }
  async putVitals(v: StoredVitals) { this.vitals.set(v.characterId, clone(v)); }
  async getOps(characterId: string) { return [...this.ops.values()].filter((o) => o.characterId === characterId).map(clone); }
  async addOps(ops: VitalsOp[]) { for (const o of ops) this.ops.set(o.id, clone(o)); }
  async replaceOps(characterId: string, ops: VitalsOp[]) {
    for (const [id, o] of this.ops) if (o.characterId === characterId) this.ops.delete(id);
    await this.addOps(ops);
  }
  async purge(characterId: string) {
    this.sheets.delete(characterId);
    this.vitals.delete(characterId);
    await this.replaceOps(characterId, []);
  }
  async getMeta<T>(key: string) { return this.meta.get(key) as T | undefined; }
  async setMeta<T>(key: string, value: T) { this.meta.set(key, clone(value)); }
}
