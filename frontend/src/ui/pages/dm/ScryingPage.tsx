import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Member, Player } from '@/api/types';
import { Loading, Section } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';
import { NotificationLog } from '@/ui/components/Notifications';
import { PageHeader } from '@/ui/components/PageHeader';
import { stopScrying, useScrying } from '@/ui/scrying';
import { useScryingOn } from '@/ui/pages/addons/api';
import { Portrait, playedBy } from './DmCampaignPage';

/**
 * Scrying (DM only): see what a player sees. Pick a character to open their player view, and read or delete the
 * notifications their player has had in this campaign. Scrying stays on until "Stop scrying" here, or until the DM
 * opens another campaign. It shows only this campaign: never the player's other campaigns.
 */
export default function ScryingPage() {
  const { cid: c, pid: p } = useParams();
  const cid = Number(c);
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`).data;
  const scry = useScrying();
  const nav = useNavigate();
  const members = useQuery<Member[]>(`/api/campaigns/${cid}/members`).data ?? [];
  const on = useScryingOn(cid, true);
  if (on === false) {
    return (
      <div className="space-y-3">
        <PageHeader title="Scrying" subtitle="See what a player sees, and manage the notifications they get." />
        <p>Scrying is an add-on. Switch it on in <Link className="underline" to={`/c/${cid}/dm/addons`}>Add-ons</Link> to use it.</p>
        {scry?.cid === cid && <button type="button" className="btn btn-primary" onClick={() => { stopScrying(); nav(`/c/${cid}/dm`); }}>Stop scrying</button>}
      </div>
    );
  }
  if (!players || on === undefined) return <Loading what="Loading characters" />;
  const scried = scry?.cid === cid ? players.find((x) => x.id === scry.pid) : undefined;
  if (!p && players.length) return <Navigate to={`/c/${cid}/dm/scrying/${players[0]!.id}`} replace />;
  const pick = players.find((x) => x.id === Number(p));
  const member = pick && members.find((m) => m.role === 'player' && m.player_id === pick.id);
  return (
    <div className="space-y-3">
      <PageHeader title="Scrying" subtitle="See what a player sees, and manage the notifications they get." />
      {scried && (
        <section className="card flex flex-wrap items-center gap-2 border-2 border-accent p-3" aria-label="Scrying now" role="status">
          <p className="min-w-0 flex-1">You're scrying <strong>{scried.name}</strong>. It stays on as you move around, until you stop it here or open another campaign.</p>
          <Link to={`/c/${cid}/p/${scried.id}/sheet`} className="btn">Back to {scried.name.split(' ')[0]}'s view</Link>
          <button type="button" className="btn btn-primary" onClick={() => { stopScrying(); nav(`/c/${cid}/dm`); }}>Stop scrying</button>
        </section>
      )}
      {!players.length ? <p className="text-ink-soft">No characters in this campaign yet.</p> : (
        <nav aria-label="Characters" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {players.map((x) => (
            <Link key={x.id} to={`/c/${cid}/dm/scrying/${x.id}`} aria-current={x.id === pick?.id ? 'page' : undefined}
              className={`btn shrink-0 ${x.id === pick?.id ? 'btn-primary' : ''}`}>{x.name}</Link>
          ))}
        </nav>
      )}
      {pick && (
        <>
          <section className="card flex flex-wrap items-center gap-3 p-4" aria-label={pick.name}>
            <Portrait player={pick} size={64} />
            <div className="min-w-0 flex-1">
              <h2 className="truncate font-display text-xl font-bold">{pick.name}</h2>
              <p className="text-sm text-ink-soft">{playedBy(pick, members)}{member?.demo ? ' · Demo player' : ''}</p>
            </div>
            <Link to={`/c/${cid}/p/${pick.id}/sheet`} className="btn btn-primary"><Icon name="orb" size={18} /> Scry {pick.name.split(' ')[0]}'s view</Link>
          </section>
          <Section title={`${pick.name.split(' ')[0]}'s notifications`}>
            {!member ? (
              <p className="text-ink-soft">Nobody plays {pick.name} yet, so nobody gets notifications for this character. Add a player in <Link className="underline" to={`/c/${cid}/dm/settings`}>Campaign settings</Link>.</p>
            ) : (
              <NotificationLog key={pick.id} base={`/api/campaigns/${cid}/scrying/players/${pick.id}/notifications`}
                itemUrl={(id) => `/api/campaigns/${cid}/scrying/players/${pick.id}/notifications/${id}`}
                emptyText={`${member.username ?? 'Their player'} has no notifications from this campaign.`} />
            )}
            <p className="mt-2 text-sm text-ink-soft">Only this campaign is shown: scrying never shows a player's other campaigns or their notifications from them. Deleting a notification removes it from the player's Notification History too.</p>
          </Section>
        </>
      )}
    </div>
  );
}
