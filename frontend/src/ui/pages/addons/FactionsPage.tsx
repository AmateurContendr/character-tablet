import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { del, post, put, useMutation, useQuery } from '@/api/client';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import {
  addonBase, FACTIONS, type FactionDm, type FactionLog, type FactionPlayer, type FactionRank, type FactionsDmView,
  type FactionsPlayerView, type Standing,
} from './api';

const STATUS_LABEL = { none: 'Not a member', member: 'Member', enemy: 'Enemy' } as const;

/**
 * The Faction reputation add-on. The DM writes factions and their rank ladders and keeps each character's renown,
 * membership and rank; the server checks the rules (enemies can't join, promotions need the renown). Players see the
 * factions the DM shows them and their own standing.
 */
export default function FactionsPage() {
  const params = useParams();
  const cid = Number(params.cid);
  const pid = params.pid ? Number(params.pid) : null;
  return pid ? <PlayerFactions cid={cid} pid={pid} /> : <DmFactions cid={cid} />;
}

// --- DM -----------------------------------------------------------------------------------------------------------

function DmFactions({ cid }: { cid: number }) {
  const { data, error } = useQuery<FactionsDmView>(`${addonBase(cid, null)}/addons/${FACTIONS}`);
  const [pick, setPick] = useState<number | 'new' | null>(null);
  const [editing, setEditing] = useState(false);
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  const current = typeof pick === 'number' ? data.factions.find((f) => f.id === pick) : pick === 'new' ? null : data.factions[0];
  return (
    <div className="space-y-3">
      <PageHeader title={data.title} subtitle="Renown, ranks and enemies"
        actions={<>
          <ImportButton cid={cid} />
          <button className="btn btn-primary" onClick={() => { setPick('new'); setEditing(true); }}>New faction</button>
        </>} />
      {data.factions.length > 0 && (
        <nav aria-label="Factions" className="flex flex-wrap gap-2">
          {data.factions.map((f) => (
            <button key={f.id} className={`chip min-h-[44px] ${current?.id === f.id ? 'border-2 border-accent font-semibold' : ''}`}
              aria-current={current?.id === f.id ? 'true' : undefined} onClick={() => { setPick(f.id); setEditing(false); }}>
              {f.name}{f.standings.some((s) => s.ready_for_promotion) && <span aria-label="someone is ready for promotion"> ★</span>}
            </button>
          ))}
        </nav>
      )}
      {editing ? (
        <FactionForm cid={cid} view={data} faction={pick === 'new' ? null : current ?? null}
          onDone={(id) => { setEditing(false); if (id) setPick(id); }} />
      ) : current ? (
        <FactionDetail cid={cid} f={current} log={data.log.filter((e) => e.faction_id === current.id)} onEdit={() => setEditing(true)} onDeleted={() => setPick(null)} />
      ) : (
        <Section title="No factions yet">
          <p className="text-ink-soft">Add a faction, its values and a ladder of ranks with the renown each needs.</p>
        </Section>
      )}
    </div>
  );
}

/** Load factions from a JSON file: {"factions": [{name, …, ranks: [...], enemy_names: [...]}]}. */
function ImportButton({ cid }: { cid: number }) {
  const { run, busy, error } = useMutation();
  const [done, setDone] = useState('');
  const load = async (file: File) => {
    setDone('');
    const r = await run(async () => {
      let body: unknown;
      try { body = JSON.parse(await file.text()); } catch { throw new Error('That file isn’t valid JSON'); }
      return post<{ imported: number }>(`/api/campaigns/${cid}/factions/import`, body);
    });
    if (r) setDone(`Imported ${r.imported} ${r.imported === 1 ? 'faction' : 'factions'}`);
  };
  return (
    <div>
      <label className={`btn focus-within:ring-2 focus-within:ring-accent ${busy ? "opacity-60" : ""}`}>
        Import factions
        <input type="file" accept="application/json,.json" className="sr-only" disabled={busy}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void load(f); }} />
      </label>
      {done && <p role="status" className="mt-1 text-sm text-good">{done}</p>}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

function Profile({ f }: { f: Pick<FactionDm, 'summary' | 'alignment' | 'values' | 'methods' | 'recruiter_name' | 'recruiter_note' | 'enemies'> }) {
  const rows: [string, string][] = [
    ['Alignment', f.alignment], ['Values', f.values], ['Methods', f.methods],
    ['Recruiter', [f.recruiter_name, f.recruiter_note].filter(Boolean).join(' · ')], ['Enemies', f.enemies.join(', ')],
  ];
  return (
    <div className="space-y-2">
      {f.summary && <p className="whitespace-pre-line">{f.summary}</p>}
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
        {rows.filter(([, v]) => v).map(([k, v]) => (
          <div key={k} className="contents"><dt className="font-semibold">{k}</dt><dd className="whitespace-pre-line">{v}</dd></div>
        ))}
      </dl>
    </div>
  );
}

function Ladder({ ranks, current }: { ranks: FactionRank[]; current?: number | null }) {
  if (!ranks.length) return <p className="text-ink-soft">No ranks yet.</p>;
  return (
    <ol className="space-y-2" aria-label="Ranks">
      {ranks.map((r, i) => (
        <li key={r.id} className={`rounded-lg border p-2 ${current === i ? 'border-2 border-accent' : 'border-rule'}`} aria-current={current === i ? 'step' : undefined}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <strong>{i + 1}. {r.title}</strong>
            <span className="text-sm text-ink-soft">{r.renown} renown{current === i ? ' · current rank' : ''}</span>
          </div>
          {r.requirements && <p className="text-sm whitespace-pre-line"><span className="font-semibold">Requires: </span>{r.requirements}</p>}
          {r.perks && <p className="text-sm whitespace-pre-line"><span className="font-semibold">Perks: </span>{r.perks}</p>}
        </li>
      ))}
    </ol>
  );
}

function FactionDetail({ cid, f, log, onEdit, onDeleted }: {
  cid: number; f: FactionDm; log: FactionLog[]; onEdit: () => void; onDeleted: () => void;
}) {
  const { run, busy, error } = useMutation();
  return (
    <>
      <Section title={f.name} actions={<>
        <span className="chip">{f.visible_to_players ? 'Players see it' : 'Hidden from players'}</span>
        <button className="btn" onClick={onEdit}>Edit faction</button>
        <button className="btn btn-ghost" disabled={busy} onClick={() => {
          if (confirm(`Delete ${f.name}, its ranks and everyone's standing with it?`)) void run(() => del(`/api/campaigns/${cid}/factions/${f.id}`)).then((r) => r && onDeleted());
        }}>Delete</button>
      </>}>
        <Profile f={f} />
        {f.dm_notes && <p className="mt-2 rounded-lg bg-paper-2 p-2 text-sm whitespace-pre-line"><span className="font-semibold">DM notes: </span>{f.dm_notes}</p>}
        <ErrorText>{error}</ErrorText>
      </Section>
      <Section title="Standing">
        {f.standings.length ? (
          <ul className="space-y-2" aria-label={`Standing with ${f.name}`}>
            {f.standings.map((s) => <StandingRow key={s.player_id} cid={cid} f={f} s={s} />)}
          </ul>
        ) : <p className="text-ink-soft">No characters in this campaign yet.</p>}
      </Section>
      <Section title="Ranks"><Ladder ranks={f.ranks} /></Section>
      <Section title="Recent changes"><LogList log={log} /></Section>
    </>
  );
}

function standingLine(s: Standing) {
  const parts = [`${s.renown} renown`, s.status === 'member' ? (s.rank_title || 'Member') : STATUS_LABEL[s.status]];
  if (s.status === 'member' && s.next_title) parts.push(`next: ${s.next_title} at ${s.next_renown}`);
  return parts.join(' · ');
}

function StandingRow({ cid, f, s }: { cid: number; f: FactionDm; s: FactionDm['standings'][number] }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('1');
  const [reason, setReason] = useState('');
  const { run, busy, error } = useMutation();
  const base = `/api/campaigns/${cid}/factions/${f.id}/players/${s.player_id}`;
  const go = (path: string, body: object) => void run(() => post(`${base}/${path}`, { ...body, reason })).then((r) => { if (r) setReason(''); });
  const n = Number(amount);
  return (
    <li className="rounded-lg border border-rule p-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <strong>{s.player_name}</strong>
          <p className="text-sm text-ink-soft">{standingLine(s)}</p>
        </div>
        {s.ready_for_promotion && <span className="chip border-accent font-semibold">Ready for {s.next_title}</span>}
        <button className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Done' : `Change ${s.player_name}'s standing`}</button>
      </div>
      {open && (
        <div className="mt-2 space-y-2">
          <div>
            <label className="label block" htmlFor={`why-${f.id}-${s.player_id}`}>Reason (shown in the log)</label>
            <input id={`why-${f.id}-${s.player_id}`} className="field mt-1" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="label block" htmlFor={`amt-${f.id}-${s.player_id}`}>Renown</label>
              <input id={`amt-${f.id}-${s.player_id}`} className="field mt-1 w-24" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))} />
            </div>
            <button className="btn btn-primary" disabled={busy || !n} onClick={() => go('renown', { change: n })}>Award {n || ''}</button>
            <button className="btn" disabled={busy || !n} onClick={() => go('renown', { change: -n })}>Take away {n || ''}</button>
          </div>
          <div className="flex flex-wrap gap-2">
            {s.status !== 'member' && <button className="btn" disabled={busy} onClick={() => go('status', { status: 'member' })}>Join {f.name}</button>}
            {s.status === 'member' && <button className="btn" disabled={busy || !s.next_title} onClick={() => go('rank', { step: 1 })}>Promote{s.next_title ? ` to ${s.next_title}` : ''}</button>}
            {s.status === 'member' && <button className="btn" disabled={busy || !s.rank} onClick={() => go('rank', { step: -1 })}>Demote</button>}
            {s.status === 'member' && <button className="btn" disabled={busy} onClick={() => go('status', { status: 'none' })}>Leave</button>}
            {s.status !== 'enemy' && <button className="btn" disabled={busy} onClick={() => go('status', { status: 'enemy' })}>Mark as enemy</button>}
            {s.status === 'enemy' && <button className="btn" disabled={busy} onClick={() => go('status', { status: 'none' })}>No longer an enemy</button>}
          </div>
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </li>
  );
}

function LogList({ log, names }: { log: FactionLog[]; names?: Record<number, string> }) {
  if (!log.length) return <p className="text-ink-soft">Nothing yet.</p>;
  return (
    <ul className="space-y-1 text-sm" aria-label="Faction log">
      {log.map((e) => (
        <li key={e.id}>
          {names && <strong>{names[e.faction_id]}: </strong>}{e.text}{e.reason && <span className="text-ink-soft"> — {e.reason}</span>}
          {e.created_at && <span className="text-ink-soft"> · {new Date(e.created_at).toLocaleDateString()}</span>}
        </li>
      ))}
    </ul>
  );
}

type Form = Omit<FactionDm, 'id' | 'recruiter_name' | 'enemies' | 'standings'>;
const blank: Form = { name: '', summary: '', alignment: '', values: '', methods: '', recruiter_npc_id: null, recruiter_note: '', enemy_ids: [], ranks: [], dm_notes: '', visible_to_players: false };

function FactionForm({ cid, view, faction, onDone }: { cid: number; view: FactionsDmView; faction: FactionDm | null; onDone: (id?: number) => void }) {
  const [form, setForm] = useState<Form>(() => faction ? { ...blank, ...faction } : blank);
  const { run, busy, error } = useMutation();
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v });
  const setRank = (i: number, r: Partial<FactionRank>) => set('ranks', form.ranks.map((x, j) => (j === i ? { ...x, ...r } : x)));
  const move = (i: number, d: number) => {
    const ranks = [...form.ranks];
    const [r] = ranks.splice(i, 1);
    if (r) ranks.splice(i + d, 0, r);
    set('ranks', ranks);
  };
  const others = view.factions.filter((f) => f.id !== faction?.id);
  const submit = async () => {
    const body = { ...form, ranks: form.ranks.map((r) => ({ ...r, renown: Number(r.renown) || 0 })) };
    const r = await run(() => (faction ? put(`/api/campaigns/${cid}/factions/${faction.id}`, body) : post<{ id: number }>(`/api/campaigns/${cid}/factions`, body)));
    if (r) onDone(faction ? faction.id : (r as { id: number }).id);
  };
  const text = (k: 'summary' | 'values' | 'methods' | 'dm_notes', label: string, rows = 2) => (
    <div>
      <label className="label block" htmlFor={`fac-${k}`}>{label}</label>
      <textarea id={`fac-${k}`} className="field mt-1" rows={rows} value={form[k]} onChange={(e) => set(k, e.target.value)} />
    </div>
  );
  return (
    <Section title={faction ? `Edit ${faction.name}` : 'New faction'}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label block" htmlFor="fac-name">Name</label>
            <input id="fac-name" className="field mt-1" required maxLength={200} value={form.name} onChange={(e) => set('name', e.target.value)} />
          </div>
          <div>
            <label className="label block" htmlFor="fac-alignment">Alignment</label>
            <input id="fac-alignment" className="field mt-1" maxLength={80} value={form.alignment} onChange={(e) => set('alignment', e.target.value)} />
          </div>
        </div>
        {text('summary', 'Description', 3)}
        <div className="grid gap-3 sm:grid-cols-2">{text('values', 'Values')}{text('methods', 'Methods')}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label block" htmlFor="fac-recruiter">Recruiter (NPC)</label>
            <select id="fac-recruiter" className="field mt-1" value={form.recruiter_npc_id ?? ''} onChange={(e) => set('recruiter_npc_id', e.target.value ? Number(e.target.value) : null)}>
              <option value="">None</option>
              {view.npcs.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
            </select>
          </div>
          <div>
            <label className="label block" htmlFor="fac-where">Where to find them</label>
            <input id="fac-where" className="field mt-1" maxLength={300} value={form.recruiter_note} onChange={(e) => set('recruiter_note', e.target.value)} />
          </div>
        </div>
        {others.length > 0 && (
          <fieldset>
            <legend className="label">Enemy factions</legend>
            <div className="mt-1 flex flex-wrap gap-2">
              {others.map((o) => (
                <label key={o.id} className="chip min-h-[44px]">
                  <input type="checkbox" checked={form.enemy_ids.includes(o.id)}
                    onChange={(e) => set('enemy_ids', e.target.checked ? [...form.enemy_ids, o.id] : form.enemy_ids.filter((i) => i !== o.id))} /> {o.name}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <fieldset className="rounded-lg border border-rule p-2">
          <legend className="px-1 font-semibold">Ranks, lowest first</legend>
          <ol className="space-y-3" aria-label="Rank ladder">
            {form.ranks.map((r, i) => (
              <li key={r.id || i} className="rounded-lg border border-rule p-2">
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-[10rem] flex-1">
                    <label className="label block" htmlFor={`rank-t-${i}`}>Rank {i + 1} title</label>
                    <input id={`rank-t-${i}`} className="field mt-1" required maxLength={120} value={r.title} onChange={(e) => setRank(i, { title: e.target.value })} />
                  </div>
                  <div>
                    <label className="label block" htmlFor={`rank-r-${i}`}>Renown needed</label>
                    <input id={`rank-r-${i}`} className="field mt-1 w-28" inputMode="numeric" value={String(r.renown)}
                      onChange={(e) => setRank(i, { renown: e.target.value.replace(/[^0-9-]/g, '') as unknown as number })} />
                  </div>
                  <button type="button" className="btn btn-ghost" aria-label={`Move rank ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                  <button type="button" className="btn btn-ghost" aria-label={`Move rank ${i + 1} down`} disabled={i === form.ranks.length - 1} onClick={() => move(i, 1)}>↓</button>
                  <button type="button" className="btn btn-ghost" aria-label={`Remove rank ${i + 1}`} onClick={() => set('ranks', form.ranks.filter((_, j) => j !== i))}>✕</button>
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <div>
                    <label className="label block" htmlFor={`rank-q-${i}`}>Other requirements</label>
                    <textarea id={`rank-q-${i}`} className="field mt-1" rows={2} value={r.requirements} onChange={(e) => setRank(i, { requirements: e.target.value })} />
                  </div>
                  <div>
                    <label className="label block" htmlFor={`rank-p-${i}`}>Perks</label>
                    <textarea id={`rank-p-${i}`} className="field mt-1" rows={2} value={r.perks} onChange={(e) => setRank(i, { perks: e.target.value })} />
                  </div>
                </div>
              </li>
            ))}
          </ol>
          <button type="button" className="btn mt-2" onClick={() => {
            const last = form.ranks[form.ranks.length - 1];
            set('ranks', [...form.ranks, { id: '', title: '', renown: last ? Number(last.renown) || 0 : 0, requirements: '', perks: '' }]);
          }}>Add a rank</button>
        </fieldset>
        {text('dm_notes', 'DM notes (players never see these)')}
        <label className="chip min-h-[44px]"><input type="checkbox" checked={form.visible_to_players} onChange={(e) => set('visible_to_players', e.target.checked)} /> Players can see this faction</label>
        <ErrorText>{error}</ErrorText>
        <div className="flex gap-2">
          <button className="btn btn-primary" disabled={busy}>{faction ? 'Save faction' : 'Create faction'}</button>
          <button type="button" className="btn" onClick={() => onDone()}>Cancel</button>
        </div>
      </form>
    </Section>
  );
}

// --- Player -------------------------------------------------------------------------------------------------------

function PlayerFactions({ cid, pid }: { cid: number; pid: number }) {
  const { data, error } = useQuery<FactionsPlayerView>(`${addonBase(cid, pid)}/addons/${FACTIONS}`, { pollMs: 30000 });
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  const names = Object.fromEntries(data.factions.map((f) => [f.id, f.name]));
  return (
    <div className="space-y-3">
      <PageHeader title={data.title} subtitle="Your standing with the factions you know" />
      {!data.factions.length && <Section title="No factions yet"><p className="text-ink-soft">The DM hasn’t shown you any factions.</p></Section>}
      {data.factions.map((f) => <PlayerFaction key={f.id} f={f} />)}
      {data.log.length > 0 && <Section title="Your history"><LogList log={data.log} names={names} /></Section>}
    </div>
  );
}

function PlayerFaction({ f }: { f: FactionPlayer }) {
  const s = f.standing;
  return (
    <Section title={f.name}>
      <p className="mb-2 rounded-lg bg-paper-2 p-2 font-semibold" aria-label={`Your standing with ${f.name}`}>
        {standingLine(s)}{s.ready_for_promotion && ' · ready for promotion'}
      </p>
      <Profile f={f} />
      <h3 className="mt-3 mb-1 font-semibold">Ranks</h3>
      <Ladder ranks={f.ranks} current={s.rank} />
    </Section>
  );
}
