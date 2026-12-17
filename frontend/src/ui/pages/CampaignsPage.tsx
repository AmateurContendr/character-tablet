import { useCallback, useEffect, useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@/api/client';
import type { Campaign, PacksStatus, Player } from '@/api/types';
import { APP_NAME } from '@/config';
import { BottomSheet } from '@/ui/components/BottomSheet';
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

/**
 * One of the four equal Home tiles (owner, 2026-12-17). Only the icon and title show; the one-line hint appears when
 * a mouse hovers the tile or the keyboard focuses it, and the tile lights up and grows a little. Phones have no
 * hover, so there the hint stays hidden and a tap acts straight away. Screen readers always get the hint as the
 * tile's description.
 */
function Tile({ icon, title, text, to, onClick }: {
  icon: IconName; title: string; text: string; to?: string; onClick?: () => void;
}) {
  const hintId = useId();
  const body = (
    <>
      <span className="flex flex-col items-center gap-1 font-display text-lg font-semibold leading-tight md:flex-row md:gap-2"><Icon name={icon} />{title}</span>
      <span
        id={hintId}
        aria-hidden
        className="hidden max-h-0 overflow-hidden text-center text-sm text-ink-soft opacity-0 transition-all duration-200 md:block group-hover:max-h-16 group-hover:opacity-100 group-focus-visible:max-h-16 group-focus-visible:opacity-100"
      >
        {text}
      </span>
    </>
  );
  const cls = 'group card flex h-24 w-full flex-col items-center justify-center gap-1 px-3 py-2 text-center text-accent transition duration-200 md:h-32 '
    + 'hover:z-10 hover:scale-[1.04] hover:border-accent hover:bg-accent/5 hover:shadow-lg '
    + 'focus-visible:z-10 focus-visible:scale-[1.04] focus-visible:border-accent focus-visible:bg-accent/5 focus-visible:shadow-lg '
    + 'motion-reduce:hover:scale-100 motion-reduce:focus-visible:scale-100';
  return (
    <li className="relative">
      {to
        ? <Link to={to} className={cls} aria-describedby={hintId}>{body}</Link>
        : <button type="button" className={cls} aria-describedby={hintId} aria-haspopup="dialog" onClick={onClick}>{body}</button>}
    </li>
  );
}

/** The Content Packs tile's prompt: upload a pack file, or go and manage the installed ones. */
function PacksSheet({ open, onClose, packCount, busy, error, onFile }: {
  open: boolean; onClose: () => void; packCount: number; busy: boolean; error?: string | null; onFile: (f: File) => void;
}) {
  return (
    <BottomSheet open={open} onClose={onClose} title="Content packs">
      <p className="text-sm text-ink-soft">
        Add a <code>{FILE_TYPES.pack}</code> file to your account, or manage the ones you have.{' '}
        {packCount ? `${packCount} installed.` : 'None installed yet.'}
      </p>
      <div className="mt-3 flex flex-wrap gap-2 pb-1">
        <FileButton label="Upload content pack" accept=".tabletpack,.json,.zip" className="btn btn-primary" disabled={busy} onFile={onFile}>
          <Icon name="upload" size={18} /> {busy ? 'Uploading…' : 'Choose a file to upload'}
        </FileButton>
        <Link className="btn" to="/account">Manage packs</Link>
      </div>
      <ErrorText>{error}</ErrorText>
    </BottomSheet>
  );
}

/**
 * Home: the page you land on when you aren't in a campaign. Four equal tiles (Create campaign | Characters,
 * Library | Content Packs), your campaigns, and Sign out at the top right. Opening it leaves the campaign you were last in.
 */
export default function CampaignsPage() {
  const { data, error, loading } = useQuery<Campaign[]>('/api/campaigns');
  const packs = useQuery<PacksStatus>('/api/compendium/packs');
  const { me, signOut, refresh } = useAuth();
  const up = useMutation();
  const [added, setAdded] = useState('');
  const [packsOpen, setPacksOpen] = useState(false);
  const closePacks = useCallback(() => setPacksOpen(false), []);
  useEffect(() => { leaveCampaign(); }, []);
  const rows = [...(data ?? [])].sort((a, b) => (b.last_updated ?? '').localeCompare(a.last_updated ?? ''));
  const packCount = packs.data?.packs.length ?? 0;

  const upload = (f: File) => void up.run(() => importFile(f)).then((r) => {
    if (!r) return;
    setPacksOpen(false);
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

      <ul className="grid grid-cols-2 gap-3" aria-label="What would you like to do?">
        <Tile icon="plus" title="Create campaign" text="Start a new campaign or import a .tablet file. You become its DM." to="/campaigns/new" />
        <Tile icon="users" title="Characters" text="Create or manage your characters, and bring them into compatible campaigns." to="/characters" />
        <Tile icon="search" title="Library" text="Spells, creatures, weapons, items, food and your homebrew." to="/compendium/creatures" />
        <Tile icon="upload" title="Content Packs" text={`Upload a ${FILE_TYPES.pack} file or manage your packs. ${packCount ? `${packCount} installed.` : 'None installed yet.'}`} onClick={() => setPacksOpen(true)} />
      </ul>
      <PacksSheet open={packsOpen} onClose={closePacks} packCount={packCount} busy={up.busy} error={up.error} onFile={upload} />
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
