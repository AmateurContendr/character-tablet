import { describe, expect, it } from 'vitest';
import { core } from '@/data/srd/core';
import { fakeClock } from '@/model/clock';
import { set, setIn } from '@/model/sheet';
import { currentHp, type VitalsRules } from '@/model/vitals';
import { DexieRepository } from './dexieRepository';
import { MemoryRepository } from './memoryRepository';
import type { CharacterRepository } from './repository';
import { CharacterService } from './service';

const rules: VitalsRules = {
  successesToStabilize: core.rules.deathSaves.successesToStabilize,
  failuresToDie: core.rules.deathSaves.failuresToDie,
  exhaustionMax: core.rules.exhaustion.maxLevel,
};

let n = 0;
const impls: [string, () => CharacterRepository][] = [
  ['memory', () => new MemoryRepository()],
  ['dexie', () => new DexieRepository(`test-${++n}-${Math.random()}`)],
];

describe.each(impls)('CharacterService over %s repository', (_name, makeRepo) => {
  it('creates, updates, lists, duplicates and tombstones characters', async () => {
    const svc = new CharacterService(makeRepo(), rules, fakeClock('d1'));
    const id = await svc.create([set('name', 'Ayla')]);
    await svc.update(id, [set('player', 'Sam'), setIn('inventory', 'i1', { id: 'i1', name: 'Rope', qty: 1 })]);
    const loaded = await svc.load(id);
    expect(loaded?.sheet.name).toBe('Ayla');
    expect(loaded?.sheet.inventory.i1).toBeDefined();
    const dup = await svc.duplicate(id);
    expect((await svc.list()).map((c) => c.name).sort()).toEqual(['Ayla', 'Ayla (copy)']);
    await svc.remove(id);
    expect((await svc.list()).map((c) => c.id)).toEqual([dup]);
    expect(await svc.load(id)).toBeUndefined();
    expect(await svc.bundle(id)).toBeDefined(); // tombstone remains for sync
    await svc.restore(id);
    expect((await svc.list())).toHaveLength(2);
  });

  it('applies vitals ops, logs them, and supports undo', async () => {
    const svc = new CharacterService(makeRepo(), rules, fakeClock('d1'));
    const id = await svc.create();
    await svc.act(id, { type: 'damage', amount: 5, hpMax: 12 });
    const s = await svc.act(id, [{ type: 'addCondition', key: 'srd-2024_prone' }, { type: 'spendSlot', level: 1 }]);
    expect(currentHp(s, 12)).toBe(7);
    const hist = await svc.history(id);
    expect(hist).toHaveLength(3);
    expect(hist.every((o) => o.deviceId === 'd1' && o.characterId === id && typeof o.ts === 'number')).toBe(true);
    const undone = await svc.undo(id, hist.find((o) => o.type === 'damage')!.id);
    expect(currentHp(undone, 12)).toBe(12);
    expect(undone.conditions).toEqual(['srd-2024_prone']);
  });

  it('exports and imports (merge by id, or as copy)', async () => {
    const a = new CharacterService(makeRepo(), rules, fakeClock('dev-a', 0));
    const id = await a.create([set('name', 'Ayla')]);
    await a.act(id, { type: 'damage', amount: 3, hpMax: 10 });
    const file = JSON.stringify(await a.exportFile());

    const b = new CharacterService(makeRepo(), rules, fakeClock('dev-b', 10_000));
    const [imported] = await b.import(file);
    expect(imported).toBe(id);
    await b.act(id, { type: 'damage', amount: 2, hpMax: 10 });
    // Re-import into A merges B's op with A's log.
    await a.import(JSON.stringify(await b.exportFile()));
    expect(currentHp((await a.load(id))!.vitals, 10)).toBe(5);
    const copies = await a.import(file, { asCopy: true });
    expect(copies[0]).not.toBe(id);
    expect((await a.list())).toHaveLength(2);
  });

  it('persists a device id and records last backup', async () => {
    const repo = makeRepo();
    const svc = new CharacterService(repo, rules);
    const c1 = await svc.clock();
    const c2 = await new CharacterService(repo, rules).clock();
    expect(c1.deviceId).toBe(c2.deviceId);
    await svc.markBackedUp(123);
    expect(await svc.getMeta('lastBackupAt')).toBe(123);
  });
});
