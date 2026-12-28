import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, post, useQuery } from '@/api/client';
import type { AuthConfig } from '@/api/types';
import { AFTER_SIGN_IN_KEY, APP_NAME, DELETED_NOTE_KEY } from '@/config';
import { ErrorText, Loading } from '@/ui/components/common';
import { GatePanel } from '@/ui/components/GatePanel';
import { PageHeader } from '@/ui/components/PageHeader';

/**
 * Password-free sign-in with an email address or a user name. An email with no account gets a create-account
 * link instead; the account is finished by choosing a user name (ChooseUsername). On an invite page, `invite` is the
 * invite link's token: the sign-in link then returns to the invite (and works even when sign-ups are closed).
 */
export default function LoginPage({ invite }: { invite?: string } = {}) {
  const { data: config, loading } = useQuery<AuthConfig>('/api/auth/config');
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<{ email: string; delivery: 'email' | 'console'; newAccount: boolean } | null>(null);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Just pressed "Delete my account": say when it goes for good (once; reading it forgets it).
  const [deletedOn] = useState(() => { try { return sessionStorage.getItem(DELETED_NOTE_KEY); } catch { return null; } });
  useEffect(() => { try { sessionStorage.removeItem(DELETED_NOTE_KEY); } catch { /* storage may be unavailable */ } }, []);

  /** After sign-in, go back to the invite page this was opened from (or home). */
  function rememberInvite() {
    try {
      if (invite) localStorage.setItem(AFTER_SIGN_IN_KEY, `/invite/${invite}`); else localStorage.removeItem(AFTER_SIGN_IN_KEY);
    } catch { /* storage may be unavailable */ }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await post<{ delivery: 'email' | 'console'; new_account: boolean }>('/api/auth/request-link', { identifier: email, invite, remember });
      rememberInvite();
      setSent({ email: email.trim(), delivery: r.delivery, newAccount: r.new_account });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reach the back end. Is it running?');
    } finally {
      setBusy(false);
    }
  }

  if (loading && !config) return <Loading />;
  if (config?.gate) {
    return (
      <div className="mx-auto max-w-md space-y-4">
        {!invite && <PageHeader title={APP_NAME} />}
        <GatePanel gate={config.gate} invite={invite} />
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-md space-y-4">
      <PageHeader title={sent?.newAccount ? 'Create your account' : `Sign in to ${APP_NAME}`}
        subtitle={sent?.newAccount ? 'Almost there: open the link, then choose a user name.' : config?.google ? 'No password: we send you a one-time sign-in link, or use your Google account.' : 'No password: we send you a one-time sign-in link.'} />
      {deletedOn && (
        <p className="card p-3 text-sm" role="status">
          Your account is signed out and will be deleted on <strong>{new Date(deletedOn).toLocaleDateString()}</strong>.
          Changed your mind? Sign in before then to keep it.
        </p>
      )}
      {!sent ? (
        <form className="card space-y-3 p-4" onSubmit={submit}>
          <div>
            <label className="label" htmlFor="email">Email or user name</label>
            <input id="email" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} required className="field mt-1" value={email}
              onChange={(e) => setEmail(e.target.value)} />
            <p className="mt-1 text-sm text-ink-soft">New here? Enter your email address to create an account.</p>
          </div>
          <div>
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 font-semibold">
              <input type="checkbox" className="h-5 w-5" checked={remember} aria-describedby="remember-help"
                onChange={(e) => setRemember(e.target.checked)} /> Remember me
            </label>
            <p id="remember-help" className="text-sm text-ink-soft">
              {remember ? 'You stay signed in on this device for 90 days.'
                : 'You are signed out when the browser closes, or after 24 hours. Best on a shared device.'}
            </p>
          </div>
          <button className="btn btn-primary w-full" disabled={busy || !email.trim()}>
            {busy ? 'Sending…' : 'Send me a sign-in link'}
          </button>
          <ErrorText>{error}</ErrorText>
          {config?.google && (
            <>
              <p className="text-center text-sm text-ink-soft" aria-hidden="true">or</p>
              {/* A plain link: the server sends the browser to Google and back. No Google script runs in the app. */}
              <a className="btn w-full" href={`api/auth/google/start?remember=${remember}${invite ? `&invite=${encodeURIComponent(invite)}` : ''}`}
                onClick={rememberInvite}>
                Sign in with Google
              </a>
            </>
          )}
          {config?.google_setup === 'needs_https' && (
            <p className="text-sm text-ink-soft">
              Google sign-in is set up on this server but can’t work at this address: Google only allows it at an
              https:// domain name or at http://localhost. Use the email link here.
            </p>
          )}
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
          {sent.newAccount && (
            <p><strong>No account uses {sent.email} yet.</strong> We sent a link to create one. After you open it you’ll choose a user name, and then the account is yours.</p>
          )}
          {sent.newAccount ? (sent.delivery === 'email'
            ? <p>Open the link in the email on this device. It works once and expires in 15 minutes.</p>
            : <p>Your create-account link is in the <strong>Back end</strong> window (no email server is set up). Copy it into this browser. It works once and expires in 15 minutes.</p>
          ) : sent.delivery === 'email' ? (
            <p>A sign-in link is on its way to the email for <strong>{sent.email}</strong>. Open it on this device. It works once and expires in 15 minutes.</p>
          ) : (
            <p>Your sign-in link is in the <strong>Back end</strong> window (no email server is set up). Copy it into this browser. It works once and expires in 15 minutes.</p>
          )}
          <button className="btn" onClick={() => setSent(null)}>Use a different email or user name</button>
        </div>
      )}
      {/* The sign-in page's only footer: a small About & Legal link in the bottom-right corner (SRD and AGPL notices). */}
      <footer className="fixed bottom-0 right-0 z-10 pr-[max(0.75rem,env(safe-area-inset-right))] pb-[env(safe-area-inset-bottom)]">
        <Link className="inline-flex min-h-[44px] items-center px-1 text-xs text-ink-soft underline" to="/about">About &amp; Legal</Link>
      </footer>
    </div>
  );
}
