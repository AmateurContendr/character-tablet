import { useState } from 'react';
import { post, useMutation, useQuery } from '@/api/client';
import type { GenOptions, GeneratedNpc, Npc } from '@/api/types';
import { ErrorText, cap } from './common';

const LOCKABLE = ['race', 'class', 'gender', 'role', 'alignment', 'disposition', 'cr'] as const;
type Lockable = (typeof LOCKABLE)[number];
const LOCK_LABEL: Record<Lockable, string> = { race: 'Race', class: 'Class', gender: 'Gender', role: 'Role', alignment: 'Alignment', disposition: 'Disposition', cr: 'CR' };
const DETAIL: { key: keyof GeneratedNpc; label: string }[] = [
  { key: 'appearance', label: 'Appearance' }, { key: 'trait', label: 'Trait' }, { key: 'quirk', label: 'Quirk' },
  { key: 'voice', label: 'Voice' }, { key: 'mannerism', label: 'Mannerism' }, { key: 'goal', label: 'Goal' }, { key: 'secret', label: 'Secret' },
];

/** Lock any attribute, generate, reroll single fields, save. Tables live in backend/app/data/npc_tables/*.json. */
export function NpcGenerator({ cid, compact = false, onSaved }: { cid: number; compact?: boolean; onSaved?: (n: Npc) => void }) {
  const opts = useQuery<GenOptions>('/api/npcgen/options').data;
  const [locks, setLocks] = useState<Partial<Record<Lockable, string>>>({});
  const [npc, setNpc] = useState<GeneratedNpc | null>(null);
  const [saved, setSaved] = useState('');
  const { run, busy, error } = useMutation();
  const activeLocks = Object.fromEntries(Object.entries(locks).filter(([, v]) => v !== undefined));

  const generate = () => run(async () => { setSaved(''); const r = await post<GeneratedNpc>('/api/npcgen/generate', { locks: activeLocks }); setNpc(r); return r; });
  const reroll = (field: string) => npc && run(async () => { setSaved(''); const r = await post<GeneratedNpc>('/api/npcgen/reroll', { npc, field, locks: activeLocks }); setNpc(r); return r; });
  const save = () => npc && run(async () => { const r = await post<Npc>(`/api/campaigns/${cid}/npcgen/save`, { npc, active: compact }); setSaved(`Saved ${r.name} to the NPC library.`); onSaved?.(r); return r; });
  const label = (field: Lockable, value: string) => opts?.[field].find((o) => o.value === value)?.label ?? (value || 'None');

  return (
    <div className="space-y-3">
      <fieldset className={`grid gap-2 ${compact ? 'grid-cols-2' : 'grid-cols-2 md:grid-cols-4'}`}>
        <legend className="label mb-1">Lock attributes (optional)</legend>
        {LOCKABLE.map((f) => (
          <div key={f}>
            <label className="label" htmlFor={`lock-${f}-${compact}`}>{LOCK_LABEL[f]}</label>
            <select id={`lock-${f}-${compact}`} className="field mt-0.5" value={locks[f] ?? '__any'}
              onChange={(e) => { const v = e.target.value; setLocks((l) => { const n = { ...l }; if (v === '__any') delete n[f]; else n[f] = v; return n; }); }}>
              <option value="__any">Any (random)</option>
              {opts?.[f].map((o) => <option key={o.value} value={o.value}>🔒 {o.label}</option>)}
            </select>
          </div>
        ))}
      </fieldset>
      <button className="btn btn-primary" onClick={generate} disabled={busy || !opts}>Generate NPC</button>
      <ErrorText>{error}</ErrorText>
      {npc && (
        <div className="card space-y-2 p-3" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-xl font-semibold">{npc.name}</h3>
            <button className="btn btn-ghost text-sm" onClick={() => reroll('name')} aria-label="Reroll name">↻</button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {LOCKABLE.map((f) => (
              <span key={f} className="chip">
                <span className="text-ink-soft">{LOCK_LABEL[f]}:</span> {f === 'disposition' ? cap(npc[f]) : label(f, npc[f])}
                {locks[f] === undefined && <button className="ml-0.5 min-h-[32px] min-w-[32px]" onClick={() => reroll(f)} aria-label={`Reroll ${LOCK_LABEL[f]}`}>↻</button>}
              </span>
            ))}
          </div>
          {npc.statblock_key
            ? <p className="text-sm text-ink-soft">Stats from the stat block <strong>{npc.statblock_key.replace(/^[a-z0-9-]+_/, '').replace(/-/g, ' ')}</strong> (CR {npc.cr}).</p>
            : <p className="text-sm text-ink-soft">No stat block: no creature pack is installed, so this NPC gets plain numbers for you to fill in. Upload a creature pack from Home › Content Packs to give generated NPCs full stats.</p>}
          <dl className="space-y-1">
            {DETAIL.map((d) => (
              <div key={d.key} className="flex items-start gap-2">
                <dt className="w-24 shrink-0 font-semibold">{d.label}</dt>
                <dd className="flex-1">{npc[d.key]}</dd>
                <button className="btn btn-ghost -my-2 text-sm" onClick={() => reroll(d.key)} aria-label={`Reroll ${d.label}`}>↻</button>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" onClick={save} disabled={busy}>Save NPC</button>
            <button className="btn" onClick={generate} disabled={busy}>New one</button>
          </div>
          {saved && <p role="status" className="text-sm text-good">{saved}</p>}
        </div>
      )}
      <p className="text-xs text-ink-soft">Names, traits and quirks come from editable tables written for this app (not SRD text).</p>
    </div>
  );
}
