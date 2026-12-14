import { useRole } from '@/ui/role';
import { PageHeader } from '@/ui/components/PageHeader';
import { MapTab } from './DmCampaignPage';

/** The campaign map on its own page (sidebar: Map). */
export default function DmMapPage() {
  const { cid } = useRole();
  if (!cid) return null;
  return (
    <div>
      <PageHeader title="Map" subtitle="DM · Locations, pins and sub-maps" />
      <MapTab cid={cid} />
    </div>
  );
}
