import { describe, expect, it } from 'vitest';
import { mergeLww, newer, purgeTombstones, type LwwMap } from './lww';

describe('LWW registers', () => {
  it('newer timestamp wins, device id breaks ties', () => {
    expect(newer({ v: 1, t: 2, d: 'a' }, { v: 0, t: 1, d: 'z' })).toBe(true);
    expect(newer({ v: 1, t: 1, d: 'a' }, { v: 0, t: 1, d: 'b' })).toBe(false);
    expect(newer({ v: 1, t: 1, d: 'b' }, { v: 0, t: 1, d: 'a' })).toBe(true);
  });
  it('merge is commutative and idempotent', () => {
    const a: LwwMap = { name: { v: 'A', t: 5, d: 'x' }, hp: { v: 3, t: 1, d: 'x' } };
    const b: LwwMap = { name: { v: 'B', t: 4, d: 'y' }, hp: { v: 9, t: 2, d: 'y' }, notes: { v: 'n', t: 1, d: 'y' } };
    expect(mergeLww(a, b)).toEqual(mergeLww(b, a));
    expect(mergeLww(mergeLww(a, b), b)).toEqual(mergeLww(a, b));
    expect(mergeLww(a, b).name!.v).toBe('A');
    expect(mergeLww(a, b).hp!.v).toBe(9);
  });
  it('a newer tombstone beats an older edit; tombstones can be purged', () => {
    const del: LwwMap = { 'items/1': { v: null, t: 10, d: 'x', del: true } };
    const edit: LwwMap = { 'items/1': { v: { name: 'Rope' }, t: 9, d: 'y' } };
    expect(mergeLww(edit, del)['items/1']!.del).toBe(true);
    expect(purgeTombstones(del, 11)).toEqual({});
    expect(purgeTombstones(del, 10)).toEqual(del);
  });
});
