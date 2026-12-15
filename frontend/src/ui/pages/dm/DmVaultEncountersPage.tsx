import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Encounter } from '@/api/types';
import { PageHeader } from '@/ui/components/PageHeader';
import { EncounterList } from '@/ui/pages/dm/EncounterList';
import { useRole } from '@/ui/role';

/** DM › Vault › Encounters: the same encounter list as Combat; Play opens it in Combat. */
export default function DmVaultEncountersPage() {
  const { cid } = useRole();
  const encounters = useQuery<Encounter[]>(cid ? `/api/campaigns/${cid}/encounters` : null);
  const nav = useNavigate();
  if (!cid) return null;
  const open = (encounters.data ?? []).filter((e) => e.status !== 'ended');
  return (
    <div className="space-y-3">
      <PageHeader title="Encounters" subtitle="Planned fights, kept hidden from players. Play one to run it in Combat."
        actions={<Link className="btn btn-primary" to={`/c/${cid}/dm/combat/new`}>+ Create Encounter</Link>} />
      <EncounterList cid={cid} encounters={open} currentId={null} loading={!encounters.data}
        onPlay={(id) => nav(`/c/${cid}/dm/combat?run=${id}`)} />
    </div>
  );
}
