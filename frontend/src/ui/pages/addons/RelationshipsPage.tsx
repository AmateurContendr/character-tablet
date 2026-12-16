import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useParams } from 'react-router-dom';
import { del, post, put, useMutation, useQuery } from '@/api/client';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { addonBase, RELATIONSHIPS, type MapLink, type MapNode, type RelationshipMap } from './api';

const KIND_LABEL: Record<string, string> = {
  ally: 'Ally', friend: 'Friend', family: 'Family', romance: 'Romance', employer: 'Works for', member: 'Member of',
  rival: 'Rival', enemy: 'Enemy', other: 'Other',
};
// Line colours; every line also carries its words, so colour is never the only cue.
const KIND_COLOUR: Record<string, string> = {
  ally: 'var(--color-good)', friend: 'var(--color-good)', family: 'var(--color-accent)', romance: '#c2416b',
  employer: 'var(--color-ink-soft)', member: 'var(--color-chrome-accent)', rival: 'var(--color-warn)',
  enemy: 'var(--color-bad)', other: 'var(--color-ink-soft)',
};
const TYPE_LABEL = { pc: 'Player character', npc: 'NPC', faction: 'Faction' } as const;
const R = 30;

function initials(name: string) {
  return name.split(/\s+/).filter((w) => /^[A-Za-z0-9]/.test(w) && !/^(the|of|and)$/i.test(w)).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('') || '?';
}

function linkText(l: MapLink, names: Record<string, string>) {
  const what = l.label || KIND_LABEL[l.kind] || l.kind;
  return `${names[l.a_ref] ?? '?'} ${l.directed ? '→' : '—'} ${what} ${l.directed ? '→' : '—'} ${names[l.b_ref] ?? '?'}`;
}

/**
 * The Relationship map add-on: NPCs, player characters and factions linked as allies, rivals, family… The DM drags
 * people around the board (or moves the selected one with the arrow keys) and edits links; players see the links
 * between people they have met, unless the DM keeps them secret. Everything on the board is also in the list below it.
 */
export default function RelationshipsPage() {
  const params = useParams();
  const cid = Number(params.cid);
  const pid = params.pid ? Number(params.pid) : null;
  const dm = !pid;
  const base = `${addonBase(cid, pid)}/addons/${RELATIONSHIPS}`;
  const { data, error } = useQuery<RelationshipMap>(base, { pollMs: dm ? undefined : 30000 });
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<MapLink | 'new' | null>(null);
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  const names: Record<string, string> = Object.fromEntries([...(data.options ?? []), ...data.nodes].map((n) => [n.ref, n.name]));
  const sel = data.nodes.find((n) => n.ref === selected) ?? null;
  const shown = sel ? data.links.filter((l) => l.a_ref === sel.ref || l.b_ref === sel.ref) : data.links;
  return (
    <div className="space-y-3">
      <PageHeader title={data.title} subtitle={dm ? 'Drag people to arrange the map; tap one to see their links' : 'Who knows whom'}
        actions={dm ? <button className="btn btn-primary" onClick={() => setEditing('new')}>Add a link</button> : undefined} />
      {dm && editing && (
        <LinkForm base={base} map={data} link={editing === 'new' ? null : editing} preset={editing === 'new' ? sel?.ref : undefined} onDone={() => setEditing(null)} />
      )}
      <Board map={data} base={base} dm={dm} selected={selected} onSelect={setSelected} />
      <Legend kinds={data.kinds} dm={dm} />
      {dm && <Placer base={base} map={data} selected={sel} onRemoved={() => setSelected(null)} />}
      <Section title={sel ? `${sel.name}'s links` : 'All links'} actions={sel ? <button className="btn" onClick={() => setSelected(null)}>Show all links</button> : undefined}>
        {shown.length ? (
          <ul className="space-y-2" aria-label="Links">
            {shown.map((l) => <LinkRow key={l.id} l={l} names={names} dm={dm} base={base} onEdit={() => setEditing(l)} />)}
          </ul>
        ) : <p className="text-ink-soft">{dm ? 'No links yet. Add one to start the map.' : 'Nothing to show yet.'}</p>}
      </Section>
    </div>
  );
}

function Board({ map, base, dm, selected, onSelect }: { map: RelationshipMap; base: string; dm: boolean; selected: string | null; onSelect: (r: string | null) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ ref: string; x: number; y: number; moved: boolean } | null>(null);
  const { run, error } = useMutation();
  type XY = [number, number];
  const pos = (n: MapNode): XY => (drag && drag.ref === n.ref ? [drag.x, drag.y] : [n.x, n.y]);
  const at: Record<string, XY> = Object.fromEntries(map.nodes.map((n) => [n.ref, pos(n)]));
  const point = (e: PointerEvent): XY => {
    const m = svg.current?.getScreenCTM();
    if (!m) return [0, 0];
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [Math.min(Math.max(p.x, 0), map.width), Math.min(Math.max(p.y, 0), map.height)];
  };
  const save = (ref: string, x: number, y: number) => void run(() => put(`${base}/positions`, { positions: { [ref]: [x, y] } }));
  const down = (e: PointerEvent, n: MapNode) => {
    if (!dm) { onSelect(selected === n.ref ? null : n.ref); return; }
    (e.target as Element).setPointerCapture(e.pointerId);
    setDrag({ ref: n.ref, x: n.x, y: n.y, moved: false });
  };
  const moveTo = (e: PointerEvent) => {
    if (!drag) return;
    const [x, y] = point(e);
    setDrag({ ...drag, x, y, moved: drag.moved || Math.hypot(x - drag.x, y - drag.y) > 4 });
  };
  const up = () => {
    if (!drag) return;
    if (drag.moved) save(drag.ref, drag.x, drag.y);
    else onSelect(selected === drag.ref ? null : drag.ref);
    setDrag(null);
  };
  const key = (e: KeyboardEvent, n: MapNode) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(selected === n.ref ? null : n.ref); return; }
    const steps: Record<string, XY> = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] };
    const step = steps[e.key];
    if (dm && step) { e.preventDefault(); save(n.ref, n.x + step[0], n.y + step[1]); }
  };
  const near = (l: MapLink) => !selected || l.a_ref === selected || l.b_ref === selected;
  return (
    <div className="card overflow-auto p-1">
      <svg ref={svg} viewBox={`0 0 ${map.width} ${map.height}`} className="block w-full min-w-[640px] touch-none select-none" role="group"
        aria-label={`Relationship map: ${map.nodes.length} people and ${map.links.length} links. The same links are listed below.`}
        onPointerMove={moveTo} onPointerUp={up} onPointerCancel={() => setDrag(null)}>
        <defs>
          {Object.entries(KIND_COLOUR).map(([k, c]) => (
            <marker key={k} id={`arrow-${k}`} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0 10 5 0 10z" fill={c} />
            </marker>
          ))}
        </defs>
        <rect width={map.width} height={map.height} fill="var(--color-paper)" onPointerDown={() => onSelect(null)} />
        {map.links.map((l) => {
          const a = at[l.a_ref], b = at[l.b_ref];
          if (!a || !b) return null;
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
          // Two links between the same pair are drawn side by side.
          const twins = map.links.filter((o) => (o.a_ref === l.a_ref && o.b_ref === l.b_ref) || (o.a_ref === l.b_ref && o.b_ref === l.a_ref));
          const off = (twins.indexOf(l) - (twins.length - 1) / 2) * 16;
          const ox = -uy * off, oy = ux * off;
          const x1 = a[0] + ux * R + ox, y1 = a[1] + uy * R + oy, x2 = b[0] - ux * (R + 2) + ox, y2 = b[1] - uy * (R + 2) + oy;
          const colour = KIND_COLOUR[l.kind] ?? KIND_COLOUR.other;
          return (
            <g key={l.id} opacity={near(l) ? 1 : 0.15}>
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={colour} strokeWidth={4} strokeDasharray={l.secret ? '10 7' : undefined}
                markerEnd={l.directed ? `url(#arrow-${l.kind in KIND_COLOUR ? l.kind : 'other'})` : undefined} />
              <text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 6} textAnchor="middle" fontSize="17" fill="var(--color-ink)"
                stroke="var(--color-paper)" strokeWidth={5} paintOrder="stroke">
                {(l.label || KIND_LABEL[l.kind] || l.kind) + (l.secret ? ' (secret)' : '')}
              </text>
            </g>
          );
        })}
        {map.nodes.map((n) => {
          const [x, y] = pos(n);
          const isSel = selected === n.ref;
          const fill = n.type === 'pc' ? 'var(--color-accent)' : n.type === 'faction' ? 'var(--color-chrome)' : 'var(--color-card)';
          const ink = n.type === 'npc' ? 'var(--color-ink)' : n.type === 'pc' ? 'var(--color-accent-ink)' : 'var(--color-chrome-ink)';
          return (
            <g key={n.ref} transform={`translate(${x} ${y})`} tabIndex={0} role="button" aria-pressed={isSel}
              aria-label={`${n.name}, ${TYPE_LABEL[n.type]}${dm && n.visible === false ? ', hidden from players' : ''}`}
              className={`${dm ? 'cursor-grab' : 'cursor-pointer'} outline-none focus-visible:[&>circle:first-child]:stroke-[var(--color-accent)]`}
              onPointerDown={(e) => down(e, n)} onKeyDown={(e) => key(e, n)}>
              <circle r={R + 14} fill="transparent" stroke={isSel ? 'var(--color-accent)' : 'transparent'} strokeWidth={4} />
              {n.type === 'faction'
                ? <rect x={-R} y={-R} width={R * 2} height={R * 2} rx={8} fill={fill} stroke="var(--color-ink)" strokeWidth={2} />
                : <circle r={R} fill={fill} stroke="var(--color-ink)" strokeWidth={2} strokeDasharray={dm && n.visible === false ? '5 4' : undefined} />}
              <text textAnchor="middle" dy="0.35em" fontSize="20" fontWeight={700} fill={ink}>{initials(n.name)}</text>
              <text y={R + 22} textAnchor="middle" fontSize="18" fontWeight={600} fill="var(--color-ink)" stroke="var(--color-paper)" strokeWidth={5} paintOrder="stroke">{n.name}</text>
            </g>
          );
        })}
      </svg>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

function Legend({ kinds, dm }: { kinds: string[]; dm: boolean }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="Key">
      {kinds.map((k) => (
        <li key={k} className="flex items-center gap-1">
          <svg width="28" height="8" aria-hidden="true"><line x1="0" y1="4" x2="28" y2="4" stroke={KIND_COLOUR[k]} strokeWidth="4" /></svg>{KIND_LABEL[k] ?? k}
        </li>
      ))}
      <li>● Character · ■ Faction{dm ? ' · dashed: hidden from players' : ''}</li>
    </ul>
  );
}

function Placer({ base, map, selected, onRemoved }: { base: string; map: RelationshipMap; selected: MapNode | null; onRemoved: () => void }) {
  const { run, busy, error } = useMutation();
  const [ref, setRef] = useState('');
  const off = (map.options ?? []).filter((o) => !map.nodes.some((n) => n.ref === o.ref));
  return (
    <Section title="On the map">
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label className="label block" htmlFor="map-place">Put someone on the map</label>
          <select id="map-place" className="field mt-1 w-auto" value={ref} onChange={(e) => setRef(e.target.value)}>
            <option value="">Choose…</option>
            {off.map((o) => <option key={o.ref} value={o.ref}>{o.name} ({TYPE_LABEL[o.type]})</option>)}
          </select>
        </div>
        <button className="btn" disabled={busy || !ref} onClick={() => void run(() => post(`${base}/place`, { refs: [ref] })).then((r) => r && setRef(''))}>Place on map</button>
        {selected && (
          <button className="btn btn-ghost" disabled={busy} onClick={() => {
            if (confirm(`Take ${selected.name} off the map, with their links?`)) void run(() => post(`${base}/remove`, { ref: selected.ref })).then((r) => r && onRemoved());
          }}>Take {selected.name} off the map</button>
        )}
      </div>
      <ErrorText>{error}</ErrorText>
    </Section>
  );
}

function LinkRow({ l, names, dm, base, onEdit }: { l: MapLink; names: Record<string, string>; dm: boolean; base: string; onEdit: () => void }) {
  const { run, busy, error } = useMutation();
  return (
    <li className="rounded-lg border border-rule p-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-block h-1 w-6 rounded" style={{ background: KIND_COLOUR[l.kind] }} aria-hidden="true" />
        <strong className="flex-1">{linkText(l, names)}</strong>
        {l.secret && <span className="chip">Secret</span>}
        {dm && <button className="btn" onClick={onEdit}>Edit</button>}
        {dm && <button className="btn btn-ghost" disabled={busy} aria-label={`Delete link: ${linkText(l, names)}`} onClick={() => void run(() => del(`${base}/links/${l.id}`))}>✕</button>}
      </div>
      {l.note && <p className="text-sm whitespace-pre-line">{l.note}</p>}
      {dm && l.dm_note && <p className="text-sm whitespace-pre-line text-ink-soft"><span className="font-semibold">DM: </span>{l.dm_note}</p>}
      <ErrorText>{error}</ErrorText>
    </li>
  );
}

function LinkForm({ base, map, link, preset, onDone }: { base: string; map: RelationshipMap; link: MapLink | null; preset?: string; onDone: () => void }) {
  const [f, setF] = useState(() => link
    ? { a_ref: link.a_ref, b_ref: link.b_ref, kind: link.kind, label: link.label, directed: link.directed, note: link.note, dm_note: link.dm_note ?? '', secret: !!link.secret }
    : { a_ref: preset ?? '', b_ref: '', kind: 'ally', label: '', directed: false, note: '', dm_note: '', secret: false });
  const { run, busy, error } = useMutation();
  const options = map.options ?? [];
  const pick = (id: string, label: string, k: 'a_ref' | 'b_ref') => (
    <div>
      <label className="label block" htmlFor={id}>{label}</label>
      <select id={id} className="field mt-1" required value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}>
        <option value="">Choose…</option>
        {(['pc', 'npc', 'faction'] as const).map((t) => {
          const group = options.filter((o) => o.type === t);
          return group.length ? <optgroup key={t} label={`${TYPE_LABEL[t]}s`}>{group.map((o) => <option key={o.ref} value={o.ref}>{o.name}</option>)}</optgroup> : null;
        })}
      </select>
    </div>
  );
  const submit = async () => {
    const r = await run(() => (link ? put(`${base}/links/${link.id}`, f) : post(`${base}/links`, f)));
    if (r) onDone();
  };
  return (
    <Section title={link ? 'Edit link' : 'Add a link'}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="grid gap-3 sm:grid-cols-3">
          {pick('link-a', 'From', 'a_ref')}
          <div>
            <label className="label block" htmlFor="link-kind">Relationship</label>
            <select id="link-kind" className="field mt-1" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
              {map.kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k] ?? k}</option>)}
            </select>
          </div>
          {pick('link-b', 'To', 'b_ref')}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label block" htmlFor="link-label">Label (optional, e.g. “owes a debt to”)</label>
            <input id="link-label" className="field mt-1" maxLength={120} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} />
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="chip min-h-[44px]"><input type="checkbox" checked={f.directed} onChange={(e) => setF({ ...f, directed: e.target.checked })} /> One way (From → To)</label>
            <label className="chip min-h-[44px]"><input type="checkbox" checked={f.secret} onChange={(e) => setF({ ...f, secret: e.target.checked })} /> Secret (DM only)</label>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label block" htmlFor="link-note">Note for players</label>
            <textarea id="link-note" className="field mt-1" rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          </div>
          <div>
            <label className="label block" htmlFor="link-dm">DM note (players never see it)</label>
            <textarea id="link-dm" className="field mt-1" rows={2} value={f.dm_note} onChange={(e) => setF({ ...f, dm_note: e.target.value })} />
          </div>
        </div>
        <ErrorText>{error}</ErrorText>
        <div className="flex gap-2">
          <button className="btn btn-primary" disabled={busy}>{link ? 'Save link' : 'Add link'}</button>
          <button type="button" className="btn" onClick={onDone}>Cancel</button>
        </div>
      </form>
    </Section>
  );
}
