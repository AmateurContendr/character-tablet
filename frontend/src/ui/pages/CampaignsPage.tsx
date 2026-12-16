import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@/api/client';
import type { Campaign, PacksStatus, Player } from '@/api/types';
import { APP_NAME } from '@/config';
import { PageHeader } from '@/ui/components/PageHeader';
import { Icon, type IconName } from '@/ui/components/Icon';
import { ErrorText, FileButton, Loading } from '@/ui/components/common';
import { FILE_TYPES, importFile } from '@/ui/components/tabletFiles';
import { leaveCampaign } from '@/ui/layout/CampaignMenu';
import { useAuth } from '@/ui/auth';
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

/** One big, tappable action on the Home page. */
function Tile({ icon, title, text, to, children }: {
  icon: IconName; title: string; text: string; to?: string; children?: ReactNode;
}) {
  const body = (
    <>
      <span className="flex items-center gap-2 font-display text-lg font-semibold"><Icon name={icon} />{title}</span>
      <span className="text-sm text-ink-soft">{text}</span>
    </>
  );
  const cls = 'card flex min-h-[88px] flex-col items-start gap-1 p-4 text-left hover:border-accent focus-visible:outline-2';
  if (to) return <li><Link to={to} className={cls}>{body}</Link></li>;
  return <li className={cls}>{body}{children}</li>;
}

/**
 * Home: the page you land on when you aren't in a campaign. Your campaigns, Create campaign, Upload content pack,
 * Characters, Library, and Sign out at the top right. Opening it leaves the campaign you were last in.
 */
export default function CampaignsPage() {
  const { data, error, loading } = useQuery<Campaign[]>('/api/campaigns');
  const packs = useQuery<PacksStatus>('/api/compendium/packs');
  const { me, signOut, refresh } = useAuth();
  const up = useMutation();
  const [added, setAdded] = useState('');
  useEffect(() => { leaveCampaign(); }, []);
  const rows = [...(data ?? [])].sort((a, b) => (b.last_updated ?? '').localeCompare(a.last_updated ?? ''));
  const packCount = packs.data?.packs.length ?? 0;

  const upload = (f: File) => void up.run(() => importFile(f)).then((r) => {
    if (!r) return;
    if (r.kind !== 'pack') { setAdded('That file was a campaign or a backup, so it was imported as one. Find it under Your campaigns.'); void refresh(); }
    else setAdded(`Added the content pack “${r.pack?.name ?? f.name}”. Pick it when you create a campaign.`);
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Home"
        pinActions
        actions={<button type="button" className="btn" onClick={() => void signOut()} title={me ? `Signed in as ${me.username ?? me.email}` : undefined}><Icon name="back" size={18} /> Sign out</button>}
        subtitle={`${me?.display_name || me?.username ? `Welcome, ${me.display_name || me.username}. ` : ''}${APP_NAME}: campaign manager for the DM and players. Works with the 2024 SRD rules.`}
      />

      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="What would you like to do?">
        <Tile icon="plus" title="Create campaign" text="Start a new campaign or import a .tablet file. You become its DM." to="/campaigns/new" />
        <Tile icon="upload" title="Upload content pack" text={`Add a ${FILE_TYPES.pack} file to your account. ${packCount ? `${packCount} installed.` : 'None installed yet.'}`}>
          <span className="mt-2 flex flex-wrap gap-2">
            <FileButton label="Upload content pack" accept=".tabletpack,.json,.zip" className="btn btn-primary" disabled={up.busy} onFile={upload}>
              {up.busy ? 'Uploading…' : 'Choose a file'}
            </FileButton>
            {packCount > 0 && <Link className="btn" to="/account">Manage packs</Link>}
          </span>
        </Tile>
        <Tile icon="users" title="Characters" text="Create or manage your characters, and bring them into compatible campaigns." to="/characters" />
        <Tile icon="search" title="Library" text="Spells, creatures, weapons, items, food and your homebrew." to="/compendium/creatures" />
      </ul>
      {added && <p role="status" className="text-sm font-semibold">{added}</p>}
      <ErrorText>{up.error}</ErrorText>

      <section aria-labelledby="campaigns-h" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="campaigns-h" className="font-display text-xl font-semibold">Your campaigns{data ? ` (${data.length})` : ''}</h2>
          {rows.length > 0 && <Link className="btn" to="/campaigns/all">View all as a table</Link>}
        </div>
        {loading && <Loading what="Loading campaigns" />}
        {error && (
          <div className="card p-4" role="alert">
            <p className="font-semibold text-bad">Can’t reach the back end ({error}).</p>
            <p className="mt-1 text-sm">Start it with <code>uv run uvicorn app.main:app</code> in <code>backend/</code> (see README).</p>
          </div>
        )}
        <ul className="grid gap-3 md:grid-cols-2">{rows.map((c) => <CampaignCard key={c.id} c={c} />)}</ul>
        {data && !data.length && <p className="text-ink-soft">No campaigns yet. Use <strong>Create campaign</strong> to start or import one. If a DM invited you, ask them to check they used this email address.</p>}
      </section>
      <p className="text-sm text-ink-soft">Locked out of a campaign you ran? <Link className="underline" to="/account">Use its DM recovery key</Link> in Account settings.</p>
    </div>
  );
}
