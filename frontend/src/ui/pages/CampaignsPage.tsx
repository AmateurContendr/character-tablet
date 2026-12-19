import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Campaign, Player } from '@/api/types';
import { PageHeader } from '@/ui/components/PageHeader';
import { ErrorText, Loading } from '@/ui/components/common';
import { useScryingOn } from '@/ui/pages/addons/api';

type Preview = Pick<Player, 'id' | 'name' | 'class_name' | 'level'> & { gender: string | null; has_portrait: boolean };
type CampaignPreview = Campaign & { created_at: string; characters: Preview[] };

function when(value?: string, time = false) {
  if (!value) return '—';
  // SQLite can return UTC timestamps without an offset.
  const date = new Date(/(Z|[+-]\d\d:\d\d)$/i.test(value) ? value : value + 'Z');
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: time ? 'short' : undefined });
}

function CharacterStrip({ c }: { c: CampaignPreview }) {
  const track = useRef<HTMLUListElement>(null);
  const [width, setWidth] = useState(0);
  const [start, setStart] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    observer.observe(track.current!);
    return () => observer.disconnect();
  }, []);
  const count = Math.max(1, Math.floor((width + 8) / 128));
  const total = c.characters.length;
  const first = Math.min(start, Math.max(0, total - count));
  return (
    <div className="mt-auto border-t border-rule pt-3">
      <div className="flex min-h-11 items-center gap-1">
        <h4 className="mr-auto font-display font-semibold">Characters ({total})</h4>
        {total > count && <>
          <span aria-live="polite" className="text-xs text-ink-soft">{first + 1}–{first + count} of {total}</span>
          <button type="button" className="btn min-h-11 min-w-11" aria-label="Previous characters"
            disabled={!first} onClick={() => setStart(Math.max(0, first - count))}>&lt;</button>
          <button type="button" className="btn min-h-11 min-w-11" aria-label="Next characters"
            disabled={first + count >= total} onClick={() => setStart(first + count)}>&gt;</button>
        </>}
      </div>
      {!total && <p className="text-sm text-ink-soft">No characters yet.</p>}
      <ul ref={track} aria-label={c.name + ' characters'} className="mt-1 flex items-start gap-2">
        {c.characters.slice(first, first + count).map(p => {
          const path = c.role === 'dm' ? '/api/players/' : `/api/campaigns/${c.id}/as-player/${c.player_id}/party/`;
          return (
            <li key={p.id} style={{ width: Math.min(148, (width - (count - 1) * 8) / count) }}
              className="flex aspect-square min-w-0 flex-col items-center justify-center overflow-hidden rounded-xl border border-rule bg-paper-2 p-1 text-center">
              <div className="relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-full border border-rule bg-card font-display text-xl">
                <span aria-hidden>{p.name.slice(0, 1)}</span>
                {p.has_portrait && <img alt="" loading="lazy" className="absolute inset-0 size-full object-cover"
                  src={path + p.id + '/portrait?v=' + encodeURIComponent(c.last_updated ?? '')} onError={e => { e.currentTarget.hidden = true; }} />}
              </div>
              <strong className="mt-1 w-full truncate text-sm" title={p.name}>{p.name}</strong>
              <span className="w-full truncate text-xs text-ink-soft" title={p.gender || undefined}>{p.gender || 'Unspecified'}</span>
              <span className="flex max-w-full gap-1 text-xs"><span className="truncate" title={p.class_name}>{p.class_name || 'No class'}</span><span className="shrink-0">· Lv {p.level ?? '—'}</span></span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CampaignCard({ c }: { c: CampaignPreview }) {
  const isDm = c.role === 'dm';
  return (
    <li className="card flex min-w-0 flex-col p-4 [overflow-wrap:anywhere]">
      <h3 className="font-display text-xl font-semibold">{c.name}</h3>
      <p className="text-sm text-ink-soft">{isDm ? 'You are a DM' : 'You are a player'}</p>
      <dl className="my-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <div><dt className="text-xs text-ink-soft">Started</dt><dd>{when(c.created_at)}</dd></div>
        <div><dt className="text-xs text-ink-soft">Last activity</dt><dd>{when(c.last_updated, true)}</dd></div>
      </dl>
      <p className="text-sm">{c.description || 'No summary yet.'}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {isDm && <Link className="btn btn-primary" to={`/c/${c.id}/dm`}>Open DM view</Link>}
        {isDm && <Link className="btn" to={`/c/${c.id}/dm/settings`}>Manage campaign</Link>}
        {!isDm && c.player_id && <Link className="btn btn-primary" to={`/c/${c.id}/p/${c.player_id}/home`}>Open campaign</Link>}
      </div>
      {isDm && <div><PlayerViewPicker cid={c.id} /></div>}
      <div className="h-4" />
      <CharacterStrip c={c} />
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
  const { data, error, loading } = useQuery<CampaignPreview[]>('/api/campaigns?previews=true');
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
