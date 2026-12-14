import { useState } from 'react';
import { patch, put, useMutation, useQuery } from '@/api/client';
import type { Currency, NpcPublic, PlayerSheet } from '@/api/types';
import { ABILITIES } from '@/api/types';
import { ContainerView, ErrorText, Loading, Section, Stat, Tabs, TextArea, TransactionList, formatCoins, signed } from '@/ui/components/common';
import { useSkills } from '@/ui/components/editors';
import { Markdown } from '@/ui/components/Markdown';
import { PageHeader } from '@/ui/components/PageHeader';
import { useRole } from '@/ui/role';

type Tab = 'sheet' | 'wallet' | 'inventory' | 'npcs';

export default function PlayerSheetPage() {
  const { cid, pid } = useRole();
  const base = `/api/campaigns/${cid}/as-player/${pid}`;
  const q = useQuery<PlayerSheet>(`${base}/sheet`);
  const currencies = useQuery<Currency[]>(`/api/campaigns/${cid}/currencies`).data;
  const [tab, setTab] = useState<Tab>('sheet');
  if (!q.data) return q.error ? <ErrorText>{q.error}</ErrorText> : <Loading />;
  const p = q.data;
  return (
    <div>
      <PageHeader title={p.name} subtitle={[p.race, p.class_name && `${p.class_name} ${p.level}`, p.subclass, p.background].filter(Boolean).join(' · ')} />
      <Tabs label="Character sections" value={tab} onChange={setTab} tabs={[
        { id: 'sheet', label: 'Sheet' }, { id: 'wallet', label: 'Wallet' }, { id: 'inventory', label: 'Inventory' }, { id: 'npcs', label: 'People met' },
      ]} />
      {tab === 'sheet' && <SheetTab p={p} base={base} />}
      {tab === 'wallet' && (
        <div className="space-y-3">
          <Section title="Wallet"><p className="text-xl font-bold">{formatCoins(p.wallet, currencies)}</p></Section>
          <Section title="Transaction history"><TransactionList items={p.transactions} /></Section>
        </div>
      )}
      {tab === 'inventory' && (
        <div className="space-y-3">
          <Section title="Inventory"><ContainerView c={p.inventory} currencies={currencies} /></Section>
          {p.other_containers.map((c) => <Section key={c.id} title={c.name}><ContainerView c={c} currencies={currencies} /></Section>)}
        </div>
      )}
      {tab === 'npcs' && <NpcsMet base={base} />}
    </div>
  );
}

function SheetTab({ p, base }: { p: PlayerSheet; base: string }) {
  const skills = useSkills();
  const { run, error } = useMutation();
  const d = p.derived;
  const features = [...(p.class_features ?? []), ...p.features];
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Section title="Abilities">
        <div className="grid grid-cols-3 gap-1.5 md:grid-cols-6">
          {ABILITIES.map((a) => (
            <div key={a} className="rounded-lg border border-rule p-1.5 text-center">
              <div className="text-[0.7rem] font-bold uppercase">{a.slice(0, 3)}</div>
              <div className="text-xl font-bold">{signed(d.modifiers[a])}</div>
              <div className="text-sm text-ink-soft">{p[a]}</div>
            </div>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          <Stat label="AC" value={p.armor_class} />
          <Stat label="HP" value={`${p.current_hp}/${p.max_hp}`} />
          <Stat label="Speed" value={p.speed} />
          <Stat label="Prof." value={signed(d.proficiency_bonus)} />
          <Stat label="Pass. Perc." value={d.passive_perception} />
          <Stat label="Pass. Ins." value={d.passive_insight} />
          <Stat label="Pass. Inv." value={d.passive_investigation} />
          <Stat label="Spell DC" value={d.spell_save_dc ?? '—'} />
        </div>
        <p className="mt-2 text-xs text-ink-soft">All numbers are computed from your scores, level and proficiencies.</p>
      </Section>
      <Section title="Saving throws & skills">
        <ul className="grid grid-cols-2 gap-x-3 text-sm">
          {ABILITIES.map((a) => (
            <li key={a} className="flex justify-between py-0.5"><span>{p.save_proficiencies.includes(a) ? '● ' : '○ '}{a[0]!.toUpperCase() + a.slice(1)} save</span><strong>{signed(d.saves[a])}</strong></li>
          ))}
        </ul>
        <ul className="mt-2 grid grid-cols-1 gap-x-3 border-t border-rule pt-2 text-sm sm:grid-cols-2">
          {skills.map((s) => (
            <li key={s.key} className="flex justify-between py-0.5">
              <span>{p.skill_expertise.includes(s.key) ? '◆ ' : p.skill_proficiencies.includes(s.key) ? '● ' : '○ '}{s.name} <span className="text-ink-soft">({s.ability.slice(0, 3)})</span></span>
              <strong>{signed(d.skills[s.key])}</strong>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Spells">
        {p.spells.length ? (
          <ul className="divide-y divide-rule">
            {[...p.spells].sort((a, b) => a.level - b.level).map((s) => (
              <li key={s.name} className="flex justify-between py-1"><span>{s.name}{s.concentration && <span className="ml-1 text-xs text-ink-soft">(C)</span>}</span><span className="text-ink-soft">{s.level === 0 ? 'Cantrip' : `Level ${s.level}`}</span></li>
            ))}
          </ul>
        ) : <p className="text-ink-soft">No spells.</p>}
      </Section>
      <Section title="Proficiencies">
        <p>{p.proficiencies.join(', ') || '—'}</p>
      </Section>
      <Section title="Features" className="lg:col-span-2">
        {features.length ? features.map((f) => (
          <details key={`${f.source}-${f.name}`} className="border-t border-rule first:border-0">
            <summary className="flex min-h-[44px] cursor-pointer items-center justify-between gap-2 font-semibold">
              <span>{f.name}</span><span className="text-sm font-normal text-ink-soft">{f.level ? `Level ${f.level} · ` : ''}{f.source === 'custom' ? 'User-created' : f.source}</span>
            </summary>
            <Markdown text={f.desc} className="pb-2 text-sm" />
          </details>
        )) : <p className="text-ink-soft">No features.</p>}
      </Section>
      <Section title="Backstory"><TextArea label="Backstory" value={p.backstory} rows={5} onSave={(v) => run(() => patch(`${base}/sheet`, { backstory: v }))} /></Section>
      <Section title="Notes"><TextArea label="Personal notes" value={p.notes} rows={5} onSave={(v) => run(() => patch(`${base}/sheet`, { notes: v }))} /><ErrorText>{error}</ErrorText></Section>
    </div>
  );
}

function NpcsMet({ base }: { base: string }) {
  const npcs = useQuery<NpcPublic[]>(`${base}/npcs`).data;
  const { run } = useMutation();
  if (!npcs) return <Loading />;
  if (!npcs.length) return <p className="text-ink-soft">You haven’t met anyone yet.</p>;
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {npcs.map((n) => (
        <li key={n.id} className="card p-3">
          <h3 className="font-display text-lg font-semibold">{n.name}</h3>
          <p className="text-sm text-ink-soft">{[n.race, n.gender, n.faction, n.location_name].filter(Boolean).join(' · ')}</p>
          {n.appearance && <p className="mt-1">{n.appearance}</p>}
          <div className="mt-2"><TextArea label="My notes" rows={3} value={n.my_note ?? ''} onSave={(v) => run(() => put(`${base}/npcs/${n.id}/note`, { text: v }))} /></div>
        </li>
      ))}
    </ul>
  );
}
