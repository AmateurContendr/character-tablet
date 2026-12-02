import { Fragment, type ReactNode } from 'react';
import { parseMarkdownTables } from '@/data/srd/markdown';

/**
 * Tiny, safe renderer for the markdown subset used in SRD text (paragraphs, **bold**, *italic*,
 * bullet/numbered lists, headings, tables). Produces React elements; never injects HTML.
 */
function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*_?([^*]+?)_?\*\*|\*([^*]+?)\*|_([^_]+?)_)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[2] !== undefined) out.push(<strong key={`${keyBase}-${i++}`}>{m[2]}</strong>);
    else out.push(<em key={`${keyBase}-${i++}`}>{m[3] ?? m[4]}</em>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text, className = '' }: { text: string; className?: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r/g, '').split('\n');
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const t = line.trim();
    if (!t) { i++; continue; }
    if (t.includes('|') && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      let j = i;
      const chunk: string[] = [];
      while (j < lines.length && (lines[j] ?? '').includes('|')) chunk.push(lines[j++]!);
      const table = parseMarkdownTables(chunk.join('\n'))[0];
      if (table) {
        const hasHead = table.headers.some((h) => h);
        blocks.push(
          <table key={k++}>
            {hasHead && <thead><tr>{table.headers.map((h, x) => <th key={x}>{inline(h, `h${x}`)}</th>)}</tr></thead>}
            <tbody>{table.rows.map((r, y) => <tr key={y}>{r.map((c, x) => <td key={x}>{inline(c, `c${y}-${x}`)}</td>)}</tr>)}</tbody>
          </table>,
        );
      }
      i = j;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(t);
    if (heading) {
      blocks.push(<h4 key={k++}>{inline(heading[2]!, `hd${k}`)}</h4>);
      i++;
      continue;
    }
    if (/^([-*]|\d+\.)\s+/.test(t)) {
      const ordered = /^\d+\./.test(t);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i] ?? '')) items.push((lines[i++] ?? '').trim().replace(/^([-*]|\d+\.)\s+/, ''));
      const List = ordered ? 'ol' : 'ul';
      blocks.push(<List key={k++}>{items.map((it, x) => <li key={x}>{inline(it, `li${x}`)}</li>)}</List>);
      continue;
    }
    if (t.startsWith('>')) {
      const q: string[] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) q.push((lines[i++] ?? '').trim().replace(/^>\s?/, ''));
      blocks.push(<blockquote key={k++} className="border-l-2 border-rule pl-3 italic">{q.map((x, y) => <Fragment key={y}>{inline(x, `q${y}`)}<br /></Fragment>)}</blockquote>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && (lines[i] ?? '').trim() && !/^([-*]|\d+\.)\s+/.test((lines[i] ?? '').trim()) && !(lines[i] ?? '').includes('|')) para.push((lines[i++] ?? '').trim());
    if (para.length === 0) { para.push(t); i++; }
    blocks.push(<p key={k++}>{inline(para.join(' '), `p${k}`)}</p>);
  }
  return <div className={`prose-srd ${className}`}>{blocks}</div>;
}
