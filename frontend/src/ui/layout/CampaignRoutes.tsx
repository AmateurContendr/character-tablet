import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@/api/client';
import { ErrorText, Loading } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import type { Addon } from '@/ui/pages/addons/api';
import { useCurrentCampaign } from './CampaignMenu';

export function CampaignOverview() {
  const { mine, pid } = useCurrentCampaign();
  if (!mine) return <Loading />;
  return (
    <div className="space-y-4">
      <PageHeader title={mine.name} subtitle="Campaign" actions={<Link className="btn" to="/campaigns/all">View All Campaigns</Link>} />
      <Link className="btn btn-primary" to={`/c/${mine.id}/p/${pid}/sheet`}>Open character sheet</Link>
    </div>
  );
}

export function ToolRoute({ tool, children }: { tool: 'combat' | 'vault'; children: ReactNode }) {
  const { cid, pid } = useParams();
  const base = `/api/campaigns/${cid}${pid ? '/as-player/' + pid : ''}`;
  const { data, error } = useQuery<Pick<Addon, 'key' | 'enabled'>[]>(`${base}/addons`, { pollMs: 30000 });
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  if (data.some(a => a.key === tool && (pid || a.enabled))) return children;
  return (
    <div className="card space-y-3 p-4">
      <p>{tool === 'combat' ? 'Combat' : 'Vault'} is turned off for this view.</p>
      <Link className="btn" to={pid ? `/c/${cid}/p/${pid}/sheet` : `/c/${cid}/dm/addons`}>{pid ? 'Character sheet' : 'Manage add-ons'}</Link>
    </div>
  );
}
