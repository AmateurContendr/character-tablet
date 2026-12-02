import Dexie, { type Table } from 'dexie';
import type { SheetDoc } from '@/model/sheet';
import type { VitalsOp } from '@/model/vitals';
import type { CharacterRepository, StoredVitals } from './repository';

class CharacterTabletDb extends Dexie {
  sheets!: Table<SheetDoc, string>;
  vitals!: Table<StoredVitals, string>;
  ops!: Table<VitalsOp, string>;
  meta!: Table<{ key: string; value: unknown }, string>;

  constructor(name: string) {
    super(name);
    // Dexie (IndexedDB) schema versions are separate from the character schemaVersion.
    this.version(1).stores({
      sheets: '&id',
      vitals: '&characterId',
      ops: '&id, characterId, [characterId+ts]',
      meta: '&key',
    });
  }
}

export class DexieRepository implements CharacterRepository {
  readonly db: CharacterTabletDb;
  constructor(name = 'character-tablet') {
    this.db = new CharacterTabletDb(name);
  }
  allSheets() { return this.db.sheets.toArray(); }
  getSheet(id: string) { return this.db.sheets.get(id); }
  async putSheet(doc: SheetDoc) { await this.db.sheets.put(doc); }
  getVitals(id: string) { return this.db.vitals.get(id); }
  async putVitals(v: StoredVitals) { await this.db.vitals.put(v); }
  getOps(characterId: string) { return this.db.ops.where('characterId').equals(characterId).toArray(); }
  async addOps(ops: VitalsOp[]) { await this.db.ops.bulkPut(ops); }
  async replaceOps(characterId: string, ops: VitalsOp[]) {
    await this.db.transaction('rw', this.db.ops, async () => {
      await this.db.ops.where('characterId').equals(characterId).delete();
      await this.db.ops.bulkPut(ops);
    });
  }
  async purge(characterId: string) {
    await this.db.transaction('rw', this.db.sheets, this.db.vitals, this.db.ops, async () => {
      await this.db.sheets.delete(characterId);
      await this.db.vitals.delete(characterId);
      await this.db.ops.where('characterId').equals(characterId).delete();
    });
  }
  async getMeta<T>(key: string) { return (await this.db.meta.get(key))?.value as T | undefined; }
  async setMeta<T>(key: string, value: T) { await this.db.meta.put({ key, value }); }
}
