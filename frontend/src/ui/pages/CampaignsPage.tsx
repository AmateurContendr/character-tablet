import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Campaign, Player } from '@/api/types';
import { PageHeader } from '@/ui/components/PageHeader';
import { ErrorText, Loading } from '@/ui/components/common';
import { useScryingOn } from '@/ui/pages/addons/api';

function CampaignCard({ c }: { c: Campaign }) {
  const isDm = c.role === 'dm';
  return (
    <li className="card p-4">
      <h3 className="font-display text-xl font-semibold">{c.name}</h3>
      <p className="text-sm text-ink-soft">{isDm ? 'You are a DM' : 'You are a player'}</p>
      {c.description && <p className="mt-1 text-ink-soft">{c.description}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {isDm && <Link className="btn btn-primary" to={`/c/${c.id}/dm`}>Open DM view</Link>}
        {isDm && <Link className="btn" to={`/c/${c.id}/dm/settings`}>Manage campaign</Link>}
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
  const on = useScryingOn(open ? cid : null, true);
  const id = `pv-${cid}`;
  if (!open) return <button type="button" className="btn mt-2" onClick={() => setOpen(true)}>Scrying…</button>;
  if (on === false) {
    return (
      <p className="mt-3 rounded-lg border border-rule p-3">
        Scrying is an add-on. Switch it on in <Link className="underline" to={`/c/${cid}/dm/addons`}>Add-ons</Link> to use it.{' '}
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>Close</button>
      </p>
    );
  }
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
  const rows = [...(data ?? [])].sort((a, b) => (b.last_updated ?? '').localeCompare(a.last_updated ?? ''));
  return (
    <div className="space-y-4">
      <PageHeader title="Campaigns" actions={<Link className="btn btn-primary" to="/campaigns/new">Create New Campaign</Link>} />
      <section aria-labelledby="campaigns-h" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="campaigns-h" className="font-display text-xl font-semibold">Your Campaigns{data ? ` (${data.length})` : ''}</h2>
          {rows.length > 0 && <Link className="btn" to="/campaigns/all">View all as a table</Link>}
        </div>
        {loading && <Loading what="Loading campaigns" />}
        <ErrorText>{error}</ErrorText>
        <ul className="grid gap-3 md:grid-cols-2">{rows.map((c) => <CampaignCard key={c.id} c={c} />)}</ul>
        {data && !data.length && <p className="text-ink-soft">No campaigns yet. Use <strong>Create New Campaign</strong> to start or import one. If a DM invited you, ask them to check they used this email address.</p>}
      </section>
      <p className="text-sm text-ink-soft">Locked out of a campaign you ran? <Link className="underline" to="/account">Use its DM recovery key</Link> in Account settings.</p>
    </div>
  );
}
