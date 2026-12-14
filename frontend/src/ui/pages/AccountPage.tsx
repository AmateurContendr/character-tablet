import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { post, useMutation } from '@/api/client';
import type { MyCampaign } from '@/api/types';
import { ErrorText, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { useAuth } from '@/ui/auth';

/** Your account: user name, email (changed by confirming a link sent to the new address), and campaign recovery. */
export default function AccountPage() {
  const { me, refresh } = useAuth();
  const [params] = useSearchParams();
  if (!me) return null;
  return (
    <div className="space-y-3">
      <PageHeader title="Account settings" subtitle={`Signed in as ${me.username ?? me.email}`} />
      {params.get('email') === 'changed' && (
        <p className="card p-3 font-semibold text-good" role="status">Done: your account now uses {me.email}. Sign in with it or your user name.</p>
      )}
      <UsernameSection current={me.username ?? ''} onDone={refresh} />
      <EmailSection current={me.email} />
      <RecoverSection onDone={refresh} />
    </div>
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
