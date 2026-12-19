import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { del, post, put, useMutation, useQuery } from '@/api/client';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';

type Quest = { id: number; title: string; description: string; status: 'active' | 'completed' | 'failed'; hidden?: boolean; objectives: { text: string; done: boolean }[] };
const blank: Quest = { id: 0, title: '', description: '', status: 'active', hidden: false, objectives: [] };

export default function QuestsPage() {
  const { cid } = useParams();
  return <div className="space-y-3"><PageHeader title="Quest Journal" /><QuestJournal base={`/api/campaigns/${cid}`} dm /></div>;
}

export function QuestJournal({ base, dm = false }: { base: string; dm?: boolean }) {
  const url = `${base}/quests`;
  const q = useQuery<Quest[]>(url, { pollMs: 15000 });
  const [editing, setEditing] = useState<Quest | null>(null);
  const [filter, setFilter] = useState('all');
  const m = useMutation();
  if (q.error) return <ErrorText>{q.error}</ErrorText>;
  if (!q.data) return <Loading />;
  const save = () => {
    if (!editing) return;
    const { id, ...body } = editing;
    void m.run(() => id ? put(`${url}/${id}`, body) : post(url, body)).then(r => { if (r) setEditing(null); });
  };
  return <Section title="Quests" actions={dm ? <button className="btn btn-primary" onClick={() => setEditing(blank)}>New quest</button> : undefined}>
    <label className="label block mb-2">Status <select className="field w-auto" value={filter} onChange={e => setFilter(e.target.value)}>
      <option value="all">All</option><option value="active">Active</option><option value="completed">Completed</option><option value="failed">Failed</option>
    </select></label>
    {editing && <form className="space-y-2 rounded-lg border border-rule p-3 mb-3" onSubmit={e => { e.preventDefault(); save(); }}>
      <label className="label block">Quest title<input className="field" required maxLength={200} value={editing.title} onChange={e => setEditing({ ...editing, title: e.target.value })} /></label>
      <label className="label block">Description<textarea className="field" rows={3} value={editing.description} onChange={e => setEditing({ ...editing, description: e.target.value })} /></label>
      <label className="label block">Status<select className="field" value={editing.status} onChange={e => setEditing({ ...editing, status: e.target.value as Quest['status'] })}><option value="active">Active</option><option value="completed">Completed</option><option value="failed">Failed</option></select></label>
      <fieldset className="space-y-1"><legend className="font-semibold">Objectives</legend>
        {editing.objectives.map((o, i) => <div key={i} className="flex items-center gap-2">
          <input aria-label={`Objective ${i + 1} complete`} type="checkbox" checked={o.done} onChange={e => setEditing({ ...editing, objectives: editing.objectives.map((x,j) => j===i ? { ...x, done: e.target.checked } : x) })} />
          <input aria-label={`Objective ${i + 1}`} className="field flex-1 min-w-0" required maxLength={300} value={o.text} onChange={e => setEditing({ ...editing, objectives: editing.objectives.map((x,j) => j===i ? { ...x, text: e.target.value } : x) })} />
          <button type="button" className="btn" aria-label={`Remove objective ${i+1}`} onClick={() => setEditing({ ...editing, objectives: editing.objectives.filter((_,j) => j!==i) })}>Remove</button>
        </div>)}
        <button type="button" className="btn" onClick={() => setEditing({ ...editing, objectives: [...editing.objectives, { text: '', done: false }] })}>Add objective</button>
      </fieldset>
      <label className="flex min-h-[44px] items-center gap-2"><input type="checkbox" checked={!!editing.hidden} onChange={e => setEditing({ ...editing, hidden: e.target.checked })} /> Hide from players</label>
      <div className="flex gap-2"><button className="btn btn-primary" disabled={m.busy}>Save quest</button><button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button></div>
    </form>}
    <ErrorText>{m.error}</ErrorText>
    <ul className="space-y-2">
      {q.data.filter(x => filter === 'all' || x.status === filter).map(x => <li key={x.id} className="rounded-lg border border-rule p-3">
        <div className="flex items-start justify-between gap-2"><div><h3 className="font-semibold">{x.title}</h3><p className="text-ink-soft text-sm capitalize">{x.status}{x.hidden ? ' · Hidden from players' : ''}</p></div>
          {dm && <div className="flex flex-wrap gap-1"><button className="btn" onClick={() => setEditing(x)}>Edit</button><button className="btn" disabled={m.busy} onClick={() => { if (confirm(`Delete ${x.title}?`)) void m.run(() => del(`${url}/${x.id}`)); }}>Delete</button></div>}
        </div>
        <p className="whitespace-pre-wrap">{x.description}</p>
        <ul className="mt-2 space-y-1">{x.objectives.map((o,i) => <li key={i} className={o.done ? 'line-through text-ink-soft' : ''}>{o.done ? '✓' : '○'} {o.text}</li>)}</ul>
      </li>)}
    </ul>
    {!q.data.filter(x => filter === 'all' || x.status === filter).length && <p className="text-ink-soft">No quests in this view.</p>}
  </Section>;
}
