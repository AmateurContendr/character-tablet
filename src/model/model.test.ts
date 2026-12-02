import { describe, expect, it } from 'vitest';
import { fakeClock } from './clock';
import { migrate, MigrationError } from './migrations';
import { makeExport, parseExport, reidentify } from './bundle';
import {
  applySheetChanges, duplicateSheetDoc, materializeSheet, mergeSheetDocs, newSheetDoc, removeIn, set, setIn,
} from './sheet';
import { emptyVitals, makeOp } from './vitals';

describe('sheet document', () => {
  it('materializes scalars, notes, and collections, and hides tombstones', () => {
    const clock = fakeClock();
    let doc = newSheetDoc(clock, [set('name', 'Ayla'), set('notes.backstory', 'Raised by wolves')]);
    doc = applySheetChanges(doc, [setIn('inventory', 'a', { id: 'a', name: 'Rope' }), setIn('inventory', 'b', { id: 'b', name: 'Torch' })], clock);
    doc = applySheetChanges(doc, [removeIn('inventory', 'a')], clock);
    const s = materializeSheet(doc);
    expect(s.name).toBe('Ayla');
    expect(s.notes.backstory).toBe('Raised by wolves');
    expect(Object.keys(s.inventory)).toEqual(['b']);
    expect(doc.fields['inventory/a']!.del).toBe(true);
    expect(s.schemaVersion).toBe(1);
  });

  it('merges concurrent edits from two devices per field', () => {
    const a = fakeClock('dev-a', 100);
    const b = fakeClock('dev-b', 200);
    const base = newSheetDoc(a, [set('name', 'Base')], 'char-1');
    const onA = applySheetChanges(base, [set('player', 'Sam')], a);
    const onB = applySheetChanges(base, [set('name', 'Renamed'), setIn('inventory', 'x', { id: 'x' })], b);
    const merged = materializeSheet(mergeSheetDocs(onA, onB));
    expect(merged.name).toBe('Renamed');
    expect(merged.player).toBe('Sam');
    expect(Object.keys(merged.inventory)).toEqual(['x']);
  });

  it('duplicates with a new id and a copy name', () => {
    const clock = fakeClock();
    const doc = newSheetDoc(clock, [set('name', 'Ayla')]);
    const dup = duplicateSheetDoc(doc, clock);
    expect(dup.id).not.toBe(doc.id);
    expect(materializeSheet(dup).name).toBe('Ayla (copy)');
  });
});

describe('migrations', () => {
  const fixtures = {
    1: (b: Record<string, unknown>) => ({ ...b, schemaVersion: 2, renamed: b.old }),
    2: (b: Record<string, unknown>) => ({ ...b, schemaVersion: 3, extra: true }),
  };
  it('runs migrations in order up to the target', () => {
    expect(migrate({ schemaVersion: 1, old: 'x' }, 3, fixtures)).toEqual({ schemaVersion: 3, old: 'x', renamed: 'x', extra: true });
  });
  it('is a no-op at the current version', () => {
    expect(migrate({ schemaVersion: 1, a: 1 }, 1, {})).toEqual({ schemaVersion: 1, a: 1 });
  });
  it('rejects newer data, missing versions, and gaps', () => {
    expect(() => migrate({ schemaVersion: 4 }, 3, fixtures)).toThrow(MigrationError);
    expect(() => migrate({}, 3, fixtures)).toThrow(MigrationError);
    expect(() => migrate({ schemaVersion: 1 }, 3, { 1: fixtures[1] })).toThrow(/No migration from schema 2/);
  });
  it('rejects a migration that does not bump the version', () => {
    expect(() => migrate({ schemaVersion: 1 }, 2, { 1: (b) => b })).toThrow(/produced schema 1/);
  });
});

describe('export / import', () => {
  it('round-trips a character bundle and can re-identify it', () => {
    const clock = fakeClock();
    const sheet = newSheetDoc(clock, [set('name', 'Ayla')]);
    const op = makeOp(sheet.id, { type: 'damage', amount: 3, hpMax: 10 }, clock);
    const file = makeExport([{ schemaVersion: 1, sheet, vitals: { base: emptyVitals(), ops: [op] } }]);
    const [back] = parseExport(JSON.stringify(file));
    expect(back!.sheet).toEqual(sheet);
    expect(back!.vitals.ops).toHaveLength(1);
    const copy = reidentify(back!, clock);
    expect(copy.sheet.id).not.toBe(sheet.id);
    expect(copy.vitals.ops[0]!.characterId).toBe(copy.sheet.id);
    expect(materializeSheet(copy.sheet).name).toBe('Ayla (imported)');
  });
  it('gives readable errors for bad files', () => {
    expect(() => parseExport('nope')).toThrow(/not valid JSON/);
    expect(() => parseExport('{"format":"other"}')).toThrow(/not a character export/);
  });
});
