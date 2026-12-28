import { lazy, Suspense } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { post, useMutation, useQuery } from '@/api/client';
import type { AuthConfig, InvitePreview } from '@/api/types';
import { useAuth } from '@/ui/auth';
import { PageHeader } from '@/ui/components/PageHeader';
import { ErrorText, Loading } from '@/ui/components/common';
import { InviteChoice } from './Friends';

const LoginPage = lazy(() => import('./LoginPage'));
const ChooseUsername = lazy(() => import('./ChooseUsername'));

/**
 * Opened from a campaign invite link (copied or emailed by the DM). Signed out, it shows what the invite is for and
 * the sign-in form (a new email creates an account); the sign-in link brings them back here. Then one button joins.
 */
export default function InvitePage() {
  const { token = '' } = useParams();
  const { me, refresh } = useAuth();
  const nav = useNavigate();
  const q = useQuery<InvitePreview>(`/api/invites/link/${encodeURIComponent(token)}`);
  const config = useQuery<AuthConfig>('/api/auth/config').data;
  const m = useMutation();
  const inv = q.data;

  if (q.error) {
    return (
      <div className="mx-auto max-w-md space-y-4">
        <PageHeader title="Join campaign" />
        <div className="card space-y-3 p-4" role="alert">
          <p className="font-semibold text-bad">{q.error}</p>
          <Link className="btn" to="/">Go to my campaigns</Link>
        </div>
      </div>
    );
  }
  if (!inv || me === undefined) return <Loading />;
  const what = <p><strong>{inv.invited_by}</strong> invited you to join <strong>{inv.campaign_name}</strong> {inv.access}.</p>;
  if (me === null) {
    return (
      <div className="mx-auto max-w-md space-y-4">
        <PageHeader title="Join campaign" />
        <div className="card p-4">{what}<p className="mt-1 text-sm text-ink-soft">{config?.gate ? 'Create your account to accept.' : 'Sign in to accept, or enter your email to create an account. The link brings you back here.'}</p></div>
        <Suspense fallback={<Loading />}><LoginPage invite={token} /></Suspense>
      </div>
    );
  }
  if (me.needs_username) return <Suspense fallback={<Loading />}><ChooseUsername /></Suspense>;
  return (
    <div className="mx-auto max-w-md space-y-4">
      <PageHeader title="Join campaign" subtitle={`Signed in as ${me.username ?? me.email}`} />
      <div className="card space-y-3 p-4">
        {what}
        <InviteChoice invite={inv} busy={m.busy}
          onAccept={(pid) => void m.run(() => post<{ link: string }>(`/api/invites/link/${encodeURIComponent(token)}/accept`, { player_id: pid }))
            .then(async (r) => { if (r) { await refresh(); nav(r.link, { replace: true }); } })} />
        <ErrorText>{m.error}</ErrorText>
        <Link className="text-sm underline" to="/">Not now</Link>
      </div>
    </div>
  );
}
