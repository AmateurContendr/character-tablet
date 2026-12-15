import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, post, useMutation, useQuery } from '@/api/client';
import type { Campaign, Player } from '@/api/types';
import { APP_NAME } from '@/config';
import { PageHeader } from '@/ui/components/PageHeader';
import { ErrorText, FileButton, JsonFileButton, Loading } from '@/ui/components/common';
import { useAuth } from '@/ui/auth';

function CampaignCard({ c }: { c: Campaign }) {
  const isDm = c.role === 'dm';
  return (
    <li className="card p-4">
      <h2 className="font-display text-xl font-semibold">{c.name}</h2>
      <p className="text-sm text-ink-soft">{isDm ? 'You are a DM' : 'You are a player'}</p>
      {c.description && <p className="mt-1 text-ink-soft">{c.description}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {isDm && <Link className="btn btn-primary" to={`/c/${c.id}/dm`}>Open DM view</Link>}
        {!isDm && c.player_id && <Link className="btn btn-primary" to={`/c/${c.id}/p/${c.player_id}/sheet`}>Open my character</Link>}
      </div>
      {isDm && <PlayerViewPicker cid={c.id} />}
    </li>
  );
}

/** DMs only: open the player view for one player, to see exactly what they see. */
function PlayerViewPicker({ cid }: { cid: number }) {
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState('');
  const nav = useNavigate();
  const players = useQuery<Player[]>(open ? `/api/campaigns/${cid}/players` : null).data;
  const id = `pv-${cid}`;
  if (!open) return <button type="button" className="btn mt-2" onClick={() => setOpen(true)}>View as a player…</button>;
  return (
    <form className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-rule p-3" onSubmit={(e) => { e.preventDefault(); if (pick) nav(`/c/${cid}/p/${pick}/sheet`); }}>
      <div className="min-w-[12rem] flex-1">
        <label className="label" htmlFor={id}>Which player’s view?</label>
        <select id={id} className="field mt-1" value={pick} onChange={(e) => setPick(e.target.value)} autoFocus>
          <option value="">Choose a player…</option>
          {players?.map((p) => <option key={p.id} value={p.id}>{p.name}{p.player_name ? ` (${p.player_name})` : ''}</option>)}
        </select>
        {players && !players.length && <p className="mt-1 text-sm text-ink-soft">No characters in this campaign yet.</p>}
      </div>
      <button className="btn btn-primary" disabled={!pick}>Open player view</button>
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}

export default function CampaignsPage() {
  const { data, error, loading } = useQuery<Campaign[]>('/api/campaigns');
  const [name, setName] = useState('');
  const m = useMutation();
  const nav = useNavigate();
  const { refresh, me, signOut } = useAuth();
  return (
    <div className="space-y-4">
      <PageHeader title="Campaign Library" subtitle={`${APP_NAME}: campaign manager for the DM and players. Works with the 2024 SRD rules.`} />
      {me && (
        <div className="card flex flex-wrap items-center justify-between gap-2 p-3 text-sm md:hidden">
          <span className="min-w-0 truncate">Signed in as <strong>{me.username ?? me.email}</strong></span>
          <span className="flex gap-2"><Link className="btn" to="/account">Account</Link><button className="btn" onClick={() => void signOut()}>Sign out</button></span>
        </div>
      )}
      {loading && <Loading what="Loading campaigns" />}
      {error && (
        <div className="card p-4" role="alert">
          <p className="font-semibold text-bad">Can’t reach the back end ({error}).</p>
          <p className="mt-1 text-sm">Start it with <code>uv run uvicorn app.main:app</code> in <code>backend/</code> (see README).</p>
        </div>
      )}
      <ul className="grid gap-3 md:grid-cols-2">{data?.map((c) => <CampaignCard key={c.id} c={c} />)}</ul>
      {data && !data.length && <p className="text-ink-soft">No campaigns yet. Create one below. If a DM invited you, ask them to check they used this email address.</p>}
      <section className="card space-y-3 p-4" aria-labelledby="new-h">
        <h2 id="new-h" className="font-display text-lg font-semibold">New campaign</h2>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
          e.preventDefault();
          void m.run(() => post<Campaign>('/api/campaigns', { name })).then(async (c) => { if (c) { await refresh(); nav(`/c/${c.id}/dm`); } });
        }}>
          <div className="min-w-[12rem] flex-1">
            <label className="label" htmlFor="new-campaign">Start an empty campaign named</label>
            <input id="new-campaign" className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <button className="btn btn-primary" disabled={!name.trim() || m.busy}>Create campaign</button>
        </form>
        <div className="border-t border-rule pt-3">
          <p className="mb-2 text-sm">
            …or <strong>import one</strong> from a campaign file (made by <em>Export campaign</em> in Campaign settings, or
            written by hand as described in <code>docs/campaign-import.md</code>). You become its DM; it stays private on this server.
          </p>
          <JsonFileButton label="Import a campaign file" disabled={m.busy} onData={(json) =>
            void m.run(() => post<Campaign>('/api/campaigns/import', json)).then(async (c) => { if (c) { await refresh(); nav(`/c/${c.id}/dm`); } })} />
        </div>
        <div className="border-t border-rule pt-3">
          <p className="mb-2 text-sm">
            <strong>Restore an export:</strong> the ZIP made by <em>Export my data</em> in Account settings brings back every
            campaign in it, with its maps and pins, and your characters. Maps may contain copyrighted artwork: keep exports for personal use.
          </p>
          <FileButton label="Restore from an export ZIP" accept=".zip,application/zip" disabled={m.busy} onFile={(f) =>
            void m.run(async () => {
              const fd = new FormData();
              fd.append('file', f);
              return api<Campaign[]>('/api/account/import', { method: 'POST', body: fd });
            }).then(async (made) => { if (made?.length) { await refresh(); nav(made.length === 1 ? `/c/${made[0]!.id}/dm` : '/'); } })} />
        </div>
      </section>
      <p className="text-sm text-ink-soft">Locked out of a campaign you ran? <Link className="underline" to="/account">Use its DM recovery key</Link> in Account settings.</p>
      <ErrorText>{m.error}</ErrorText>
    </div>
  );
}
