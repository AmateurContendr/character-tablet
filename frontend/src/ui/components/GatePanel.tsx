import { useState } from 'react';
import { ApiError, invalidate, post } from '@/api/client';
import { leaveGate } from '@/api/gate';
import type { GateState } from '@/api/types';
import { useAuth } from '@/ui/auth';
import { ErrorText } from '@/ui/components/common';

/**
 * The sign-in page on a server where Cloudflare signs people in. They have already proved their email, so there is
 * nothing to fill in: this shows only when no account opens for that email (a new player, or an account being deleted).
 */
export function GatePanel({ gate, invite }: { gate: GateState; invite?: string }) {
  const { refresh } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true); setError('');
    try { await post('/api/auth/access', { invite }); await refresh(); invalidate(); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Could not reach the server.'); }
    finally { setBusy(false); }
  };
  const other = <button type="button" className="btn w-full" onClick={() => leaveGate(invite ? `/invite/${invite}` : '/')}>Use a different email</button>;

  if (gate.state === 'invalid' || gate.state === 'unreachable') {
    return (
      <div className="card space-y-3 p-4" role="alert">
        <p>{gate.state === 'unreachable' ? 'The server couldn’t reach Cloudflare to check your sign-in. Try again in a minute.'
          : 'The server couldn’t check your Cloudflare sign-in. Sign in again. If that doesn’t help, tell the person who runs this server.'}</p>
        <button type="button" className="btn btn-primary w-full" onClick={() => window.location.reload()}>Try again</button>
        <button type="button" className="btn w-full" onClick={() => leaveGate()}>Sign in again</button>
      </div>
    );
  }
  if (gate.state === 'closed' && !invite) {
    return (
      <div className="card space-y-3 p-4">
        <p>No account here uses <strong>{gate.email}</strong>. To join, open the invite link your DM sent you.</p>
        {other}
      </div>
    );
  }
  const deleting = gate.state === 'deleting';
  return (
    <div className="card space-y-3 p-4">
      {deleting && gate.delete_after
        ? <p>The account for <strong>{gate.email}</strong> will be deleted on <strong>{new Date(gate.delete_after).toLocaleDateString()}</strong>. You can still keep it.</p>
        : <p>You’re signed in as <strong>{gate.email}</strong>. Next you’ll choose a user name.</p>}
      <button type="button" className="btn btn-primary w-full" disabled={busy} onClick={() => void go()}>{deleting ? 'Keep my account' : 'Create my account'}</button>
      <ErrorText>{error}</ErrorText>
      {other}
    </div>
  );
}
