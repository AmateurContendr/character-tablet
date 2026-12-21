import { Link } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Campaign, Here, Member, MyCampaign, NotificationList, Player } from '@/api/types';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';
import { Markdown } from '@/ui/components/Markdown';
import { PartyRoster } from '@/ui/components/PartyRoster';
import { Portrait, playedBy } from './DmCampaignPage';

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Shared Home summary. A player preview always uses the player endpoints. */
export default function CampaignSummary({ campaign, pid, primary }: {
  campaign: MyCampaign; pid: number | null; primary: boolean;
}) {
  const cid = campaign.id;
  const dm = campaign.role === 'dm' && !pid;
  const info = useQuery<Campaign>(dm ? `/api/campaigns/${cid}` : null, { pollMs: 30000 });
  const Heading = primary ? 'h1' : 'h2';
  if (!dm && !pid) return <p>Choose your character in Campaigns to see the party.</p>;
  return (
    <section className="space-y-3" aria-label="Current campaign">
      <header className="heading-rule flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink-soft">Current campaign</p>
          <Heading className="font-display text-2xl font-bold md:text-3xl">{info.data?.name ?? campaign.name}</Heading>
          {info.data?.description && <p className="text-ink-soft">{info.data.description}</p>}
          {!dm && <p className="text-ink-soft">{campaign.player_name ? 'Playing as ' + campaign.player_name : 'Player view'}</p>}
        </div>
        {dm ? <Link to={`/c/${cid}/dm/settings`} className="btn shrink-0" aria-label="Campaign" title="Campaign"><Icon name="cog" /></Link>
          : <Link className="btn" to={`/c/${cid}/p/${pid}/sheet`}>My sheet</Link>}
      </header>
      <ErrorText>{info.error}</ErrorText>
      {dm ? <PlayersQuickView cid={cid} /> : <Section title="Players"><PartyRoster cid={cid} pid={pid} /></Section>}
      <CurrentLocation cid={cid} pid={pid} />
      {dm && <Notifications cid={cid} />}
    </section>
  );
}

function Notifications({ cid }: { cid: number }) {
  const q = useQuery<NotificationList>('/api/notifications', { pollMs: 30_000 });
  const mine = q.data?.items.filter((n) => n.campaign_id === cid).slice(0, 8);
  return (
    <Section title="Notifications">
      {!mine ? <Loading /> : !mine.length ? <p className="text-ink-soft">Nothing new in this campaign.</p> : (
        <ul className="divide-y divide-rule">
          {mine.map((n) => (
            <li key={n.id} className="py-1.5">
              {n.link ? <Link to={n.link} className="block min-h-[44px] underline-offset-2 hover:underline">{!n.read && <span className="mr-1 rounded bg-accent px-1 text-xs font-bold text-accent-ink">New</span>}{n.text}</Link>
                : <span>{!n.read && <span className="mr-1 rounded bg-accent px-1 text-xs font-bold text-accent-ink">New</span>}{n.text}</span>}
              <span className="block text-xs text-ink-soft">{WHEN.format(new Date(n.created_at))}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-sm text-ink-soft">All your notifications are under the bell at the top.</p>
    </Section>
  );
}

function CurrentLocation({ cid, pid }: { cid: number; pid: number | null }) {
  const base = pid ? `/api/campaigns/${cid}/as-player/${pid}` : `/api/campaigns/${cid}`;
  const { data: here, error } = useQuery<Here>(base + '/here', { pollMs: 30000 });
  if (error) return <ErrorText>{error}</ErrorText>;
  const loc = here?.location;
  return (
    <Section title="Current location" actions={<Link className="btn" to={pid ? `/c/${cid}/p/${pid}/here` : `/c/${cid}/dm/location`}>{pid || loc ? 'Open' : 'Choose'}</Link>}>
      {!here ? <Loading /> : !loc ? <p className="text-ink-soft">{pid ? 'No location shared yet.' : 'No current location set.'}</p> : (
        <>
          {loc.trail.length > 0 && <p className="text-sm text-ink-soft">{loc.trail.join(' › ')} ›</p>}
          <h3 className="font-display text-xl font-semibold">{loc.name}</h3>
          {loc.details && <Markdown text={loc.details} className="mt-1 line-clamp-4 text-sm" />}
          <p className="mt-2 text-sm text-ink-soft">
            {here.npcs.length} NPC{here.npcs.length === 1 ? '' : 's'} · {here.places.length} point{here.places.length === 1 ? '' : 's'} of interest
          </p>
        </>
      )}
    </Section>
  );
}

function PlayersQuickView({ cid }: { cid: number }) {
  const { data: players, error } = useQuery<Player[]>(`/api/campaigns/${cid}/players`, { pollMs: 30000 });
  const members = useQuery<Member[]>(`/api/campaigns/${cid}/members`).data ?? [];
  return (
    <Section title="Players" actions={<Link className="btn" to={`/c/${cid}/dm/play/exploration`}>Party overview</Link>}>
      {error ? <ErrorText>{error}</ErrorText> : !players ? <Loading /> : !players.length ? <p className="text-ink-soft">No characters yet. Add them under Play › Exploration.</p> : (
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" aria-label="Players">
          {players.map((p) => (
            <li key={p.id}>
              <Link to={`/c/${cid}/dm/play/exploration/characters/${p.id}`} className="flex min-h-[44px] items-center gap-3 rounded-lg border border-rule p-2 hover:bg-paper-2">
                <Portrait player={p} size={56} />
                <span className="min-w-0">
                  <span className="block truncate font-display text-lg font-semibold">{p.name}</span>
                  <span className="block truncate text-sm text-ink-soft">{playedBy(p, members)}</span>
                  <span className="block truncate text-sm">{[p.class_name, p.race, p.gender].filter(Boolean).join(' · ') || '—'}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
