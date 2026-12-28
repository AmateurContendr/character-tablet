import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, del, patch, post, useMutation, useQuery } from '@/api/client';
import type { Me, MyCampaign } from '@/api/types';
import { Avatar } from '@/ui/components/Notifications';
import { ErrorText, FileButton, Section, Tabs } from '@/ui/components/common';
import { download, FILE_TYPES, IMPORT_ACCEPT, importFile, type ImportResult } from '@/ui/components/tabletFiles';
import { AdminPanel } from './AdminPanel';
import { FriendsPanel } from './Friends';
import { PageHeader } from '@/ui/components/PageHeader';
import { useAuth } from '@/ui/auth';
import { Icon } from '@/ui/components/Icon';
import { DELETED_NOTE_KEY } from '@/config';
import { PALETTES, setMode, setPalette, useTheme } from '@/ui/theme';

/**
 * Your account, in tabs. Settings: user name, email (changed by confirming a link sent to the new address),
 * campaign recovery and the rest. Friends: your friends list, friend requests and campaign invites from friends.
 * Admin (Admins only): who can create campaigns.
 */
export default function AccountPage({ tab = 'settings' }: { tab?: 'settings' | 'friends' | 'admin' }) {
  const { me, refresh, signOut } = useAuth();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const pending = useQuery<{ incoming: unknown[] }>(me ? '/api/friends' : null).data?.incoming.length ?? 0;
  const invites = useQuery<unknown[]>(me ? '/api/invites' : null).data?.length ?? 0;
  if (!me) return null;
  const waiting = pending + invites;
  return (
    <div className="space-y-3">
      <PageHeader title="Account settings" subtitle={`Signed in as ${me.username ?? me.email}`} />
      <Tabs label="Account" value={tab} onChange={(t) => nav(t === 'settings' ? '/account' : `/account/${t}`)}
        tabs={[{ id: 'settings', label: 'Settings' }, { id: 'friends', label: waiting ? `Friends (${waiting})` : 'Friends' },
          ...(me.is_admin ? [{ id: 'admin' as const, label: 'Admin' }] : [])]} />
      {tab === 'friends' ? <FriendsPanel /> : tab === 'admin' ? (me.is_admin ? <AdminPanel /> : <p className="card p-4">Only an Admin can open this page.</p>) : <>
      {params.get('reactivated') && (
        <p className="card p-3 font-semibold text-good" role="status">Welcome back: your account is no longer being deleted.</p>
      )}
      {params.get('email') === 'changed' && (
        <p className="card p-3 font-semibold text-good" role="status">Done: your account now uses {me.email}. Sign in with it or your user name.</p>
      )}
      <ProfileSection me={me} onDone={refresh} />
      <UsernameSection current={me.username ?? ''} onDone={refresh} />
      <EmailSection current={me.email} gate={!!me.gate} />
      <AppearanceSection />
      <ImportExportSection me={me} onDone={refresh} />
      <RecoveryKeys campaigns={me.campaigns.filter(c => c.role === 'dm' && !c.co_dm)} />
      <RecoverSection onDone={refresh} />
      <Section title="Sign out">
        <button type="button" className="btn" onClick={() => void signOut()}><Icon name="back" size={18} /> Sign out</button>
      </Section>
      <DeleteAccountSection username={me.username ?? ''} onDeleted={signOut} />
      </>}
    </div>
  );
}

/** Profile picture (shown top right with your notification count), preferred name, and your user ID. */
function ProfileSection({ me, onDone }: { me: Me; onDone: () => Promise<void> }) {
  const [name, setName] = useState(me.display_name);
  const [saved, setSaved] = useState(false);
  const m = useMutation();
  const upload = (f: File) => m.run(() => { const fd = new FormData(); fd.append('file', f); return api('/api/auth/me/avatar', { method: 'POST', body: fd }); }).then(onDone);
  return (
    <Section title="Profile">
      <div className="flex flex-wrap items-center gap-4">
        <Avatar me={me} size={72} />
        <div className="space-y-2">
          <p className="text-sm">Your user ID is <strong>#{me.id}</strong>. A DM can add you to a campaign with it.</p>
          <div className="flex flex-wrap gap-2">
            <label className="btn cursor-pointer">
              <Icon name="upload" size={18} /> {me.avatar ? 'Change picture' : 'Add a picture'}
              <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="sr-only"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }} />
            </label>
            {me.avatar && <button type="button" className="btn btn-ghost" disabled={m.busy} onClick={() => void m.run(() => del('/api/auth/me/avatar')).then(onDone)}>Remove picture</button>}
          </div>
        </div>
      </div>
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => {
        e.preventDefault(); setSaved(false);
        void m.run(() => patch('/api/auth/me', { display_name: name.trim() })).then(async (r) => { if (r) { await onDone(); setSaved(true); } });
      }}>
        <div className="min-w-[14rem] flex-1">
          <label className="label" htmlFor="acct-preferred">Preferred name</label>
          <input id="acct-preferred" className="field mt-1" maxLength={120} value={name} onChange={(e) => { setName(e.target.value); setSaved(false); }} />
        </div>
        <button className="btn btn-primary" disabled={m.busy || !name.trim() || name.trim() === me.display_name}>Save name</button>
      </form>
      {saved && <p className="mt-2 text-sm text-good" role="status">Saved.</p>}
      <ErrorText>{m.error}</ErrorText>
    </Section>
  );
}

function UsernameSection({ current, onDone }: { current: string; onDone: () => Promise<void> }) {
  const [name, setName] = useState(current);
  const m = useMutation();
  const [saved, setSaved] = useState(false);
  return (
    <Section title="User name">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
        e.preventDefault(); setSaved(false);
        void m.run(() => post('/api/auth/username', { username: name.trim() })).then(async (r) => { if (r) { await onDone(); setSaved(true); } });
      }}>
        <div className="min-w-[14rem] flex-1">
          <label className="label" htmlFor="acct-username">User name</label>
          <input id="acct-username" className="field mt-1" autoCapitalize="none" spellCheck={false} maxLength={24} value={name} onChange={(e) => { setName(e.target.value); setSaved(false); }} />
        </div>
        <button className="btn btn-primary" disabled={m.busy || name.trim().length < 2 || name.trim() === current}>Change user name</button>
      </form>
      {saved && <p className="mt-2 text-sm text-good" role="status">Saved. Sign in with your new user name from now on.</p>}
      <ErrorText>{m.error}</ErrorText>
    </Section>
  );
}

function EmailSection({ current, gate }: { current: string; gate: boolean }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<{ to: string; delivery: string } | null>(null);
  const m = useMutation();
  return (
    <Section title="Email address">
      <p>{gate ? 'You sign in with' : 'Sign-in links go to'} <strong>{current}</strong>.</p>
      {!sent ? (
        <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(e) => {
          e.preventDefault();
          void m.run(() => post<{ delivery: string }>('/api/auth/change-email', { email: email.trim() })).then((r) => r && setSent({ to: email.trim(), delivery: r.delivery }));
        }}>
          <div className="min-w-[14rem] flex-1">
            <label className="label" htmlFor="acct-email">New email address</label>
            <input id="acct-email" type="email" autoComplete="email" required className="field mt-1" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <button className="btn btn-primary" disabled={m.busy || !email.trim()}>Change email</button>
        </form>
      ) : (
        <div className="mt-2 space-y-2" role="status">
          <p>
            {sent.delivery === 'email'
              ? <>We sent a confirmation link to <strong>{sent.to}</strong>.</>
              : <>The confirmation link for <strong>{sent.to}</strong> is in the <strong>Back end</strong> window (no email server is set up).</>}
            {' '}Open it to finish. Until then your email stays {current}. The old address gets a note once it’s changed.
          </p>
          <button className="btn" onClick={() => setSent(null)}>Use a different address</button>
        </div>
      )}
      <ErrorText>{m.error}</ErrorText>
    </Section>
  );
}

function RecoveryKeys({ campaigns }: { campaigns: MyCampaign[] }) {
  const [selected, setSelected] = useState<number | null>(null);
  const campaign = campaigns.find(c => c.id === selected) ?? campaigns[0];
  if (!campaign) return null;
  return (
    <Section title="DM recovery key">
      <label className="label" htmlFor="key-campaign">Campaign</label>
      <select id="key-campaign" className="field mt-1" value={campaign.id} onChange={e => setSelected(Number(e.target.value))}>
        {campaigns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <RecoveryKeySection key={campaign.id} cid={campaign.id} />
    </Section>
  );
}

/** A DM recovery key: if every DM is locked out of their account, entering it from any account makes that account
 * a DM again. Shown once; only a hash is stored. */
function RecoveryKeySection({ cid }: { cid: number }) {
  const { data: status, error } = useQuery<{ exists: boolean; created_at: string | null }>(`/api/campaigns/${cid}/recovery-key`);
  const [key, setKey] = useState('');
  const m = useMutation();
  return (
    <div className="mt-3">
      <p className="text-sm text-ink-soft">
        If you lose access to your email, sign in with a new account and enter this key under Account settings to become
        the DM of this campaign again. Your old account becomes a Co-DM. Keep the key safe and private: a DM who has it
        can take over the campaign. It works once.
      </p>
      <p className="mt-2">{!status ? null : status.exists ? `A key exists (made ${new Date(status.created_at ?? '').toLocaleDateString()}).` : 'No key yet.'}</p>
      {key && (
        <div className="mt-2 rounded-lg border-2 border-accent p-3" role="status">
          <p className="text-sm font-semibold">Your new key. Write it down now: it won’t be shown again.</p>
          <p className="mt-1 select-all break-all font-mono text-lg font-bold" aria-label="Recovery key">{key}</p>
          <button className="btn mt-2" onClick={() => void navigator.clipboard?.writeText(key)}>Copy</button>
        </div>
      )}
      <button className="btn mt-2" disabled={m.busy || !status} onClick={() => {
        if (status?.exists && !confirm('Make a new key? The old one will stop working.')) return;
        void m.run(() => post<{ key: string }>(`/api/campaigns/${cid}/recovery-key`)).then((r) => r && setKey(r.key));
      }}>{status?.exists ? 'Make a new key' : 'Make a recovery key'}</button>
      <ErrorText>{error || m.error}</ErrorText>
    </div>
  );
}

function RecoverSection({ onDone }: { onDone: () => Promise<void> }) {
  const [key, setKey] = useState('');
  const m = useMutation();
  const nav = useNavigate();
  return (
    <Section title="Recover a campaign as DM">
      <p className="text-sm text-ink-soft">
        Locked out of your old account? Sign in with a new one, then enter the campaign’s <strong>DM recovery key</strong>{' '}
        (DMs make one under Account settings). The key works once. You can also ask the person who runs the
        server. An Admin has to let the new account create campaigns first.
      </p>
      <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(e) => {
        e.preventDefault();
        void m.run(() => post<MyCampaign>('/api/auth/recover-campaign', { key: key.trim() })).then(async (c) => { if (c) { await onDone(); nav(`/c/${c.id}/dm`); } });
      }}>
        <div className="min-w-[14rem] flex-1">
          <label className="label" htmlFor="acct-key">DM recovery key</label>
          <input id="acct-key" className="field mt-1 font-mono uppercase" autoCapitalize="characters" spellCheck={false} autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" />
        </div>
        <button className="btn btn-primary" disabled={m.busy || key.trim().length < 4}>Recover campaign</button>
      </form>
      <ErrorText>{m.error}</ErrorText>
    </Section>
  );
}

/** Dark mode and color theme. Saved on this device, so each phone or computer can look its own way. */
function AppearanceSection() {
  const { mode, palette } = useTheme();
  return (
    <Section title="Appearance">
      <label className="flex min-h-[44px] items-center gap-3 font-semibold">
        <input type="checkbox" role="switch" className="h-6 w-6 accent-[var(--accent)]" checked={mode === 'dark'} onChange={(e) => setMode(e.target.checked ? 'dark' : 'light')} />
        Dark mode
      </label>
      <fieldset className="mt-3">
        <legend className="label">Color theme</legend>
        <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {PALETTES.map((p) => (
            <label key={p.id} className={`flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border-2 px-2 py-1 font-semibold ${palette === p.id ? 'border-accent' : 'border-rule'}`}>
              <input type="radio" name="palette" className="h-5 w-5 accent-[var(--accent)]" value={p.id} checked={palette === p.id} onChange={() => setPalette(p.id)} />
              <span className="flex overflow-hidden rounded border border-line" aria-hidden="true">
                {p.swatch.map((c) => <span key={c} className="block h-6 w-4" style={{ background: c }} />)}
              </span>
              {p.label}
            </label>
          ))}
        </div>
      </fieldset>
      <p className="mt-2 text-sm text-ink-soft">Saved on this device. Every theme works in light and dark mode.</p>
    </Section>
  );
}

/**
 * Import & export: the one place files come in. Import takes any Dragon Tablet file (.tablet campaign,
 * .tabletbackup from Export my data, .tabletpack content pack) and works out which it is from what's inside.
 * Exports give each kind its own extension.
 */
function ImportExportSection({ me, onDone }: { me: Me; onDone: () => Promise<void> }) {
  const m = useMutation();
  const [result, setResult] = useState<ImportResult | null>(null);
  const [dl, setDl] = useState<{ busy: boolean; error: string }>({ busy: false, error: '' });
  const dmOf = me.campaigns.filter((c) => c.role === 'dm');
  const [cid, setCid] = useState<number | ''>(dmOf[0]?.id ?? '');
  // Every pack on the account, switched-off ones too: they can still be exported or removed.
  const packs = useQuery<{ key: string; name: string; disabled: boolean }[]>('/api/compendium/installations').data ?? [];
  const rm = useMutation();
  const get = (path: string, fallback: string) => {
    setDl({ busy: true, error: '' });
    download(path, fallback).then(() => setDl({ busy: false, error: '' }), (e: unknown) => setDl({ busy: false, error: e instanceof Error ? e.message : String(e) }));
  };
  return (
    <Section title="Import & export">
      <div className="space-y-2">
        <h3 className="font-display font-semibold">Import</h3>
        <p className="text-sm">
          One button for every Dragon Tablet file: a campaign (<code>{FILE_TYPES.campaign}</code>), a backup from Export my data
          (<code>{FILE_TYPES.backup}</code>) or a content pack (<code>{FILE_TYPES.pack}</code>) with its pictures, maps, trackers, factions
          and commission menus. Older <code>.json</code> and <code>.zip</code> exports work too.
        </p>
        <FileButton label="Import a file" accept={IMPORT_ACCEPT} className="btn btn-primary" disabled={m.busy}
          onFile={(f) => { setResult(null); void m.run(() => importFile(f)).then(async (r) => { if (r) { setResult(r); await onDone(); } }); }}>
          <Icon name="upload" size={18} /> {m.busy ? 'Importing…' : 'Import a file'}
        </FileButton>
        {result && <ImportDone result={result} />}
        <ErrorText>{m.error}</ErrorText>
      </div>
      <div className="mt-4 space-y-3 border-t border-rule pt-3">
        <h3 className="font-display font-semibold">Export</h3>
        <div>
          <p className="text-sm">
            <strong>Export my data</strong> (<code>{FILE_TYPES.backup}</code>): every campaign you run, with its maps and pins, your characters in
            other people's campaigns, your characters from Home › Characters, and the homebrew you made in the Library.
          </p>
          <button type="button" className="btn mt-1" disabled={dl.busy} onClick={() => get('/api/account/export', `dragon-tablet${FILE_TYPES.backup}`)}>
            <Icon name="download" size={18} /> {dl.busy ? 'Preparing…' : 'Export my data'}
          </button>
        </div>
        {dmOf.length > 0 && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[12rem] flex-1">
              <label className="label" htmlFor="export-campaign">One campaign (<code>{FILE_TYPES.campaign}</code>, maps included)</label>
              <select id="export-campaign" className="field mt-1" value={cid} onChange={(e) => setCid(Number(e.target.value))}>
                {dmOf.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <button type="button" className="btn" disabled={dl.busy || cid === ''} onClick={() => get(`/api/campaigns/${cid}/file`, `campaign${FILE_TYPES.campaign}`)}>
              <Icon name="download" size={18} /> Export campaign
            </button>
          </div>
        )}
        {packs.length > 0 && (
          <div>
            <p className="text-sm">Your content packs (<code>{FILE_TYPES.pack}</code>): export one to take it to another device, or remove it from your account (campaigns that use it keep it until their DM unticks it).</p>
            <ul className="mt-1 space-y-1">
              {packs.map((p) => (
                <li key={p.key} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 text-sm"><strong>{p.name}</strong>{p.disabled && <span className="text-ink-soft"> (switched off)</span>}</span>
                  <button type="button" className="btn" disabled={dl.busy} onClick={() => get(`/api/compendium/packs/${p.key}/file`, `pack${FILE_TYPES.pack}`)}>
                    <Icon name="download" size={18} /> Export<span className="sr-only"> {p.name}</span>
                  </button>
                  <button type="button" className="btn btn-danger" disabled={rm.busy}
                    onClick={() => { if (confirm(`Remove ${p.name} from your account?`)) void rm.run(() => del(`/api/compendium/packs/${p.key}`)); }}>
                    Remove<span className="sr-only"> {p.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="rounded-lg border border-rule bg-paper-2 p-2 text-sm font-semibold" role="note">
          Maps and pictures may contain copyrighted artwork. Keep exports and content packs for personal use.
        </p>
        <ErrorText>{dl.error}</ErrorText>
        <ErrorText>{rm.error}</ErrorText>
      </div>
    </Section>
  );
}

function ImportDone({ result }: { result: ImportResult }) {
  if (result.kind === 'pack' && result.pack) {
    const c = result.pack.counts;
    const parts = (['spells', 'weapons', 'items', 'creatures', 'calendars', 'maps', 'trackers', 'factions', 'commission_menus', 'bastion_rules', 'creature_pictures'] as const)
      .filter((k) => c[k]).map((k) => `${c[k]} ${k.replace('_', ' ')}`);
    return (
      <p role="status" className="text-sm text-good">
        Added the content pack <strong>{result.pack.name}</strong> to your account{parts.length ? `: ${parts.join(', ')}` : ''}. Tick it in a campaign’s settings (or when you create one) to use it there. Its entries are in the{' '}
        <Link className="underline" to="/compendium">Library</Link>; add its maps, factions, trackers and menus from each campaign.
      </p>
    );
  }
  if (result.kind === 'book' && result.book) {
    return (
      <p role="status" className="text-sm text-good">
        Added <Link className="underline" to={`/compendium/books/${result.book.id}`}>{result.book.title}</Link> to Library › My books. Only you can read it.
      </p>
    );
  }
  return (
    <div role="status" className="text-sm text-good">
      <p>{result.kind === 'backup' ? 'Restored' : 'Imported'} {result.campaigns.length === 1 ? 'a campaign' : `${result.campaigns.length} campaigns`}. You are their DM:</p>
      <ul className="list-disc pl-5">
        {result.campaigns.map((c) => <li key={c.id}><Link className="underline" to={`/c/${c.id}/dm`}>{c.name}</Link></li>)}
      </ul>
    </div>
  );
}

type DeletePlan = {
  grace_days: number;
  campaigns_deleted: { id: number; name: string }[];
  campaigns_left: { id: number; name: string }[];
  characters_kept: { id: number; name: string; campaign: string }[];
};

/**
 * "Delete my account": shows what goes with it, then needs the user name typed to confirm. The account is kept for
 * 10 days (signed out everywhere); signing in again during that time keeps it.
 */
function DeleteAccountSection({ username, onDeleted }: { username: string; onDeleted: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const plan = useQuery<DeletePlan>(open ? '/api/account/delete-plan' : null).data;
  const m = useMutation();
  const nav = useNavigate();
  const matches = typed.trim().toLowerCase() === username.toLowerCase();
  return (
    <Section title="Delete my account">
      {!open ? (
        <>
          <p className="text-sm">
            Remove this account from this server, for example one made with a mistyped email. It is kept for 10 days
            first: sign in again before then and it comes back as it was.
          </p>
          <button type="button" className="btn btn-danger mt-2" onClick={() => setOpen(true)}>Delete my account…</button>
        </>
      ) : (
        <form className="space-y-2" onSubmit={(e) => {
          e.preventDefault();
          void m.run(() => post<{ delete_after: string }>('/api/account/delete', { confirm: typed.trim() })).then(async (r) => {
            if (!r) return;
            try { sessionStorage.setItem(DELETED_NOTE_KEY, r.delete_after); } catch { /* storage may be unavailable */ }
            await onDeleted(); nav('/');
          });
        }}>
          {!plan ? <p className="text-sm text-ink-soft" role="status">Checking what goes with it…</p> : (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              <li>You’ll be signed out on every device. After <strong>{plan.grace_days} days</strong> the account is deleted for good. Sign in before then to keep it.</li>
              <li>
                {plan.campaigns_deleted.length
                  ? <><strong>Deleted with it</strong> after the {plan.grace_days} days (you run them with no Co-DM): {plan.campaigns_deleted.map((c) => c.name).join(', ')}.</>
                  : <>No campaign is deleted: you run none without a Co-DM.</>}
              </li>
              {plan.campaigns_left.length > 0 && <li>You leave {plan.campaigns_left.map((c) => c.name).join(', ')}. A Co-DM stays, and takes over as DM if you were the DM.</li>}
              {plan.characters_kept.length > 0 && (
                <li>Your characters stay with their DM: {plan.characters_kept.map((c) => `${c.name} (${c.campaign})`).join(', ')}.</li>
              )}
              <li>Your bookmarks, notifications and profile picture go too. Once the {plan.grace_days} days are over, this can’t be undone.</li>
            </ul>
          )}
          <p className="rounded-lg border border-rule bg-paper-2 p-2 text-sm" role="note">Want a copy first? Use <strong>Export my data</strong> under Import &amp; export above.</p>
          <div>
            <label className="label" htmlFor="acct-delete">Type your user name, <strong>{username}</strong>, to confirm</label>
            <input id="acct-delete" className="field mt-1" autoCapitalize="none" spellCheck={false} autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-danger" disabled={m.busy || !plan || !matches}>{m.busy ? 'Deleting…' : 'Delete my account'}</button>
            <button type="button" className="btn btn-ghost" onClick={() => { setOpen(false); setTyped(''); }}>Cancel</button>
          </div>
          <ErrorText>{m.error}</ErrorText>
        </form>
      )}
    </Section>
  );
}
