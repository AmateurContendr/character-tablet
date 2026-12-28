import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, invalidate, post } from '@/api/client';
import { leaveGate } from '@/api/gate';
import { useAuth } from '@/ui/auth';
import { PageHeader } from '@/ui/components/PageHeader';
import { AFTER_SIGN_IN_KEY } from '@/config';

/** A path saved before the link was sent (an invite page), used once. Only app paths are allowed. */
function takeNext(): string | null {
  try {
    const next = localStorage.getItem(AFTER_SIGN_IN_KEY);
    localStorage.removeItem(AFTER_SIGN_IN_KEY);
    return next && next.startsWith('/invite/') ? next : null;
  } catch { return null; }
}

/** Opened from the sign-in link: trade the one-time token for a session. */
export default function VerifyPage() {
  const [params] = useSearchParams();
  const { refresh } = useAuth();
  const nav = useNavigate();
  const [error, setError] = useState('');
  const [movedTo, setMovedTo] = useState('');
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    const token = params.get('token') ?? '';
    post<{ email: string; gate?: boolean; email_changed?: boolean; reactivated?: boolean }>('/api/auth/verify', { token })
      .then(async (r) => {
        if (r.email_changed && r.gate) { setMovedTo(r.email); return; }
        await refresh(); invalidate();
        const next = takeNext();
        nav(r.email_changed ? '/account?email=changed' : next ?? (r.reactivated ? '/account?reactivated=1' : '/'), { replace: true });
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not reach the back end.'));
  }, [params, refresh, nav]);
  if (movedTo) {
    return (
      <div className="mx-auto max-w-md space-y-4">
        <PageHeader title="Email changed" />
        <div className="card space-y-3 p-4" role="status">
          <p>Your account now uses <strong>{movedTo}</strong>. Sign in once more with that address to carry on.</p>
          <button type="button" className="btn btn-primary" onClick={() => leaveGate()}>Sign in with the new address</button>
        </div>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-md space-y-4">
      <PageHeader title="Signing you in" />
      {!error ? <p role="status" className="card p-4">Checking your link…</p> : (
        <div className="card space-y-3 p-4" role="alert">
          <p className="font-semibold text-bad">{error}</p>
          <Link className="btn btn-primary" to="/">Back to the app</Link>
        </div>
      )}
    </div>
  );
}

/** Why Google sign-in didn't work, by the short reason the server sends back. */
const GOOGLE_ERRORS: Record<string, string> = {
  cancelled: 'Google sign-in was cancelled.',
  expired: 'That Google sign-in took too long or was started in another browser. Try again.',
  unverified: 'Google didn’t confirm that email address for us. Use “Send me a sign-in link” for it instead.',
  closed: 'New accounts are closed on this server. Ask a DM for an invite link.',
  linked_other: 'That email’s account is already linked to a different Google account. Sign in with that one, or use a sign-in link.',
  unreachable: 'The server couldn’t reach Google. Try again, or use a sign-in link.',
};

/** Where "Sign in with Google" lands once Google sends the browser back (the server has already signed in). */
export function GoogleDonePage() {
  const [params] = useSearchParams();
  const { refresh } = useAuth();
  const nav = useNavigate();
  const error = params.get('error');
  const once = useRef(false);
  useEffect(() => {
    if (error || once.current) return;
    once.current = true;
    void (async () => {
      await refresh(); invalidate();
      nav(takeNext() ?? (params.get('reactivated') ? '/account?reactivated=1' : '/'), { replace: true });
    })();
  }, [error, params, refresh, nav]);
  return (
    <div className="mx-auto max-w-md space-y-4">
      <PageHeader title="Signing you in" />
      {!error ? <p role="status" className="card p-4">Finishing Google sign-in…</p> : (
        <div className="card space-y-3 p-4" role="alert">
          <p className="font-semibold text-bad">{GOOGLE_ERRORS[error] ?? 'Google sign-in didn’t work. Try again, or use a sign-in link.'}</p>
          <Link className="btn btn-primary" to="/">Back to sign in</Link>
        </div>
      )}
    </div>
  );
}
