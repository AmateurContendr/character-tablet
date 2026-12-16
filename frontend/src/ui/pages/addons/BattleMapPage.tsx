import { useParams } from 'react-router-dom';
import { Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { DmTabletop } from '@/ui/pages/dm/DmTabletop';
import { PlayerTabletop } from '@/ui/pages/player/PlayerTabletop';

/**
 * The Battle map add-on's own page: the virtual tabletop (scenes with a grid, tokens and fog of war). The same board
 * shows in Combat (Battle map and Split view) while the add-on is on. The server answers 404 while it is off.
 */
export default function BattleMapPage() {
  const params = useParams();
  const cid = Number(params.cid);
  const pid = params.pid ? Number(params.pid) : null;
  return (
    <div className="space-y-3">
      <PageHeader title="Battle map" subtitle={pid ? 'The scenes the DM shares with you' : 'DM · Scenes, tokens and fog of war'} />
      <Section title="Scenes">
        {pid ? <PlayerTabletop base={`/api/campaigns/${cid}/as-player/${pid}`} /> : <DmTabletop cid={cid} />}
      </Section>
    </div>
  );
}
