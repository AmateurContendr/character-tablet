import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, del, patch, post, useMutation } from '@/api/client';
import type { Me, MyCampaign } from '@/api/types';
import { Avatar } from '@/ui/components/Notifications';
import { ErrorText, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { useAuth } from '@/ui/auth';
import { Icon } from '@/ui/components/Icon';
import { API_BASE } from '@/config';
import { PALETTES, setMode, setPalette, useTheme } from '@/ui/theme';

/** Your account: user name, email (changed by confirming a link sent to the new address), and campaign recovery. */
export default function AccountPage() {
  const { me, refresh, signOut } = useAuth();
  const [params] = useSearchParams();
  if (!me) return null;
  return (
    <div className="space-y-3">
      <PageHeader title="Account settings" subtitle={`Signed in as ${me.username ?? me.email}`} />
      {params.get('email') === 'changed' && (
        <p className="card p-3 font-semibold text-good" role="status">Done: your account now uses {me.email}. Sign in with it or your user name.</p>
      )}
      <ProfileSection me={me} onDone={refresh} />
      <UsernameSection current={me.username ?? ''} onDone={refresh} />
      <EmailSection current={me.email} />
      <AppearanceSection />
      <ExportMyData />
      <RecoverSection onDone={refresh} />
      <Section title="Sign out">
        <button type="button" className="btn" onClick={() => void signOut()}><Icon name="back" size={18} /> Sign out</button>
      </Section>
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

function EmailSection({ current }: { current: string }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<{ to: string; delivery: string } | null>(null);
  const m = useMutation();
  return (
    <Section title="Email address">
      <p>Sign-in links go to <strong>{current}</strong>.</p>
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

function RecoverSection({ onDone }: { onDone: () => Promise<void> }) {
  const [key, setKey] = useState('');
  const m = useMutation();
  const nav = useNavigate();
  return (
    <Section title="Recover a campaign as DM">
      <p className="text-sm text-ink-soft">
        Locked out of your old account? Sign in with a new one, then enter the campaign’s <strong>DM recovery key</strong>{' '}
        (DMs make one under Campaign settings). The key works once. You can also ask another DM of the campaign to give
        your new account access, or ask the person who runs the server.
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

/** "Export my data": one ZIP with your campaigns (maps included, as map packs) and your characters. */
function ExportMyData() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Section title="Export my data">
      <p className="text-sm">
        Download one ZIP with every campaign you run (notes, characters, NPCs, items, lore, and every map as a map pack with its
        pins) and your characters in other people's campaigns. Restore it from Create New Campaign on the Campaign Library of any Character Tablet.
      </p>
      <p className="mt-2 rounded-lg border border-rule bg-paper-2 p-2 text-sm font-semibold" role="note">
        Maps may contain copyrighted artwork. Keep exports for personal use.
      </p>
      <button type="button" className="btn mt-2" disabled={busy} onClick={async () => {
        setBusy(true); setError('');
        try {
          const r = await fetch(`${API_BASE}/api/account/export`, { credentials: 'same-origin' });
          if (!r.ok) throw new Error(`The export failed (${r.status}).`);
          const name = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ?? 'character-tablet-export.zip';
          const a = document.createElement('a');
          a.href = URL.createObjectURL(await r.blob());
          a.download = name;
          a.click();
          URL.revokeObjectURL(a.href);
        } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
      }}><Icon name="download" size={18} /> {busy ? 'Preparing…' : 'Export my data'}</button>
      <ErrorText>{error}</ErrorText>
    </Section>
  );
}
