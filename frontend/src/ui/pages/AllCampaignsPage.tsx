import { Link } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Campaign } from '@/api/types';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { useAuth } from '@/ui/auth';
import { PageHeader } from '@/ui/components/PageHeader';

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

/** View All Campaigns (from the Campaign page): every campaign you belong to, as a table. */
export default function AllCampaignsPage() {
  const { me } = useAuth();
  const q = useQuery<Campaign[]>('/api/campaigns');
  const rows = [...(q.data ?? [])].sort((a, b) => (b.last_updated ?? '').localeCompare(a.last_updated ?? ''));
  return (
    <div className="space-y-3">
      <PageHeader title="All Campaigns" subtitle="Every campaign you DM or play in" actions={me?.can_create && <Link className="btn btn-primary" to="/campaigns/new">Create New Campaign</Link>} />
      <Section actions={<Link className="btn" to="/campaigns">View as cards</Link>} title={`Your campaigns${q.data ? ` (${q.data.length})` : ''}`}>
        {q.error && <ErrorText>{q.error}</ErrorText>}
        {!q.data ? <Loading /> : !rows.length ? <p className="text-ink-soft">You aren’t in any campaign yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left">
              <caption className="sr-only">Your campaigns</caption>
              <thead>
                <tr className="border-b border-rule text-sm text-ink-soft">
                  <th scope="col" className="py-2 pr-3">Title</th>
                  <th scope="col" className="pr-3">Your role</th>
                  <th scope="col" className="pr-3" title="Everyone with access, the DM and Co-DMs included">Players (incl. DMs)</th>
                  <th scope="col">Last updated</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => {
                  const to = c.role === 'dm' ? `/c/${c.id}/dm` : c.player_id ? `/c/${c.id}/p/${c.player_id}/home` : null;
                  return (
                    <tr key={c.id} className="border-b border-rule">
                      <th scope="row" className="py-1 pr-3 font-semibold">
                        {to ? <Link to={to} className="inline-flex min-h-[44px] items-center text-accent underline-offset-2 hover:underline">{c.name}</Link> : c.name}
                      </th>
                      <td className="pr-3">{c.role === 'dm' ? (c.co_dm ? 'Co-DM' : 'DM') : 'Player'}</td>
                      <td className="pr-3">{c.member_count ?? '—'}</td>
                      <td>{c.last_updated ? WHEN.format(new Date(c.last_updated)) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}
