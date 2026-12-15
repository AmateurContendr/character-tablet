import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Campaign, Player } from '@/api/types';
import { APP_NAME } from '@/config';
import { PageHeader } from '@/ui/components/PageHeader';
import { Loading } from '@/ui/components/common';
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

/** DMs only: Scrying, to see exactly what one player sees. */
function PlayerViewPicker({ cid }: { cid: number }) {
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState('');
  const nav = useNavigate();
  const players = useQuery<Player[]>(open ? `/api/campaigns/${cid}/players` : null).data;
  const id = `pv-${cid}`;
  if (!open) return <button type="button" className="btn mt-2" onClick={() => setOpen(true)}>Scrying…</button>;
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
      <button className="btn btn-primary" disabled={!pick}>Scry</button>
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}

export default function CampaignsPage() {
  const { data, error, loading } = useQuery<Campaign[]>('/api/campaigns');
  const { me, signOut } = useAuth();
  return (
    <div className="space-y-4">
      <PageHeader
        title="Campaign Library"
        subtitle={`${APP_NAME}: campaign manager for the DM and players. Works with the 2024 SRD rules.`}
        pinActions
        actions={<Link className="btn btn-primary max-w-[9.5rem] text-center leading-tight md:max-w-none" to="/campaigns/new">Create New Campaign</Link>}
      />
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
      {data && !data.length && <p className="text-ink-soft">No campaigns yet. Use <strong>Create New Campaign</strong> to start or import one. If a DM invited you, ask them to check they used this email address.</p>}
      <p className="text-sm text-ink-soft">Locked out of a campaign you ran? <Link className="underline" to="/account">Use its DM recovery key</Link> in Account settings.</p>
    </div>
  );
}
