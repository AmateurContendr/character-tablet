import { Link } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Campaign, Here, Member, NotificationList, Npc, Player } from '@/api/types';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';
import { Markdown } from '@/ui/components/Markdown';
import { useRole } from '@/ui/role';
import { Portrait, playedBy } from './DmCampaignPage';

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** DM › Home (the campaign title in the top menu): campaign name with a settings gear, this campaign's
 * notifications, a quick look at each player, and where the party is now. */
export default function DmHomePage() {
  const { cid } = useRole();
  const campaign = useQuery<Campaign>(cid ? `/api/campaigns/${cid}` : null);
  if (!cid) return null;
  if (!campaign.data) return campaign.error ? <ErrorText>{campaign.error}</ErrorText> : <Loading />;
  const c = campaign.data;
  return (
    <div className="space-y-3">
      <header className="heading-rule mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold text-ink md:text-3xl">{c.name}</h1>
          {c.description && <p className="text-ink-soft">{c.description}</p>}
        </div>
        <Link to={`/c/${cid}/dm/settings`} className="btn no-print shrink-0 px-2" aria-label="Campaign" title="Campaign">
          <Icon name="cog" />
        </Link>
      </header>
      {/* Full width, one under another (owner, 2026-12-16): notifications, then the current location, then players. */}
      <Notifications cid={cid} />
      <CurrentLocation cid={cid} />
      <PlayersQuickView cid={cid} />
    </div>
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

function CurrentLocation({ cid }: { cid: number }) {
  const here = useQuery<Here<Npc>>(`/api/campaigns/${cid}/here`).data;
  const loc = here?.location;
  return (
    <Section title="Current location" actions={<Link className="btn" to={`/c/${cid}/dm/location`}>{loc ? 'Open' : 'Choose'}</Link>}>
      {!here ? <Loading /> : !loc ? <p className="text-ink-soft">No current location set.</p> : (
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
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`).data;
  const members = useQuery<Member[]>(`/api/campaigns/${cid}/members`).data ?? [];
  return (
    <Section title="Players" actions={<Link className="btn" to={`/c/${cid}/dm/party`}>Party overview</Link>}>
      {!players ? <Loading /> : !players.length ? <p className="text-ink-soft">No characters yet. Add them under Party.</p> : (
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" aria-label="Players">
          {players.map((p) => (
            <li key={p.id}>
              <Link to={`/c/${cid}/dm/party/${p.id}`} className="flex min-h-[44px] items-center gap-3 rounded-lg border border-rule p-2 hover:bg-paper-2">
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
