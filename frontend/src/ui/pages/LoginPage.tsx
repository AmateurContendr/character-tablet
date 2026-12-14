import { useState } from 'react';
import { ApiError, post, useQuery } from '@/api/client';
import type { AuthConfig } from '@/api/types';
import { APP_NAME } from '@/config';
import { ErrorText } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';

/** Password-free sign-in: ask for a one-time link. */
export default function LoginPage() {
  const config = useQuery<AuthConfig>('/api/auth/config').data;
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<{ email: string; delivery: 'email' | 'console' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await post<{ delivery: 'email' | 'console' }>('/api/auth/request-link', { email });
      setSent({ email: email.trim(), delivery: r.delivery });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reach the back end. Is it running?');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md space-y-4">
      <PageHeader title={`Sign in to ${APP_NAME}`} subtitle="No password: we send you a one-time sign-in link." />
      {!sent ? (
        <form className="card space-y-3 p-4" onSubmit={submit}>
          <div>
            <label className="label" htmlFor="email">Email address</label>
            <input id="email" type="email" autoComplete="email" required className="field mt-1" value={email}
              onChange={(e) => setEmail(e.target.value)} />
          </div>
          <button className="btn btn-primary w-full" disabled={busy || !email.trim()}>
            {busy ? 'Sending…' : 'Send me a sign-in link'}
          </button>
          <ErrorText>{error}</ErrorText>
          {config?.delivery === 'console' && (
            <p className="text-sm text-ink-soft">
              This server has no email set up, so the link will appear in the <strong>Back end</strong> window on the
              computer running the app.
            </p>
          )}
          {config && !config.signups && (
            <p className="text-sm text-ink-soft">Only people a DM has invited can sign in on this server.</p>
          )}
        </form>
      ) : (
        <div className="card space-y-3 p-4" role="status">
          {sent.delivery === 'email' ? (
            <p>If <strong>{sent.email}</strong> can sign in here, a link is on its way. Open it on this device. It works once and expires in 15 minutes.</p>
          ) : (
            <p>Your sign-in link is in the <strong>Back end</strong> window (no email server is set up). Copy it into this browser. It works once and expires in 15 minutes.</p>
          )}
          <button className="btn" onClick={() => setSent(null)}>Use a different email</button>
        </div>
      )}
    </div>
  );
}
