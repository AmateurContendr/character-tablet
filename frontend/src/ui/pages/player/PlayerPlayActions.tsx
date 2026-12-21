import { useState } from 'react';
import { Link } from 'react-router-dom';
import { post, useMutation, useQuery } from '@/api/client';
import type { Player, PlayerEncounter } from '@/api/types';
import { ConcentrationControl, ConditionPicker, HpControls } from '@/ui/components/combat';
import { ErrorText, HpBar, KeyStats, Loading, Section } from '@/ui/components/common';

const ORD = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];

export function SpellSlots({ p, base }: { p: Player; base: string }) {
  const { run, error } = useMutation();
  const s = p.spell_slots;
  const levels = s.max.map((m, i) => ({ level: i + 1, max: m, used: s.used[i] ?? 0 })).filter((x) => x.max > 0);
  if (!levels.length && !s.pact_max) return <p className="text-ink-soft">No spell slots.</p>;
  return (
    <div className="space-y-1.5">
      {levels.map((l) => (
        <div key={l.level} className="flex flex-wrap items-center gap-2">
          <span className="w-10 font-semibold">{ORD[l.level - 1]}</span>
          <div className="flex gap-1" aria-label={`${ORD[l.level - 1]} level: ${l.max - l.used} of ${l.max} left`}>
            {Array.from({ length: l.max }, (_, i) => (
              <span key={i} aria-hidden className={`inline-block h-5 w-5 rounded-full border-2 border-accent ${i < l.max - l.used ? 'bg-accent' : ''}`} />
            ))}
          </div>
          <button className="btn text-sm" disabled={l.used >= l.max} onClick={() => run(() => post(`${base}/slots`, { level: l.level, delta: 1 }))}>Use</button>
          <button className="btn btn-ghost text-sm" disabled={l.used <= 0} onClick={() => run(() => post(`${base}/slots`, { level: l.level, delta: -1 }))}>Restore</button>
        </div>
      ))}
      {s.pact_max > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">Pact slots</span><span>{s.pact_max - s.pact_used} / {s.pact_max}</span>
          <button className="btn text-sm" disabled={s.pact_used >= s.pact_max} onClick={() => run(() => post(`${base}/pact-slots`, { delta: 1 }))}>Use</button>
          <button className="btn btn-ghost text-sm" disabled={s.pact_used <= 0} onClick={() => run(() => post(`${base}/pact-slots`, { delta: -1 }))}>Restore</button>
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/** The active session tools, not the permanent character record. */
export function ExplorationActions({ p, base, combatPath }: { p: Player; base: string; combatPath: string }) {
  const q = useQuery<{ me: Player; encounter: PlayerEncounter | null }>(`${base}/combat`, { pollMs: 4000 });
  const current = q.data?.me ?? p;
  return <div className="space-y-3">
    <Section title="Current encounter" actions={<Link className="btn" to={combatPath}>Open Combat</Link>}>
      {q.error ? <ErrorText>{q.error}</ErrorText> : !q.data ? <Loading /> : q.data.encounter ?
        <p>{q.data.encounter.name} · Round {q.data.encounter.round}</p> : <p className="text-ink-soft">No active encounter.</p>}
    </Section>
    <Section title="Hit points and conditions">
      <HpBar c={current} /><div className="mt-2"><KeyStats c={current} /></div>
      <div className="mt-3"><HpControls base={base} label={current.name} /></div>
      <div className="mt-3"><ConditionPicker c={current} base={base} /></div>
      <div className="mt-3"><ConcentrationControl c={current} base={base} /></div>
    </Section>
    <Section title="Cast spells">
      {q.data?.encounter ? <p>Use Combat to cast spells during the encounter.</p> : q.data && <CastSpells p={current} base={base} />}
    </Section>
    <Section title="Spell slots"><SpellSlots p={current} base={base} /></Section>
  </div>;
}

export function CastSpells({ p, base }: { p: Player; base: string }) {
  const [index, setIndex] = useState('');
  const [slot, setSlot] = useState('');
  const [message, setMessage] = useState('');
  const m = useMutation();
  const spell = index === '' ? undefined : p.spells[Number(index)];
  const choices = spell ? p.spell_slots.max.flatMap((max, i) => i + 1 >= spell.level && max > (p.spell_slots.used[i] ?? 0) ?
    [{ value: String(i + 1), label: `Level ${i + 1} slot` }] : []) : [];
  const pact = p.spell_slots.pact_level;
  if (spell && pact && pact >= spell.level && p.spell_slots.pact_used < p.spell_slots.pact_max) {
    choices.push({ value: 'pact', label: `Level ${pact} pact slot` });
  }
  if (!p.spells.length) return <p className="text-ink-soft">No spells on your character sheet.</p>;
  return <div className="space-y-2">
    <label className="label block">Spell<select className="field mt-1" value={index} onChange={e => { setIndex(e.target.value); setSlot(''); setMessage(''); }}>
      <option value="">Choose a spell</option>{p.spells.map((s, i) => <option key={i} value={i} disabled={s.level > 0 && !s.prepared}>{s.name} · {s.level ? `Level ${s.level}` : 'Cantrip'}</option>)}
    </select></label>
    {spell && spell.level > 0 && <label className="label block">Spell slot<select className="field mt-1" value={slot} onChange={e => setSlot(e.target.value)}>
      <option value="">Choose an available slot</option>{choices.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
    </select></label>}
    <button type="button" className="btn btn-primary" disabled={!spell || m.busy || (spell.level > 0 && !choices.some(c => c.value === slot))}
      onClick={async () => {
        if (!spell) return;
        setMessage('');
        const result = await m.run(() => post<Player>(`${base}/cast-spell`, {
          spell_index: Number(index), slot_level: spell.level === 0 ? 0 : slot === 'pact' ? pact : Number(slot), pact: slot === 'pact',
        }));
        if (result) { setMessage(`Cast ${spell.name}.`); setSlot(''); }
      }}>Cast spell</button>
    {message && <p role="status" className="text-sm">{message}</p>}
    <ErrorText>{m.error}</ErrorText>
  </div>;
}
