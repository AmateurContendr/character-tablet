/**
 * Legal guard (CLAUDE.md rules 1, 2, 8): the snapshot must contain ONLY SRD 5.2.1 (`srd-2024`) entries.
 * Reads the raw committed files from disk so nothing in the app layer can mask a violation.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = join(__dirname, 'snapshot');
const files = readdirSync(DIR).filter((f) => f.endsWith('.json'));
const OTHER_DOC_PREFIX = /^(srd-2014|a5e|bfrd|ccdx|core|deepm|deepmx|elderberry|kp|open5e|spells-that-dont-suck|tdcs|tob|toh|vom|wz)[-_]/;

function walk(v: unknown, path: string, visit: (obj: Record<string, unknown>, path: string) => void) {
  if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, visit));
  else if (v && typeof v === 'object') {
    visit(v as Record<string, unknown>, path);
    for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`, visit);
  }
}

describe('SRD snapshot contains only document srd-2024', () => {
  it('has the expected files', () => {
    expect(files).toEqual(expect.arrayContaining([
      'meta.json', 'classes.json', 'species.json', 'backgrounds.json', 'feats.json', 'spells.json', 'weapons.json',
      'armor.json', 'items.json', 'magicitems.json', 'creatures.json', 'conditions.json', 'rulesets.json',
    ]));
  });

  it('meta names the SRD 5.2.1 document under CC-BY-4.0', () => {
    const meta = JSON.parse(readFileSync(join(DIR, 'meta.json'), 'utf8'));
    expect(meta.documentKey).toBe('srd-2024');
    expect(meta.license).toBe('CC-BY-4.0');
    expect(meta.publisher).toBe('Wizards of the Coast');
  });

  for (const f of files.filter((x) => x !== 'meta.json')) {
    it(`${f}: every entry and nested document reference is srd-2024`, () => {
      const data = JSON.parse(readFileSync(join(DIR, f), 'utf8')) as Record<string, unknown>[];
      expect(Array.isArray(data)).toBe(true);
      expect(data.length).toBeGreaterThan(0);
      const violations: string[] = [];
      for (const [i, entry] of data.entries()) {
        if (entry.document !== 'srd-2024') violations.push(`${f}[${i}] document=${String(entry.document)}`);
        if (typeof entry.key !== 'string' || !entry.key.startsWith('srd-2024_')) violations.push(`${f}[${i}] key=${String(entry.key)}`);
      }
      walk(data, f, (obj, path) => {
        if ('document' in obj && obj.document !== 'srd-2024') violations.push(`${path}.document=${String(obj.document)}`);
        if (typeof obj.key === 'string' && OTHER_DOC_PREFIX.test(obj.key)) violations.push(`${path}.key=${obj.key}`);
      });
      expect(violations).toEqual([]);
    });
  }
});
