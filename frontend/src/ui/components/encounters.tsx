import { useDeferredValue, useId, useState } from 'react';
import { useQuery } from '@/api/client';
import type { CompendiumFilters, CreatureRow, DifficultyRating, EncounterDifficulty } from '@/api/types';
import { ErrorText, Loading } from '@/ui/components/common';

export const RATING_LABEL: Record<DifficultyRating, string> = {
  none: 'Not rated', low: 'Low', moderate: 'Moderate', high: 'High', over: 'Above High',
};

const RATING_CLASS: Record<DifficultyRating, string> = {
  none: 'border-rule text-ink-soft', low: 'border-good text-good', moderate: 'border-warn text-warn',
  high: 'border-bad text-bad', over: 'border-2 border-bad text-bad',
};

export function DifficultyChip({ d }: { d: EncounterDifficulty }) {
  return <span className={`chip border font-semibold ${RATING_CLASS[d.rating]}`}>{RATING_LABEL[d.rating]}</span>;
}

/** The SRD 5.2.1 encounter difficulty: enemy XP against the party's Low, Moderate and High budgets. */
export function DifficultyMeter({ d }: { d: EncounterDifficulty }) {
  const top = Math.max(d.budgets.high, d.enemy_xp, 1) * 1.1;
  const pct = (n: number) => `${Math.min(100, (n / top) * 100)}%`;
  const levels = [...new Set(d.levels)].sort((a, b) => a - b);
  return (
    <div className="space-y-2" aria-label="Encounter difficulty">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">Difficulty</span>
        <DifficultyChip d={d} />
        <span className="text-sm text-ink-soft">{d.enemy_xp.toLocaleString()} XP of enemies</span>
      </div>
      {d.characters > 0 ? (
        <>
          <div className="relative h-3 rounded-full bg-paper-2" role="meter" aria-label="Enemy XP against the budgets"
            aria-valuemin={0} aria-valuemax={d.budgets.high} aria-valuenow={d.enemy_xp}>
            <div className={`h-3 rounded-full ${d.rating === 'low' ? 'bg-good' : d.rating === 'moderate' ? 'bg-warn' : 'bg-bad'}`} style={{ width: pct(d.enemy_xp) }} />
            {(['low', 'moderate', 'high'] as const).map((k) => (
              <span key={k} aria-hidden className="absolute top-[-3px] h-[18px] w-0.5 bg-ink" style={{ left: pct(d.budgets[k]) }} />
            ))}
          </div>
          <p className="text-sm">
            Budgets for {d.characters} {d.characters === 1 ? 'character' : 'characters'} (level {levels.join(', ')}):
            {' '}Low {d.budgets.low.toLocaleString()} · Moderate {d.budgets.moderate.toLocaleString()} · High {d.budgets.high.toLocaleString()} XP
          </p>
        </>
      ) : <p className="text-sm text-ink-soft">Add player characters to the players’ side to rate this encounter.</p>}
      {d.allies > 0 && <p className="text-sm text-ink-soft">Allies on the players’ side ({d.allies}) are not counted: the SRD budget counts characters only.</p>}
      {d.unknown_xp > 0 && <p className="text-sm text-warn">{d.unknown_xp} enemy {d.unknown_xp === 1 ? 'creature has' : 'creatures have'} no XP value (no stat block or Challenge Rating) and {d.unknown_xp === 1 ? 'is' : 'are'} not counted.</p>}
      <p className="text-xs text-ink-soft">{d.source} (2024 rules).</p>
    </div>
  );
}

function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: string[] }) {
  const id = useId();
  return (
    <div className="min-w-[7rem]">
      <label className="label" htmlFor={id}>{label}</label>
      <select id={id} className="field mt-1" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Any</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </div>
  );
}

const SHOW = 40;

/** Search the Library's creatures by name, type and Challenge Rating, and add them. */
export function CompendiumCreaturePicker({ onAdd, label }: { onAdd: (c: CreatureRow) => void; label: string }) {
  const f = useQuery<CompendiumFilters>('/api/compendium/filters').data;
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [cr, setCr] = useState('');
  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  if (type) params.set('type', type);
  if (cr) { params.set('cr_min', cr); params.set('cr_max', cr); }
  const query = useDeferredValue(params.toString());
  const rows = useQuery<CreatureRow[]>(`/api/compendium/creatures${query ? `?${query}` : ''}`);
  const searchId = useId();
  const list = rows.data ?? [];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[12rem] flex-1">
          <label className="label" htmlFor={searchId}>{label}</label>
          <input id={searchId} type="search" className="field mt-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name…" />
        </div>
        <Pick label="Creature type" value={type} onChange={setType} options={f?.creature_types ?? []} />
        <Pick label="CR" value={cr} onChange={setCr} options={f?.challenge_ratings ?? []} />
      </div>
      <ErrorText>{rows.error}</ErrorText>
      {!rows.data ? <Loading /> : !list.length ? <p className="text-ink-soft">No creatures match.</p> : (
        <>
          <ul className="max-h-80 divide-y divide-rule overflow-y-auto rounded-lg border border-rule" aria-label="Library creatures">
            {list.slice(0, SHOW).map((c) => (
              <li key={c.key} className="flex items-center gap-2 px-2 py-1">
                <span className="min-w-0 flex-1">
                  <strong>{c.name}</strong>
                  <span className="block text-sm text-ink-soft">CR {c.cr} · {c.size} {c.type}{c.xp != null ? ` · ${c.xp.toLocaleString()} XP` : ''}{c.user_created ? ' · User-created' : ''}</span>
                </span>
                <button type="button" className="btn" aria-label={`Add ${c.name}`} onClick={() => onAdd(c)}>+ Add</button>
              </li>
            ))}
          </ul>
          {list.length > SHOW && <p className="text-sm text-ink-soft">Showing {SHOW} of {list.length}. Search or filter to narrow the list.</p>}
        </>
      )}
    </div>
  );
}
