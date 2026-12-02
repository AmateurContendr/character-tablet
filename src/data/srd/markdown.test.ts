import { describe, expect, it } from 'vitest';
import { parseMarkdownTables, parseRange, parseSigned } from './markdown';

describe('parseMarkdownTables', () => {
  it('parses a captioned table', () => {
    const t = parseMarkdownTables('intro\n\nTable: Things\n\n|A|B|\n|---|---|\n|1|x|\n| 2 | y |\n\nafter');
    expect(t).toHaveLength(1);
    expect(t[0]).toEqual({ title: 'Things', headers: ['A', 'B'], rows: [['1', 'x'], ['2', 'y']] });
  });
  it('parses tables without outer pipes and multiple tables', () => {
    const t = parseMarkdownTables('A | B\n--- | ---\n1 | 2\n\n|C|\n|---|\n|3|');
    expect(t.map((x) => x.headers)).toEqual([['A', 'B'], ['C']]);
  });
});

describe('number helpers', () => {
  it('parses signs including the unicode minus', () => {
    expect(parseSigned('+3')).toBe(3);
    expect(parseSigned('−5')).toBe(-5);
    expect(parseSigned('+0')).toBe(0);
  });
  it('parses ranges', () => {
    expect(parseRange('2–9')).toEqual([2, 9]);
    expect(parseRange('Up to 4')).toEqual([Number.NEGATIVE_INFINITY, 4]);
    expect(parseRange('30')).toEqual([30, 30]);
  });
});
