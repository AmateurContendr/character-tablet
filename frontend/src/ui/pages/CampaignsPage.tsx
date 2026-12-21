import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { del, post, useMutation, useQuery } from '@/api/client';
import { setActiveCampaign, useCurrentCampaign } from '@/ui/layout/CampaignMenu';
import { useAuth } from '@/ui/auth';
import type { Campaign, Player } from '@/api/types';
import { PageHeader } from '@/ui/components/PageHeader';
import { ErrorText, Loading } from '@/ui/components/common';

type Preview = Pick<Player, 'id' | 'name' | 'class_name' | 'level'> & { gender: string | null; has_portrait: boolean };
type CampaignPreview = Campaign & { created_at: string; characters: Preview[] };

function when(value?: string, time = false) {
  if (!value) return '—';
  // SQLite can return UTC timestamps without an offset.
  const date = new Date(/(Z|[+-]\d\d:\d\d)$/i.test(value) ? value : value + 'Z');
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: time ? 'short' : undefined });
}

function PreviewArrow({ previous = false, onClick }: { previous?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label={previous ? 'Previous characters' : 'Next characters'} onClick={onClick}
      className={`group absolute top-1/2 z-10 grid size-11 -translate-y-1/2 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-accent ${previous ? '-left-3' : '-right-3'}`}>
      <span className="grid size-8 place-items-center rounded-full border border-card bg-ink text-paper shadow-md transition-colors group-hover:bg-accent group-hover:text-accent-ink">
        <svg aria-hidden="true" viewBox="0 0 20 20" className={previous ? 'size-5 rotate-180' : 'size-5'} fill="none">
          <path d="M8 5l5 5-5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    </button>
  );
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
  const own = c.role === 'player' ? c.characters.find(p => p.id === c.player_id) : undefined;
  const characters = own ? [own, ...c.characters.filter(p => p !== own)] : c.characters;
  const total = characters.length;
  const first = Math.min(start, Math.max(0, total - count));
  return (
    <div className="mt-auto border-t border-rule pt-3">
      <div className="flex min-h-11 items-center gap-1">
        <h4 className="mr-auto font-display font-semibold">Characters ({total})</h4>
        {total > count && <>
          <span aria-live="polite" className="text-xs text-ink-soft">{first + 1}–{first + count} of {total}</span>
        </>}
      </div>
      {!total && <p className="text-sm text-ink-soft">No characters yet.</p>}
      <ul ref={track} aria-label={c.name + ' characters'} className="mt-1 flex items-start gap-2">
        {characters.slice(first, first + count).map((p, index) => {
          const path = c.role === 'dm' ? '/api/players/' : `/api/campaigns/${c.id}/as-player/${c.player_id}/party/`;
          return (
            <li key={p.id} style={{ width: Math.min(148, (width - (count - 1) * 8) / count) }}
              className={`relative flex aspect-square min-w-0 flex-col items-center justify-center rounded-xl bg-paper-2 p-1 text-center ${p === own ? 'border-2 border-accent ring-2 ring-accent/20' : 'border border-rule'}`}>
              {p === own && <span className="absolute -top-2 left-2 rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-accent-ink">You</span>}
              <div className="relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-full border border-rule bg-card font-display text-xl">
                <span aria-hidden>{p.name.slice(0, 1)}</span>
                {p.has_portrait && <img alt="" loading="lazy" className="absolute inset-0 size-full object-cover"
                  src={path + p.id + '/portrait?v=' + encodeURIComponent(c.last_updated ?? '')} onError={e => { e.currentTarget.hidden = true; }} />}
              </div>
              <strong className="mt-1 w-full truncate text-sm" title={p.name}>{p.name}</strong>
              <span className="w-full truncate text-xs text-ink-soft" title={p.gender || undefined}>{p.gender || 'Unspecified'}</span>
              <span className="flex max-w-full gap-1 text-xs"><span className="truncate" title={p.class_name}>{p.class_name || 'No class'}</span><span className="shrink-0">· Lv {p.level ?? '—'}</span></span>
              {index === 0 && first > 0 && <PreviewArrow previous onClick={() => setStart(Math.max(0, first - count))} />}
              {index === count - 1 && first + count < total && <PreviewArrow onClick={() => setStart(first + count)} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CampaignCard({ c, active }: { c: CampaignPreview; active: boolean }) {
  const { me } = useAuth();
  const isDm = c.role === 'dm';
  return (
    <li aria-current={active ? 'true' : undefined} className={`card flex min-w-0 flex-col p-4 [overflow-wrap:anywhere] ${active ? 'ring-2 ring-accent' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-xl font-semibold">{c.name}</h3>
        {active && <span className="rounded-full bg-accent px-3 py-1 text-xs font-semibold text-accent-ink">Active</span>}
      </div>
      <p className="text-sm text-ink-soft">{isDm ? 'You are a DM' : 'You are a player'}</p>
      <dl className="my-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <div><dt className="text-xs text-ink-soft">Started</dt><dd>{when(c.created_at)}</dd></div>
        <div><dt className="text-xs text-ink-soft">Last activity</dt><dd>{when(c.last_updated, true)}</dd></div>
      </dl>
      <p className="text-sm">{c.description || 'No summary yet.'}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {!active && (isDm || !!c.player_id) && <button className="btn btn-primary"
          onClick={() => me && setActiveCampaign(me.id, c.id)}>Set Active</button>}
        {isDm && active && <Link className="btn btn-primary" to={`/c/${c.id}/dm`}>Open campaign</Link>}
        {(isDm || !!c.player_id) && <Link className="btn" to={`/campaigns/${c.id}/summary`}>View</Link>}
        {isDm && <Link className="btn" to={`/c/${c.id}/dm/settings`}>Manage</Link>}
        {!isDm && active && c.player_id && <Link className="btn btn-primary" to={`/c/${c.id}/p/${c.player_id}/home`}>Open campaign</Link>}
      </div>
      <div className="h-4" />
      {!isDm && !c.player_id ? <p className="text-sm text-ink-soft">You joined this campaign. Ask a DM to assign your character or bring one from Characters.</p> : <CharacterStrip c={c} />}
    </li>
  );
}

type Pending = { id: number; name: string; token: string };

function PendingRow({ campaign }: { campaign: Pending }) {
  const { refresh } = useAuth();
  const [open, setOpen] = useState(false);
  const m = useMutation();
  const url = `/api/campaigns/${campaign.id}/pending/${campaign.token}`;
  async function act(recover: boolean) {
    if (!recover && !window.confirm(`Permanently delete “${campaign.name}” and its backups? This cannot be undone.`)) return;
    await m.run(async () => {
      if (recover) await post(url + '/recover');
      else await del(url);
      await refresh();
    });
  }
  return (
    <li className="card p-3" onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}>
      <div className="flex items-center justify-between gap-3">
        <strong className="min-w-0 break-words">{campaign.name}</strong>
        <button type="button" className="btn size-11 shrink-0" aria-label={'Actions for ' + campaign.name}
          aria-expanded={open} onClick={() => setOpen(!open)}>
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20">
            <path d="M2 5h16M2 10h16M2 15h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      {open && <div className="mt-2 flex flex-wrap justify-end gap-2 border-t border-rule pt-2">
        <button className="btn" disabled={m.busy} onClick={() => void act(true)}>Recover</button>
        <button className="btn btn-danger" disabled={m.busy} onClick={() => void act(false)}>Delete now</button>
      </div>}
      <ErrorText>{m.error}</ErrorText>
    </li>
  );
}

export default function CampaignsPage() {
  const current = useCurrentCampaign();
  const pending = useQuery<Pending[]>('/api/pending-campaigns');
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
        <ul className="grid gap-3 md:grid-cols-2">{rows.map((c) => <CampaignCard key={c.id} c={c} active={current.cid === c.id} />)}</ul>
        {data && !data.length && <p className="text-ink-soft">No campaigns yet. Use <strong>Create New Campaign</strong> to start or import one. If a DM invited you, ask them to check they used this email address.</p>}
      </section>
      <ErrorText>{pending.error}</ErrorText>
      {!!pending.data?.length && <section className="space-y-3" aria-labelledby="pending-heading">
        <h2 id="pending-heading" className="font-display text-xl font-semibold">Pending deletion</h2>
        <ul className="space-y-2">{pending.data.map(c => <PendingRow key={c.token} campaign={c} />)}</ul>
      </section>}
    </div>
  );
}
