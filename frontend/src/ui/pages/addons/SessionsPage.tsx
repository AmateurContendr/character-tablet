import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { del, post, put, useQuery, useMutation } from '@/api/client';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { addonBase, CALENDAR, useAddonOn } from './api';

type Attendance = 'unknown' | 'present' | 'absent';
type Session = { id: number; title: string; scheduled: string; status: 'planned' | 'completed' | 'cancelled'; preparation: string; summary: string; attendance: Record<string, Attendance> };
type View = { players: { id: number; name: string }[]; sessions: Session[] };
const blank: Session = { id: 0, title: '', scheduled: '', status: 'planned', preparation: '', summary: '', attendance: {} };

export default function SessionsPage() {
  const params = useParams();
  const pid = params.pid ? Number(params.pid) : null;
  const dm = !pid;
  const calendar = useAddonOn(Number(params.cid), pid, CALENDAR);
  const url = `${addonBase(Number(params.cid), pid)}/addons/sessions`;
  const q = useQuery<View>(url, { pollMs: 15000 });
  const [published, setPublished] = useState<number | null>(null);
  const [edit, setEdit] = useState<Session | null>(null);
  const m = useMutation();
  if (q.error) return <ErrorText>{q.error}</ErrorText>;
  if (!q.data) return <Loading />;
  return <div className="space-y-3">
    <PageHeader title="Session Manager" actions={dm ? <button className="btn btn-primary" onClick={() => setEdit(blank)}>New session</button> : undefined} />
    {edit && <Section title={edit.id ? 'Edit session' : 'Schedule a session'}>
      <form className="space-y-2" onSubmit={e => { e.preventDefault(); const { id, ...body } = edit; void m.run(() => id ? put(`${url}/${id}`, body) : post(url, body)).then(r => { if (r) setEdit(null); }); }}>
        <label className="label block">Title<input className="field" required maxLength={200} value={edit.title} onChange={e => setEdit({ ...edit, title: e.target.value })}/></label>
        <label className="label block">Session date and time (group's local time)<input className="field" type="datetime-local" value={edit.scheduled} onChange={e => setEdit({ ...edit, scheduled: e.target.value })}/></label>
        <label className="label block">Status<select className="field" value={edit.status} onChange={e => setEdit({ ...edit, status: e.target.value as Session['status'] })}><option value="planned">Planned</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></label>
        <label className="label block">Preparation (DM only)<textarea className="field" rows={4} value={edit.preparation} onChange={e => setEdit({ ...edit, preparation: e.target.value })}/></label>
        <label className="label block">Shared session summary<textarea className="field" rows={4} value={edit.summary} onChange={e => setEdit({ ...edit, summary: e.target.value })}/></label>
        <fieldset><legend className="font-semibold">Attendance</legend>
        {q.data.players.map(p => <label key={p.id} className="flex items-center justify-between gap-2 my-1">{p.name}<select className="field w-auto" value={edit.attendance[p.id] ?? 'unknown'} onChange={e => setEdit({ ...edit, attendance: { ...edit.attendance, [p.id]: e.target.value as Attendance } })}><option value="unknown">Not recorded</option><option value="present">Present</option><option value="absent">Absent</option></select></label>)}
        </fieldset>
        <div className="flex gap-2"><button className="btn btn-primary" disabled={m.busy}>Save session</button><button type="button" className="btn" onClick={() => setEdit(null)}>Cancel</button></div>
      </form>
    </Section>}
    <ErrorText>{m.error}</ErrorText>
    <Section title="Sessions">
      {q.data.sessions.length === 0 && <p className="text-ink-soft">No sessions scheduled.</p>}
      <ol className="space-y-2">{q.data.sessions.map(s => <li key={s.id} className="rounded-lg border border-rule p-3">
        <div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-semibold">{s.title}</h3><p className="text-ink-soft text-sm capitalize">{s.scheduled ? s.scheduled.replace('T', ' · ') : 'Unscheduled'} · {s.status}</p></div>
          {dm && <div className="flex gap-1"><button className="btn" onClick={() => setEdit(s)}>Edit</button><button className="btn" onClick={() => { if (confirm(`Delete ${s.title}?`)) void m.run(() => del(`${url}/${s.id}`)); }}>Delete</button></div>}
        </div>
        {s.summary && <p className="whitespace-pre-wrap">{s.summary}</p>}
        {dm && calendar && s.summary && <button className="btn mt-2" disabled={m.busy} onClick={() => void m.run(() => post(`${url}/${s.id}/timeline`)).then(r => { if (r) setPublished(s.id); })}>{published === s.id ? 'Recap added to Timeline' : 'Add recap to Calendar Timeline'}</button>}
        {dm && s.preparation && <p className="text-sm whitespace-pre-wrap"><strong>Preparation (DM only):</strong> {s.preparation}</p>}
        {dm ? <ul className="flex flex-wrap gap-2 mt-2">{q.data!.players.map(p => <li className="chip" key={p.id}>{p.name}: {s.attendance[p.id] ?? 'unknown'}</li>)}</ul> : <p className="text-sm">Attendance: {s.attendance[pid!] ?? 'unknown'}</p>}
      </li>)}</ol>
    </Section>
  </div>;
}
