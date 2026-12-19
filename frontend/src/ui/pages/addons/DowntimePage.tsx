import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { post, put, useMutation, useQuery } from '@/api/client';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { addonBase } from './api';

type Plan = { player_id: number; day: number; action: string; bonus: string; overtime: string; note: string; exhaustion_after: number | null };
type Person = { id: number; name: string; exhaustion: number; disadvantage: boolean };
type Period = { id: number; days: number; completed: number; ended: boolean };
type View = { period: Period | null; today: { label: string } | null; work: string[]; bonus: string[]; overtime: string[]; players: Person[]; plans: Plan[] };

function PlanForm({ base, player, period, view, dm }: { base: string; player: Person; period: Period; view: View; dm: boolean }) {
  const existing = view.plans.find(p => p.day === period.completed + 1 && p.player_id === player.id);
  const [form, setForm] = useState({ action: existing?.action ?? '', bonus: existing?.bonus ?? '', overtime: existing?.overtime ?? '', note: existing?.note ?? '' });
  const m = useMutation();
  const [saved, setSaved] = useState(!!existing);
  const change = (key: keyof typeof form, value: string) => { setForm({ ...form, [key]: value }); setSaved(false); };
  return <form className="space-y-2 rounded-lg border border-rule p-3" onSubmit={e => { e.preventDefault(); void m.run(() => put(dm ? `${base}/plans/${player.id}` : `${base}/plan`, { ...form, period_id: period.id, day: period.completed + 1 })).then(r => { if (r) setSaved(true); }); }}>
    <div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">{player.name}</h3><span className={player.exhaustion ? 'text-warn font-semibold' : 'text-ink-soft'}>Exhaustion: {player.exhaustion}{player.disadvantage ? ' · Disadvantage on ability checks' : ''}</span></div>
    <label className="label block">Daily action · 8 hours<select required className="field" value={form.action} onChange={e => change('action', e.target.value)}><option value="">Choose work or relax</option>{view.work.map(a => <option key={a}>{a}</option>)}</select></label>
    <label className="label block">Bonus daily action<select className="field" value={form.bonus} onChange={e => change('bonus', e.target.value)}><option value="">None</option>{view.bonus.map(a => <option key={a}>{a}</option>)}</select></label>
    <label className="label block">Additional work · +3 exhaustion<select className="field" value={form.overtime} onChange={e => change('overtime', e.target.value)}><option value="">None</option>{view.overtime.map(a => <option key={a}>{a}</option>)}</select></label>
    <label className="label block">Activity details<textarea className="field" rows={2} maxLength={2000} value={form.note} onChange={e => change('note', e.target.value)} /></label>
    <p className="text-sm text-ink-soft">Required long rest at the end of the day · −1 exhaustion</p>
    <button className="btn btn-primary" disabled={m.busy || !form.action || saved}>{saved ? 'Plan saved' : 'Save daily plan'}</button>
    <ErrorText>{m.error}</ErrorText>
  </form>;
}

export default function DowntimePage() {
  const params = useParams();
  const pid = params.pid ? Number(params.pid) : null;
  const dm = !pid;
  const base = `${addonBase(Number(params.cid), pid)}/addons/downtime`;
  const q = useQuery<View>(base, { pollMs: 5000 });
  const [days, setDays] = useState(10);
  const m = useMutation();
  if (q.error) return <ErrorText>{q.error}</ErrorText>;
  if (!q.data) return <Loading />;
  const v = q.data, p = v.period;
  const active = p && !p.ended;
  const day = p ? p.completed + 1 : 1;
  return <div className="space-y-3">
    <PageHeader title="Downtime Manager" subtitle={v.today?.label} />
    <Section title="Downtime">
      <p className="text-sm text-ink-soft">User-created rules: Relax removes 3 exhaustion. Additional work adds 3. Sleep removes 1. Exhaustion remains after downtime ends.</p>
      {p && <p className="font-semibold mt-2">{p.completed} of {p.days} days completed{p.ended ? ' · Ended' : ` · Day ${day}`}</p>}
      {!active && dm && <form className="flex flex-wrap items-end gap-2 mt-2" onSubmit={e => { e.preventDefault(); void m.run(() => post(`${base}/start`, { days })); }}>
        <label className="label">Number of days<input className="field w-28" type="number" min={1} max={365} value={days} onChange={e => setDays(Number(e.target.value))} /></label>
        <button className="btn btn-primary" disabled={m.busy}>Start downtime</button>
      </form>}
      {!active && !dm && <p>There is no active downtime.</p>}
      {active && dm && <div className="flex flex-wrap gap-2 mt-2">
        <button className="btn btn-primary" disabled={m.busy || !v.players.every(c => v.plans.some(x => x.day === day && x.player_id === c.id))} onClick={() => void m.run(() => post(`${base}/advance`, { period_id: p.id, day }))}>Complete day and long rest</button>
        <button className="btn" disabled={m.busy} onClick={() => { if (confirm('End downtime? Existing exhaustion remains.')) void m.run(() => post(`${base}/end`, { period_id: p.id, day })); }}>End early</button>
      </div>}
      <ErrorText>{m.error}</ErrorText>
    </Section>
    {active && <Section title={`Day ${day} plans`}><div className="grid gap-3 md:grid-cols-2">{v.players.map(c => <PlanForm key={`${p.id}-${day}-${c.id}`} base={base} player={c} period={p} view={v} dm={dm} />)}</div></Section>}
    <Section title="Current exhaustion"><ul className="space-y-1">{v.players.map(c => <li key={c.id}>{c.name}: {c.exhaustion}{c.disadvantage ? ' · Disadvantage on ability checks' : ''}</li>)}</ul></Section>
    {v.plans.some(x => x.exhaustion_after !== null) && <Section title="Day log"><ol className="space-y-2">{v.plans.filter(x => x.exhaustion_after !== null).map(x => <li key={`${x.day}-${x.player_id}`} className="rounded-lg border border-rule p-2"><strong>Day {x.day} · {v.players.find(c => c.id === x.player_id)?.name ?? 'Former character'}</strong><p>{[x.action, x.bonus, x.overtime ? `Overtime: ${x.overtime}` : '', 'Long rest'].filter(Boolean).join(' · ')}</p><p>{x.note}</p><small>Exhaustion after sleep: {x.exhaustion_after}</small></li>)}</ol></Section>}
  </div>;
}
