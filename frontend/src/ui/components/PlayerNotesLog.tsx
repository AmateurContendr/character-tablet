import { useState } from 'react';
import { post, useMutation } from '@/api/client';
import type { PlayerNoteEntry } from '@/api/types';
import { ErrorText } from './common';
import { Markdown } from './Markdown';

const LABELS: Record<PlayerNoteEntry['kind'], string> = {
  player_note: 'Player note', dm_note: 'DM note', player_change: 'Player change', message: 'Message',
};
const DATE = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: '2-digit', day: '2-digit', year: 'numeric' });
const TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: '2-digit', minute: '2-digit', hour12: true, timeZoneName: 'short' });

function utcDate(value: string) {
  return new Date(/(?:Z|[+-]\d\d:\d\d)$/i.test(value) ? value : value + 'Z');
}

/** One date heading per Central calendar date; legacy notes have no invented timestamp. */
export function PlayerNotesLog({ entries }: { entries: PlayerNoteEntry[] }) {
  const days = new Map<string, PlayerNoteEntry[]>();
  for (const entry of entries) {
    const day = entry.created_at ? DATE.format(utcDate(entry.created_at)) : 'Undated';
    days.set(day, [...(days.get(day) ?? []), entry]);
  }
  if (!entries.length) return <p className="text-ink-soft">No notes yet.</p>;
  return <div className="space-y-4" aria-label="Player notes log">
    {[...days].map(([day, notes]) => <section key={day} className="space-y-2">
      <h3 className="border-b border-rule pb-1 font-display font-bold">{day}</h3>
      {notes.map((note, index) => <article key={note.id ?? `legacy-${index}`} className="rounded-lg border border-rule p-3">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h4 className="font-semibold">{LABELS[note.kind]}</h4>
          {note.created_at && <time className="text-sm text-ink-soft" dateTime={note.created_at}>{TIME.format(utcDate(note.created_at)).toLowerCase()}</time>}
        </div>
        <Markdown className="mt-1" text={note.body} />
      </article>)}
    </section>)}
  </div>;
}

export function AddPlayerNote({ endpoint, dm = false }: { endpoint: string; dm?: boolean }) {
  const [kind, setKind] = useState<'player_note' | 'dm_note' | 'message'>(dm ? 'dm_note' : 'player_note');
  const [body, setBody] = useState('');
  const m = useMutation();
  return <form className="space-y-2 mt-3" onSubmit={async e => {
    e.preventDefault();
    const result = await m.run(() => post<PlayerNoteEntry[]>(endpoint, { kind, body }));
    if (result) setBody('');
  }}>
    <label className="label block">Note type<select className="field mt-1" value={kind} onChange={e => setKind(e.target.value as typeof kind)}>
      {dm ? <option value="dm_note">DM note (private)</option> : <option value="player_note">Player note</option>}
      <option value="message">Message {dm ? 'to player' : 'to DM'}</option>
    </select></label>
    <label className="label block">Note body<textarea className="field mt-1" rows={4} required value={body} onChange={e => setBody(e.target.value)} /></label>
    <button className="btn btn-primary" disabled={m.busy || !body.trim()}>{kind === 'message' ? 'Send message' : 'Add note'}</button>
    <ErrorText>{m.error}</ErrorText>
  </form>;
}
