import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { post, useMutation, useQuery } from '@/api/client';
import type { Campaign, Player } from '@/api/types';
import { APP_NAME } from '@/config';
import { PageHeader } from '@/ui/components/PageHeader';
import { ErrorText, Loading } from '@/ui/components/common';
import { useAuth } from '@/ui/auth';

function CampaignCard({ c }: { c: Campaign }) {
  const isDm = c.role === 'dm';
  const players = useQuery<Player[]>(isDm ? `/api/campaigns/${c.id}/players` : null).data ?? [];
  return (
    <li className="card p-4">
      <h2 className="font-display text-xl font-semibold">{c.name}</h2>
      <p className="text-sm text-ink-soft">{isDm ? 'You are the DM' : 'You are a player'}</p>
      {c.description && <p className="mt-1 text-ink-soft">{c.description}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {isDm && <Link className="btn btn-primary" to={`/c/${c.id}/dm`}>Open as DM</Link>}
        {isDm && players.map((p) => <Link key={p.id} className="btn" to={`/c/${c.id}/p/${p.id}/sheet`}>Preview {p.name}</Link>)}
        {!isDm && c.player_id && <Link className="btn btn-primary" to={`/c/${c.id}/p/${c.player_id}/sheet`}>Open my character</Link>}
      </div>
    </li>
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
      <PageHeader title={APP_NAME} subtitle="Campaign manager for the DM and players. Works with the 2024 SRD rules." />
      {me && (
        <div className="card flex flex-wrap items-center justify-between gap-2 p-3 text-sm md:hidden">
          <span className="min-w-0 truncate">Signed in as <strong>{me.email}</strong></span>
          <button className="btn" onClick={() => void signOut()}>Sign out</button>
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
      <form className="card flex flex-wrap items-end gap-2 p-4" onSubmit={(e) => {
        e.preventDefault();
        void m.run(() => post<Campaign>('/api/campaigns', { name })).then(async (c) => { if (c) { await refresh(); nav(`/c/${c.id}/dm`); } });
      }}>
        <div className="min-w-[12rem] flex-1">
          <label className="label" htmlFor="new-campaign">New campaign name</label>
          <input id="new-campaign" className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <button className="btn btn-primary" disabled={!name.trim() || m.busy}>Create campaign</button>
        <ErrorText>{m.error}</ErrorText>
      </form>
    </div>
  );
}
