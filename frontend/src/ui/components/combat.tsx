import { useState } from 'react';
import { post, useMutation, useQuery } from '@/api/client';
import type { Creature, Npc, Statblock } from '@/api/types';
import { ABILITIES } from '@/api/types';
import { ErrorText, signed } from './common';
import { Markdown } from './Markdown';

/** Quick damage / heal / temp HP. `base` is the endpoint prefix (DM: /api/creatures/:id, player: /as-player/...). */
export function HpControls({ base, label }: { base: string; label: string }) {
  const [amount, setAmount] = useState('');
  const { run, busy, error } = useMutation();
  const [note, setNote] = useState('');
  const n = Number(amount);
  const ok = amount !== '' && Number.isInteger(n) && n >= 0;
  const act = (what: 'damage' | 'heal' | 'temp-hp') => run(async () => {
    const r = await post<{ result?: { concentration_dc?: number | null; instant_death?: boolean; dropped_to_zero?: boolean; concentration_lost?: boolean } }>(`${base}/${what}`, { amount: n });
    const res = r?.result;
    const bits = [];
    if (res?.concentration_dc) bits.push(`Concentration save: DC ${res.concentration_dc} (Con)`);
    if (res?.concentration_lost) bits.push('Concentration lost');
    if (res?.instant_death) bits.push('Massive damage: instant death');
    else if (res?.dropped_to_zero) bits.push('Dropped to 0 HP');
    setNote(bits.join(' · '));
    setAmount('');
    return r;
  });
  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5">
        <label className="sr-only" htmlFor={`hp-${base}`}>Amount for {label}</label>
        <input id={`hp-${base}`} className="field w-20" inputMode="numeric" pattern="[0-9]*" placeholder="0" value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))} />
        <button className="btn btn-danger" disabled={!ok || busy} onClick={() => act('damage')}>Damage</button>
        <button className="btn" disabled={!ok || busy} onClick={() => act('heal')}>Heal</button>
        <button className="btn" disabled={!ok || busy} onClick={() => act('temp-hp')}>Temp</button>
      </div>
      {note && <p role="status" className="mt-1 text-sm font-semibold text-warn">{note}</p>}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

export function useConditionNames() {
  return useQuery<{ name: string; desc: string }[]>('/api/srd/conditions').data ?? [];
}

export function ConditionPicker({ c, base }: { c: Creature; base: string }) {
  const all = useConditionNames();
  const [open, setOpen] = useState(false);
  const { run, error } = useMutation();
  const toggle = (name: string) => run(() => post(`${base}/conditions`, c.conditions.includes(name) ? { remove: [name] } : { add: [name] }));
  return (
    <div>
      <div className="flex flex-wrap items-center gap-1">
        {c.kind === 'player' && !!c.downtime_exhaustion && <span className="chip border-warn text-warn">Downtime exhaustion: {c.downtime_exhaustion}{c.downtime_disadvantage ? ' · Disadvantage on ability checks' : ''}</span>}
        {c.conditions.map((x) => (
          <button key={x} className="chip border-warn font-semibold text-warn" onClick={() => toggle(x)} aria-label={`Remove ${x}`}>{x} ✕</button>
        ))}
        <button className="chip" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Done' : '+ Condition'}</button>
      </div>
      {open && (
        <div className="mt-2 flex flex-wrap gap-1">
          {all.map((x) => (
            <button key={x.name} title={x.desc.replace(/\*/g, '')} className={`chip ${c.conditions.includes(x.name) ? 'bg-accent text-accent-ink' : ''}`}
              aria-pressed={c.conditions.includes(x.name)} onClick={() => toggle(x.name)}>{x.name}</button>
          ))}
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

export function ConcentrationControl({ c, base }: { c: Creature; base: string }) {
  const [spell, setSpell] = useState('');
  const { run, error } = useMutation();
  if (c.concentrating_on) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="chip border-accent font-semibold">Concentrating: {c.concentrating_on}</span>
        <button className="btn btn-ghost text-sm" onClick={() => run(() => post(`${base}/concentration`, { spell: null }))}>End</button>
        <ErrorText>{error}</ErrorText>
      </div>
    );
  }
  return (
    <form className="flex flex-wrap items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); if (spell.trim()) void run(() => post(`${base}/concentration`, { spell: spell.trim() })).then(() => setSpell('')); }}>
      <label className="sr-only" htmlFor={`conc-${base}`}>Concentration spell for {c.name}</label>
      <input id={`conc-${base}`} className="field w-40" placeholder="Concentrating on…" value={spell} onChange={(e) => setSpell(e.target.value)} />
      <button className="btn" disabled={!spell.trim()}>Set</button>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

export function StatblockView({ npc }: { npc: Npc }) {
  const sb = useQuery<Statblock>(npc.statblock_key ? `/api/srd/statblocks/${npc.statblock_key}` : null).data;
  return (
    <div className="space-y-2 text-sm">
      <p className="text-ink-soft">
        {sb ? `${sb.size.name} ${sb.type.name.toLowerCase()}, ` : ''}{npc.alignment || 'unaligned'} · CR {npc.challenge_rating}
        {npc.statblock_key && sb && <> · based on the stat block <em>{sb.name}</em></>}
      </p>
      <div className="grid grid-cols-6 gap-1 text-center">
        {ABILITIES.map((a) => (
          <div key={a} className="rounded border border-rule px-0.5 py-1">
            <div className="text-[0.65rem] font-bold uppercase">{a.slice(0, 3)}</div>
            <div>{npc[a]} ({signed(npc.derived.modifiers[a])})</div>
          </div>
        ))}
      </div>
      <p>
        <strong>AC</strong> {npc.armor_class} · <strong>HP</strong> {npc.max_hp} · <strong>Speed</strong> {npc.speed} ft. · <strong>PB</strong> {signed(npc.derived.proficiency_bonus)}
      </p>
      {Object.entries(npc.derived.skills).some(([k]) => npc.skill_proficiencies.includes(k) || npc.skill_expertise.includes(k)) && (
        <p><strong>Skills</strong> {Object.entries(npc.derived.skills)
          .filter(([k]) => npc.skill_proficiencies.includes(k) || npc.skill_expertise.includes(k))
          .map(([k, v]) => `${k.replace(/_/g, ' ')} ${signed(v)}`).join(', ')}</p>
      )}
      <p><strong>Passive Perception</strong> {npc.derived.passive_perception}{npc.derived.spell_save_dc && <> · <strong>Spell save DC</strong> {npc.derived.spell_save_dc}</>}</p>
      {npc.traits.map((t) => <div key={t.name}><strong><em>{t.name}.</em></strong> <Markdown text={t.desc} /></div>)}
      {npc.actions.length > 0 && <h3 className="font-display font-semibold">Actions</h3>}
      {npc.actions.map((a) => <div key={a.name}><strong><em>{a.name}.</em></strong> <Markdown text={a.desc} /></div>)}
    </div>
  );
}
