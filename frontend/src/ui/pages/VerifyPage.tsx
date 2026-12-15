import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, invalidate, post } from '@/api/client';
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
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    const token = params.get('token') ?? '';
    post<{ email_changed?: boolean; reactivated?: boolean }>('/api/auth/verify', { token })
      .then(async (r) => {
        await refresh(); invalidate();
        const next = takeNext();
        nav(r.email_changed ? '/account?email=changed' : next ?? (r.reactivated ? '/account?reactivated=1' : '/'), { replace: true });
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not reach the back end.'));
  }, [params, refresh, nav]);
  return (
    <div className="mx-auto max-w-md space-y-4">
      <PageHeader title="Signing you in" />
      {!error ? <p role="status" className="card p-4">Checking your link…</p> : (
        <div className="card space-y-3 p-4" role="alert">
          <p className="font-semibold text-bad">{error}</p>
          <Link className="btn btn-primary" to="/">Get a new link</Link>
        </div>
      )}
    </div>
  );
}
