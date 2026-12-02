import { describe, expect, it } from 'vitest';
import { clean, docKeyOf, keepOnlySrd } from './snapshot-srd.mjs';

describe('snapshot script filters', () => {
  it('keeps only srd-2024 entries even when the API ignores the filter', () => {
    const entries = [
      { key: 'srd-2024_a', document: { key: 'srd-2024' } },
      { key: 'srd-2014_a', document: { key: 'srd-2014' } },
      { key: 'vom_a', document: { key: 'vom' } },
      { key: 'x', document: null },
    ];
    expect(keepOnlySrd(entries, 'test').map((e) => e.key)).toEqual(['srd-2024_a']);
  });
  it('flattens document objects and drops transport fields', () => {
    expect(clean({ key: 'k', document: { key: 'srd-2024', name: 'x' }, crossreferences: { to: [] }, icon: {}, nested: [{ url: 'u', a: 1 }] }))
      .toEqual({ key: 'k', document: 'srd-2024', nested: [{ a: 1 }] });
    expect(docKeyOf({ document: 'srd-2024' })).toBe('srd-2024');
  });
});
