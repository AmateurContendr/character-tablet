/**
 * Minimal parser for the GitHub-style markdown tables embedded in SRD text from the snapshot.
 * Pure and dependency-free so it can run in tests and in the browser.
 */
export interface MdTable {
  /** Text of a preceding "Table: X" line, if present. */
  title?: string;
  headers: string[];
  rows: string[][];
}

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((c) => c.trim());
}

const isSeparator = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

export function parseMarkdownTables(text: string): MdTable[] {
  const lines = text.split(/\r?\n/);
  const tables: MdTable[] = [];
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i] ?? '';
    const next = lines[i + 1] ?? '';
    if (line.includes('|') && isSeparator(next)) {
      const headers = splitRow(line);
      const rows: string[][] = [];
      let j = i + 2;
      while (j < lines.length && (lines[j] ?? '').includes('|') && (lines[j] ?? '').trim() !== '') {
        rows.push(splitRow(lines[j] ?? ''));
        j++;
      }
      // Look back (skipping blank lines) for a "Table: X" caption.
      let k = i - 1;
      while (k >= 0 && (lines[k] ?? '').trim() === '') k--;
      const cap = k >= 0 ? /^\s*Table:\s*(.+?)\s*$/.exec(lines[k] ?? '') : null;
      tables.push({ title: cap?.[1], headers, rows });
      i = j - 1;
    }
  }
  return tables;
}

/** Parses "+3", "−2" (U+2212), "-1", "+0" into a number. */
export function parseSigned(s: string): number {
  const t = s.replace(/−/g, '-').replace(/\s/g, '');
  const n = Number.parseInt(t, 10);
  if (Number.isNaN(n)) throw new Error(`Not a signed number: ${s}`);
  return n;
}

/** Parses "2–9", "29–30", "Up to 4", "20" (en dash or hyphen) into an inclusive range. */
export function parseRange(s: string): [number, number] {
  const t = s.trim();
  const upTo = /^Up to (\d+)$/i.exec(t);
  if (upTo) return [Number.NEGATIVE_INFINITY, Number(upTo[1])];
  const m = /^(\d+)\s*[–-]\s*(\d+)$/.exec(t);
  if (m) return [Number(m[1]), Number(m[2])];
  const one = /^(\d+)$/.exec(t);
  if (one) return [Number(one[1]), Number(one[1])];
  throw new Error(`Not a range: ${s}`);
}
