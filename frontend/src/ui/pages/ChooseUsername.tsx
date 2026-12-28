import { useState } from 'react';
import { ApiError, api, post } from '@/api/client';
import { ErrorText } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { useAuth } from '@/ui/auth';

/** The last step of creating an account: pick a user name nobody else has. Shown until one is chosen. */
export default function ChooseUsername() {
  const { me, refresh, signOut } = useAuth();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [free, setFree] = useState<boolean | null>(null);
  async function check(v: string) {
    setFree(null);
    if (v.trim().length < 2) return;
    try { setFree((await api<{ available: boolean }>(`/api/auth/username-available?name=${encodeURIComponent(v.trim())}`)).available); } catch { /* ignore */ }
  }
  return (
    <div className="mx-auto max-w-md space-y-4">
      <PageHeader title="Choose your user name" subtitle="This finishes creating your account." />
      <form className="card space-y-3 p-4" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true); setError('');
        try { await post('/api/auth/username', { username: name.trim() }); await refresh(); }
        catch (err) { setError(err instanceof ApiError ? err.message : 'Could not reach the back end.'); }
        finally { setBusy(false); }
      }}>
        <p className="text-sm">Signed in with <strong>{me?.email}</strong>. {me?.gate ? 'You’ll always sign in with this email. Your user name is what others see.' : 'From now on you can sign in with this email or your user name; the link always goes to this email.'}</p>
        <div>
          <label className="label" htmlFor="username">User name</label>
          <input id="username" className="field mt-1" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={24} required
            value={name} onChange={(e) => { setName(e.target.value); void check(e.target.value); }} aria-describedby="username-help" />
          <p id="username-help" className="mt-1 text-sm text-ink-soft" aria-live="polite">
            {free === true ? '✓ Available.' : free === false ? 'Taken or not allowed. Try another.' : '2 to 24 letters, digits, dots, dashes or underscores.'}
          </p>
        </div>
        <button className="btn btn-primary w-full" disabled={busy || name.trim().length < 2}>{busy ? 'Saving…' : 'Create account'}</button>
        <ErrorText>{error}</ErrorText>
        <button type="button" className="btn btn-ghost w-full" onClick={() => void signOut()}>Cancel and sign out</button>
      </form>
    </div>
  );
}
