import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { del, patch, post, put, useMutation, useQuery } from '@/api/client';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { addonBase, SENDING, type SendingMessage, type SendingStone, type SendingView, type StonePlace } from './api';

/** Where a stone can be, in the order the link list shows them. */
const GROUPS: { kinds: StonePlace['kind'][]; title: string }[] = [
  { kinds: ['player'], title: 'Player inventories' },
  { kinds: ['location'], title: 'Locations' },
  { kinds: ['container', 'npc', 'nowhere'], title: 'Containers and others' },
  { kinds: ['vault'], title: 'DM Vault' },
];

/**
 * The Sending stones add-on. The server decides everything: which stones may send today, the word limit (the SRD
 * Sending spell's) and who is told. DM: make and link stones, see every message, send with stones no player carries,
 * and press Dawn. Players: their own stones, a name and description for each, sending, and their own messages.
 */
export default function SendingStonesPage() {
  const params = useParams();
  const cid = Number(params.cid);
  const pid = params.pid ? Number(params.pid) : null;
  const dm = !pid;
  const base = `${addonBase(cid, pid)}/addons/${SENDING}`;
  const { data, error } = useQuery<SendingView>(base, { pollMs: 30000 });
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  const subtitle = data.today ? `Today: ${data.today} · stones reset at dawn` : 'Stones reset at dawn';
  return (
    <div className="space-y-3">
      <PageHeader title={data.title} subtitle={subtitle} actions={dm ? <DawnButton base={base} calendar={!!data.calendar} /> : undefined} />
      {dm && <AddStones base={base} />}
      <Section title={dm ? 'Sending stones' : 'Your sending stones'}>
        {data.stones.length ? (
          <ul className="space-y-2" aria-label="Sending stones">
            {data.stones.map((s) => <StoneRow key={s.id} s={s} all={data.stones} base={base} dm={dm} limit={data.word_limit} />)}
          </ul>
        ) : <p className="text-ink-soft">{dm ? 'No sending stones yet.' : 'You aren\'t carrying a sending stone.'}</p>}
      </Section>
      <Section title="Messages">
        {data.messages.length ? (
          <ol className="space-y-2" aria-label="Messages">{data.messages.map((m) => <MessageRow key={m.id} m={m} dm={dm} />)}</ol>
        ) : <p className="text-ink-soft">No messages yet.</p>}
      </Section>
    </div>
  );
}

function DawnButton({ base, calendar }: { base: string; calendar: boolean }) {
  const { run, busy, error } = useMutation();
  const [asked, setAsked] = useState(false);
  if (!asked) return <button className="btn" onClick={() => setAsked(true)}>Dawn</button>;
  return (
    <div role="group" aria-label="Dawn" className="flex flex-wrap items-center gap-2">
      <span className="text-sm">{calendar ? 'Reset every stone now? (Moving the calendar on also does this.)' : 'Reset every stone now?'}</span>
      <button className="btn btn-primary" disabled={busy} onClick={() => void run(() => post(`${base}/dawn`)).then(() => setAsked(false))}>Reset stones</button>
      <button className="btn btn-ghost" onClick={() => setAsked(false)}>Cancel</button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

function AddStones({ base }: { base: string }) {
  const pair = useMutation();
  const mark = useMutation();
  const [q, setQ] = useState('');
  const [search, setSearch] = useState<string | null>(null);
  const found = useQuery<{ id: number; name: string; place: StonePlace }[]>(search === null ? null : `${base}/items?q=${encodeURIComponent(search)}`);
  return (
    <Section title="Add stones">
      <div className="flex flex-wrap items-end gap-2">
        <button className="btn btn-primary" disabled={pair.busy} onClick={() => void pair.run(() => post(`${base}/pair`, {}))}>Add a linked pair to the Vault</button>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(q); }}>
          <div>
            <label className="label block" htmlFor="stone-search">Make an item a stone</label>
            <input id="stone-search" className="field mt-1" placeholder="Item name" value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />
          </div>
          <button className="btn">Find items</button>
        </form>
      </div>
      <ErrorText>{pair.error || mark.error}</ErrorText>
      {search !== null && (found.data ? (
        found.data.length ? (
          <ul className="mt-2 divide-y divide-rule" aria-label="Items found">
            {found.data.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-2 py-1">
                <span className="flex-1">{i.name} <span className="text-sm text-ink-soft">· {i.place.label}</span></span>
                <button className="btn" disabled={mark.busy} onClick={() => void mark.run(() => post(base, { item_id: i.id })).then(() => setSearch(null))}>Make a sending stone</button>
              </li>
            ))}
          </ul>
        ) : <p className="mt-2 text-ink-soft">No single items match. A stone must be one item, not a stack.</p>
      ) : <Loading />)}
    </Section>
  );
}

function status(s: SendingStone): string {
  if (!s.linked) return 'Not linked';
  if (s.free_reply) return 'Can send one free reply';
  if (s.used_today) return 'Used today';
  return 'Ready';
}

function StoneRow({ s, all, base, dm, limit }: { s: SendingStone; all: SendingStone[]; base: string; dm: boolean; limit: number }) {
  const { run, busy, error } = useMutation();
  const [editing, setEditing] = useState(false);
  const [linking, setLinking] = useState(false);
  const [writing, setWriting] = useState(false);
  const [form, setForm] = useState({ label: s.label, note: s.note });
  const playerHeld = s.place?.kind === 'player';
  const canWrite = s.can_send && (!dm || !playerHeld);
  return (
    <li className="rounded-lg border border-rule p-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex-1">
          <strong>{s.name}</strong>{s.label && s.label !== s.item_name && <span className="text-sm text-ink-soft"> · {s.item_name}</span>}
          <p className="text-sm text-ink-soft">{status(s)}{dm && s.place && ` · ${s.place.label}`}</p>
          {dm && <p className="text-sm">{s.partner ? `Linked to ${s.partner.name}${s.partner.place ? ` (${s.partner.place.label})` : ''}` : 'Not linked to another stone'}</p>}
          {s.note && <p className="text-sm">{s.note}</p>}
        </div>
        {canWrite && <button className="btn btn-primary" onClick={() => setWriting(!writing)} aria-expanded={writing}>{s.free_reply ? 'Send a reply' : 'Send message'}</button>}
        <button className="btn" onClick={() => setEditing(!editing)} aria-expanded={editing} aria-label={`Name and describe ${s.name}`}>Edit</button>
        {dm && (s.linked
          ? <button className="btn" disabled={busy} onClick={() => void run(() => del(`${base}/${s.id}/link`))}>Unlink</button>
          : <button className="btn" onClick={() => setLinking(!linking)} aria-expanded={linking}>Link</button>)}
      </div>
      {writing && <Compose base={base} s={s} limit={limit} done={() => setWriting(false)} />}
      {editing && (
        <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); void run(() => patch(`${base}/${s.id}`, form)).then(() => setEditing(false)); }}>
          <div>
            <label className="label block" htmlFor={`stone-name-${s.id}`}>Name</label>
            <input id={`stone-name-${s.id}`} className="field mt-1" maxLength={120} placeholder={s.item_name} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
          </div>
          <div>
            <label className="label block" htmlFor={`stone-note-${s.id}`}>Description</label>
            <textarea id={`stone-note-${s.id}`} className="field mt-1 w-full" rows={2} maxLength={1000} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" disabled={busy}>Save</button>
            {dm && <button type="button" className="btn" disabled={busy} onClick={() => void run(() => patch(`${base}/${s.id}`, { used_today: !s.used_today }))}>{s.used_today ? 'Give back today\'s use' : 'Mark used today'}</button>}
            {dm && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void run(() => del(`${base}/${s.id}`))}>No longer a sending stone</button>}
          </div>
        </form>
      )}
      {linking && dm && <LinkPicker s={s} all={all} base={base} done={() => setLinking(false)} />}
      <ErrorText>{error}</ErrorText>
    </li>
  );
}

function Compose({ base, s, limit, done }: { base: string; s: SendingStone; limit: number; done: () => void }) {
  const { run, busy, error } = useMutation();
  const [text, setText] = useState('');
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const id = `stone-msg-${s.id}`;
  return (
    <form className="mt-2 space-y-1" onSubmit={(e) => { e.preventDefault(); void run(() => post(`${base}/${s.id}/send`, { text })).then((r) => { if (r) done(); }); }}>
      <label className="label block" htmlFor={id}>{s.free_reply ? 'Your reply' : 'Your message'} ({limit} words or fewer)</label>
      <textarea id={id} className="field w-full" rows={2} maxLength={400} value={text} onChange={(e) => setText(e.target.value)} aria-describedby={`${id}-count`} />
      <p id={`${id}-count`} className={`text-sm ${words > limit ? 'font-semibold text-bad' : 'text-ink-soft'}`} aria-live="polite">{words} of {limit} words</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={busy || !words || words > limit}>Send</button>
        <button type="button" className="btn btn-ghost" onClick={done}>Cancel</button>
      </div>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

function LinkPicker({ s, all, base, done }: { s: SendingStone; all: SendingStone[]; base: string; done: () => void }) {
  const { run, busy, error } = useMutation();
  const free = all.filter((o) => o.id !== s.id && !o.linked);
  return (
    <div className="mt-2 rounded-lg border border-rule p-2">
      <p className="text-sm font-semibold">Link {s.name} to:</p>
      {!free.length && <p className="text-sm text-ink-soft">Every other stone is linked already. Add a stone or unlink one first.</p>}
      {GROUPS.map((g) => {
        const rows = free.filter((o) => o.place && g.kinds.includes(o.place.kind));
        if (!rows.length) return null;
        return (
          <div key={g.title} className="mt-2">
            <h4 className="text-sm text-ink-soft">{g.title}</h4>
            <ul className="divide-y divide-rule" aria-label={g.title}>
              {rows.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center gap-2 py-1">
                  <span className="flex-1">{o.name} <span className="text-sm text-ink-soft">· {o.place?.label}</span></span>
                  <button className="btn" disabled={busy} onClick={() => void run(() => put(`${base}/${s.id}/link`, { partner_id: o.id })).then((r) => { if (r) done(); })}>Link</button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <button className="btn btn-ghost mt-2" onClick={done}>Cancel</button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

function MessageRow({ m, dm }: { m: SendingMessage; dm: boolean }) {
  const head = dm
    ? `${m.from_name} → ${m.to_name}`
    : `${m.direction === 'sent' ? 'Sent from' : 'Received on'} ${m.stone}`;
  return (
    <li className="rounded-lg border border-rule p-2">
      <p className="text-sm text-ink-soft">{head}{m.reply && ' · reply'}{m.when && ` · ${m.when}`}</p>
      <p>“{m.text}”</p>
    </li>
  );
}
