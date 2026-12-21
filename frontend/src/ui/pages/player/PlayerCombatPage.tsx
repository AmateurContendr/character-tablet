import { post, useMutation, useQuery } from '@/api/client';
import { useState } from 'react';
import type { CombatCard, EncounterHistoryItem, Player, PlayerEncounter } from '@/api/types';
import { CombatPanel, ResourcePips } from '@/ui/components/CombatPanel';
import { EncounterLogView, when } from '@/ui/pages/dm/DmCombatPage';
import { ConcentrationControl, ConditionPicker, HpControls } from '@/ui/components/combat';
import { ErrorText, HpBar, KeyStats, Loading, Section, signed } from '@/ui/components/common';
import { OutOfPlaceMark } from '@/ui/components/initiative';
import { PlayHeader } from '@/ui/components/PageHeader';
import { PlayerTabletop } from '@/ui/pages/player/PlayerTabletop';
import { BATTLE_MAP, useAddonOn } from '@/ui/pages/addons/api';
import { useRole } from '@/ui/role';
import { HereSection, PlayerCombatContext } from '@/ui/pages/player/PlayerSheetPage';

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

/** Ends your own turn (the DM can also move the turn on). */
export function EndTurnButton({ path }: { path: string }) {
  const { run, busy, error } = useMutation();
  return (
    <>
      <button className="btn btn-primary" disabled={busy} onClick={() => run(() => post(path))}>End my turn</button>
      <ErrorText>{error}</ErrorText>
    </>
  );
}

export default function PlayerCombatPage() {
  const { cid, pid } = useRole();
  const base = `/api/campaigns/${cid}/as-player/${pid}`;
  const boardOn = useAddonOn(cid, pid, BATTLE_MAP);
  const q = useQuery<{ me: Player; encounter: PlayerEncounter | null; card: CombatCard | null; history: EncounterHistoryItem[] }>(`${base}/combat`, { pollMs: 4000 });
  if (!q.data) return q.error ? <ErrorText>{q.error}</ErrorText> : <Loading />;
  const { me, encounter, card, history } = q.data;
  const myTurn = encounter?.order.some((o) => o.is_me && o.is_current);
  return (
    <div className="space-y-3">
      <PlayHeader title={me.name} subtitle={`Combat · ${me.class_name} ${me.level}`} location={<HereSection base={base} current />} />
      {myTurn && encounter && (
        <div className="card flex flex-wrap items-center justify-center gap-3 border-2 border-accent p-3" role="status">
          <span className="font-display text-xl font-bold text-accent">It’s your turn!</span>
          <EndTurnButton path={`${base}/encounters/${encounter.id}/end-turn`} />
        </div>
      )}
      {/* Your numbers and moves on the left; the encounter on the right (stacked on phones). */}
      <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]">
        <Section title={encounter ? `Initiative · Round ${encounter.round}` : 'Initiative'} className="lg:col-start-2 lg:row-start-1 lg:self-start">
          {encounter ? (
            <ol className="space-y-1" aria-label="Initiative order">
              {encounter.order.map((o) => (
                <li key={o.participant_id} className={`flex min-h-[44px] flex-wrap items-center justify-between gap-x-2 rounded-lg border px-3 py-1 ${o.is_current ? 'border-2 border-accent bg-paper-2/60 font-bold' : 'border-rule'}`}
                  aria-current={o.is_current ? 'step' : undefined}>
                  <span>
                    {o.is_current && '▶ '}{o.name}<OutOfPlaceMark show={o.out_of_place} />{o.is_me && ' (you)'}
                    <span className="ml-2 text-sm font-normal text-ink-soft">{o.side === 'friendly' ? 'Friendly' : 'Enemy'}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    {o.economy && <ResourcePips economy={o.economy} size={16} />}
                    <span className="text-ink-soft">{o.initiative ?? '—'}</span>
                  </span>
                </li>
              ))}
              {encounter.current_hidden && <li className="rounded-lg border border-dashed border-rule px-3 py-2 text-ink-soft">▶ Someone you can’t see is acting…</li>}
            </ol>
          ) : <p className="text-ink-soft">You’re not in a fight right now.</p>}
        </Section>
        <Section title={card ? 'Your moves' : 'You'} className="lg:col-start-1 lg:row-start-1">
          {card && encounter ? <CombatPanel card={card} base={`${base}/encounters/${encounter.id}`} /> : (
            <>
              <HpBar c={me} />
              <div className="mt-2"><KeyStats c={me} /></div>
            </>
          )}
        </Section>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Section title="Hit points and conditions">
          <HpBar c={me} />
          <div className="mt-3"><HpControls base={base} label={me.name} /></div>
          <div className="mt-3"><ConditionPicker c={me} base={base} /></div>
          <div className="mt-3"><ConcentrationControl c={me} base={base} /></div>
        </Section>
        {boardOn && <Section title="Battle map" className="lg:col-span-2"><PlayerTabletop base={base} /></Section>}
        {!card && <Section title="Attacks">
          {me.attacks.length ? (
            <ul className="divide-y divide-rule">
              {me.attacks.map((a) => (
                <li key={a.name} className="flex flex-wrap justify-between gap-2 py-1.5">
                  <strong>{a.name}</strong>
                  <span>{signed(a.to_hit)} to hit · {a.damage_dice}{a.damage_bonus ? signed(a.damage_bonus) : ''} {a.damage_type}</span>
                  {a.notes && <span className="w-full text-sm text-ink-soft">{a.notes}</span>}
                </li>
              ))}
            </ul>
          ) : <p className="text-ink-soft">No attacks listed.</p>}
          {me.derived.spell_attack_bonus != null && <p className="mt-2">Spell attack {signed(me.derived.spell_attack_bonus)} · Spell save DC {me.derived.spell_save_dc}</p>}
        </Section>}
        <Section title="Spell slots"><SpellSlots p={me} base={base} /></Section>
        <Section title="Encounter history" className="lg:col-span-2">
          {history.length ? (
            <ul className="space-y-2" aria-label="Past encounters">
              {history.map((h) => <PastEncounter key={h.id} h={h} base={base} />)}
            </ul>
          ) : <p className="text-ink-soft">Encounters you’ve fought in are listed here once they end.</p>}
        </Section>
      </div>
      <PlayerCombatContext base={base} cid={cid} />
    </div>
  );
}

function PastEncounter({ h, base }: { h: EncounterHistoryItem; base: string }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-lg border border-rule p-2">
      <button type="button" className="btn btn-ghost w-full justify-start text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="flex flex-col">
          <strong>{h.name}</strong>
          <span className="text-sm font-normal text-ink-soft">{h.ended_at ? `Ended ${when(h.ended_at)}` : 'Ended'} · {h.round} {h.round === 1 ? 'round' : 'rounds'}</span>
        </span>
      </button>
      {open && <EncounterLogView path={`${base}/encounters/${h.id}/events`} />}
    </li>
  );
}
