import { type ReactNode, useId, useState } from 'react';
import { del, patch, post, put, useMutation, useQuery } from '@/api/client';
import type { LoreBackground, LoreDoc, LoreFont, Player } from '@/api/types';
import { BottomSheet } from './BottomSheet';
import { ErrorText, Loading, Section } from './common';

export const LORE_FONTS: { id: LoreFont; label: string }[] = [
  { id: 'garamond', label: 'Book (Garamond)' },
  { id: 'caveat', label: 'Quick hand (Caveat)' },
  { id: 'dancing', label: 'Elegant script (Dancing Script)' },
  { id: 'homemade', label: 'Scrawl (Homemade Apple)' },
  { id: 'kalam', label: 'Notebook (Kalam)' },
  { id: 'patrick', label: 'Neat print (Patrick Hand)' },
  { id: 'fell', label: 'Old print (IM Fell English)' },
];

export const LORE_BACKGROUNDS: { id: LoreBackground; label: string }[] = [
  { id: 'parchment', label: 'Parchment' },
  { id: 'paper', label: 'Paper' },
  { id: 'stone', label: 'Stone' },
  { id: 'wood', label: 'Wood' },
  { id: 'leather', label: 'Leather' },
  { id: 'night', label: 'Night sky' },
];

type Draft = Pick<LoreDoc, 'title' | 'description' | 'body' | 'font' | 'background'>;
const EMPTY: Draft = { title: '', description: '', body: '', font: 'garamond', background: 'parchment' };

/** One lore document as it looks to the reader: its font on its background. */
export function LorePage({ doc }: { doc: Draft }) {
  return (
    <article aria-label={doc.title || 'Lore document'} className={`lore-page lore-font-${doc.font} lore-bg-${doc.background}`}>
      <h3 className="text-[1.4em] font-semibold leading-tight">{doc.title || 'Untitled'}</h3>
      {doc.description && <p className="mt-1 italic opacity-90">{doc.description}</p>}
      <div className="mt-3 whitespace-pre-wrap break-words">{doc.body}</div>
    </article>
  );
}

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div><label className="label" htmlFor={id}>{label}</label><div className="mt-1">{children(id)}</div></div>;
}

/** Create or edit a lore document, with a live preview. */
function LoreEditor({ cid, doc, onDone }: { cid: number; doc?: LoreDoc; onDone: () => void }) {
  const [d, setD] = useState<Draft>(doc ? { title: doc.title, description: doc.description, body: doc.body, font: doc.font, background: doc.background } : EMPTY);
  const m = useMutation();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const save = async () => {
    const out = await m.run(() => doc ? patch(`/api/campaigns/${cid}/lore/${doc.id}`, d) : post(`/api/campaigns/${cid}/lore`, d));
    if (out) onDone();
  };
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Field label="Title">{(id) => <input id={id} className="field" required maxLength={200} value={d.title} onChange={(e) => set('title', e.target.value)} />}</Field>
      <Field label="Description (a short line under the title)">{(id) => <input id={id} className="field" value={d.description} onChange={(e) => set('description', e.target.value)} />}</Field>
      <Field label="Body">{(id) => <textarea id={id} className="field" rows={8} value={d.body} onChange={(e) => set('body', e.target.value)} />}</Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Font">{(id) => (
          <select id={id} className="field" value={d.font} onChange={(e) => set('font', e.target.value as LoreFont)}>
            {LORE_FONTS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        )}</Field>
        <Field label="Background">{(id) => (
          <select id={id} className="field" value={d.background} onChange={(e) => set('background', e.target.value as LoreBackground)}>
            {LORE_BACKGROUNDS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          </select>
        )}</Field>
      </div>
      <div>
        <p className="label">Preview</p>
        <div className="mt-1"><LorePage doc={d} /></div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={m.busy || !d.title.trim()}>{doc ? 'Save changes' : 'Create lore document'}</button>
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
      </div>
      <ErrorText>{m.error}</ErrorText>
    </form>
  );
}

/** Pick which players see something. Used for lore documents (DM) and shared notes (players). */
export function ShareWith({ party, value, onSave, busy, what }: { party: { id: number; name: string }[]; value: number[]; onSave: (ids: number[]) => void; busy?: boolean; what: string }) {
  const [picked, setPicked] = useState<Set<number>>(new Set(value));
  const all = party.length > 0 && party.every((p) => picked.has(p.id));
  const flip = (id: number) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <fieldset>
      <legend className="label">Share {what} with</legend>
      {!party.length ? <p className="text-sm text-ink-soft">No other player characters in this campaign yet.</p> : (
        <div className="mt-1 space-y-1">
          <label className="flex min-h-[44px] items-center gap-3 font-semibold">
            <input type="checkbox" className="h-5 w-5" checked={all} onChange={() => setPicked(all ? new Set() : new Set(party.map((p) => p.id)))} />
            Everyone
          </label>
          {party.map((p) => (
            <label key={p.id} className="flex min-h-[44px] items-center gap-3 pl-4">
              <input type="checkbox" className="h-5 w-5" checked={picked.has(p.id)} onChange={() => flip(p.id)} />
              {p.name}
            </label>
          ))}
        </div>
      )}
      <button type="button" className="btn btn-primary mt-2" disabled={busy} onClick={() => onSave([...picked])}>Save sharing</button>
    </fieldset>
  );
}

/** DM › Notes › Lore: every lore document in the campaign, to create, edit, share and delete. */
export function DmLoreSection({ cid }: { cid: number }) {
  const docs = useQuery<LoreDoc[]>(`/api/campaigns/${cid}/lore`);
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`).data ?? [];
  const [editing, setEditing] = useState<LoreDoc | 'new' | null>(null);
  const [sharing, setSharing] = useState<LoreDoc | null>(null);
  const [viewing, setViewing] = useState<LoreDoc | null>(null);
  const m = useMutation();
  const names = (ids: number[] = []) => players.filter((p) => ids.includes(p.id)).map((p) => p.name);

  return (
    <Section title="Lore documents" actions={<button className="btn btn-primary" onClick={() => setEditing('new')}>Create lore document</button>}>
      <p className="mb-2 text-sm text-ink-soft">Letters, legends, posters and journals. Players only see the ones you share with them.</p>
      {docs.error && <ErrorText>{docs.error}</ErrorText>}
      {!docs.data ? <Loading /> : !docs.data.length ? <p className="text-ink-soft">No lore documents yet.</p> : (
        <ul className="divide-y divide-rule" aria-label="Lore documents">
          {docs.data.map((d) => {
            const shared = names(d.shared_with);
            return (
              <li key={d.id} className="flex flex-wrap items-center gap-2 py-2">
                <div className="min-w-[12rem] flex-1">
                  <p className="font-semibold">{d.title}</p>
                  {d.description && <p className="text-sm text-ink-soft">{d.description}</p>}
                  <p className="text-sm">{shared.length ? `Shared with ${shared.join(', ')}` : 'Not shared'}</p>
                </div>
                <button className="btn" onClick={() => setViewing(d)}>Read</button>
                <button className="btn" onClick={() => setEditing(d)}>Edit</button>
                <button className="btn" onClick={() => setSharing(d)}>Share</button>
                <button className="btn btn-ghost text-bad" disabled={m.busy} onClick={() => {
                  if (confirm(`Delete the lore document “${d.title}”? Players it was shared with lose it too.`)) void m.run(() => del(`/api/campaigns/${cid}/lore/${d.id}`));
                }}>Delete</button>
              </li>
            );
          })}
        </ul>
      )}
      <ErrorText>{m.error}</ErrorText>
      <BottomSheet open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'New lore document' : 'Edit lore document'} wide>
        {editing !== null && <LoreEditor cid={cid} doc={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}
      </BottomSheet>
      <BottomSheet open={sharing !== null} onClose={() => setSharing(null)} title={sharing ? `Share “${sharing.title}”` : 'Share'}>
        {sharing && (
          <ShareWith party={players} value={sharing.shared_with ?? []} what="this document" busy={m.busy}
            onSave={(ids) => void m.run(() => put(`/api/campaigns/${cid}/lore/${sharing.id}/share`, { player_ids: ids })).then((r) => r && setSharing(null))} />
        )}
      </BottomSheet>
      <BottomSheet open={viewing !== null} onClose={() => setViewing(null)} title={viewing?.title ?? ''} wide>
        {viewing && <LorePage doc={viewing} />}
      </BottomSheet>
    </Section>
  );
}

/** Player › Notes › Lore: documents the DM shared with this character. */
export function PlayerLoreSection({ base }: { base: string }) {
  const docs = useQuery<LoreDoc[]>(`${base}/lore`);
  if (docs.error) return <ErrorText>{docs.error}</ErrorText>;
  if (!docs.data) return <Loading />;
  if (!docs.data.length) return <Section title="Lore"><p className="text-ink-soft">Nothing yet. Lore documents the DM shares with you appear here.</p></Section>;
  return (
    <div className="space-y-4" aria-label="Lore documents">
      {docs.data.map((d) => <LorePage key={d.id} doc={d} />)}
    </div>
  );
}
