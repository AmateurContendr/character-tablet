import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { post, useMutation, useQuery } from '@/api/client';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';

type Roll = { rolls: number[]; modifier: number; total: number };
export default function DiceRollerPage() {
  const { cid } = useParams();
  const url = `/api/campaigns/${cid}/addons/dice-roller`;
  const q = useQuery(url);
  const m = useMutation();
  const [count, setCount] = useState(1);
  const [sides, setSides] = useState(20);
  const [modifier, setModifier] = useState(0);
  const [history, setHistory] = useState<Roll[]>([]);
  if (q.error) return <ErrorText>{q.error}</ErrorText>;
  if (!q.data) return <Loading />;
  return <div className="space-y-3">
    <PageHeader title="Dice Roller" subtitle="Optional DM world-management rolls" />
    <Section title="Roll dice">
      <form className="flex flex-wrap gap-2 items-end" onSubmit={e => { e.preventDefault(); void m.run(() => post<Roll>(`${url}/roll`, { count, sides, modifier })).then(r => { if (r) setHistory(h => [r, ...h].slice(0, 20)); }); }}>
        <label className="label">Dice count<input className="field w-24" type="number" min={1} max={100} value={count} onChange={e => setCount(Number(e.target.value))}/></label>
        <label className="label">Sides<input className="field w-24" type="number" min={2} max={1000} value={sides} onChange={e => setSides(Number(e.target.value))}/></label>
        <label className="label">Modifier<input className="field w-24" type="number" min={-10000} max={10000} value={modifier} onChange={e => setModifier(Number(e.target.value))}/></label>
        <button className="btn btn-primary" disabled={m.busy}>Roll</button>
      </form>
      <ErrorText>{m.error}</ErrorText>
    </Section>
    <Section title="Roll results"><ol aria-live="polite" className="space-y-2">{history.map((r,i) => <li className="rounded-lg border border-rule p-3" key={i}><strong className="text-xl">{r.total}</strong><p className="text-sm">Dice: {r.rolls.join(', ')} · Modifier: {r.modifier}</p></li>)}</ol>{!history.length && <p className="text-ink-soft">No rolls yet.</p>}</Section>
  </div>;
}
