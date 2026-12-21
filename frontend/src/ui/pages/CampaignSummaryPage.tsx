import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Coins, Currency, Player } from '@/api/types';
import { useAuth } from '@/ui/auth';
import { PageHeader } from '@/ui/components/PageHeader';
import { ErrorText, Loading, Section, formatCoins } from '@/ui/components/common';

type Summary = {
  name: string; description: string; currencies: Currency[]; fund: Coins | null;
  characters: Pick<Player, 'id' | 'name' | 'race' | 'class_name' | 'level'>[];
  bastions: { name: string; location: string; owners: string[]; defenders: number }[] | null;
};

export default function CampaignSummaryPage() {
  const cid = Number(useParams().summaryId);
  const { membership } = useAuth();
  const member = membership(cid);
  const base = member?.role === 'dm' ? '' : member?.player_id ? '/as-player/' + member.player_id : null;
  const { data, error } = useQuery<Summary>(base === null ? null : `/api/campaigns/${cid}${base}/summary`);
  if (base === null || error) return <ErrorText>{error || 'Campaign unavailable.'}</ErrorText>;
  if (!data) return <Loading />;
  return (
    <div className="space-y-4 break-words">
      <PageHeader title={data.name} subtitle="Campaign summary" actions={<Link className="btn" to="/campaigns">Back to campaigns</Link>} />
      {data.description && <p className="whitespace-pre-wrap">{data.description}</p>}
      <Section title="Characters">
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {data.characters.map(p => <li key={p.id} className="rounded-lg border border-rule bg-paper-2 p-3">
            <strong>{p.name}{p.id === member?.player_id && ' (you)'}</strong>
            <p className="text-sm text-ink-soft">{[p.race, p.class_name, p.level && 'Level ' + p.level].filter(Boolean).join(' · ')}</p>
          </li>)}
        </ul>
        {!data.characters.length && <p>No characters yet.</p>}
      </Section>
      <div className="grid gap-4 md:grid-cols-2">
        <Section title="Currency">
          {data.fund && <p className="mb-3 rounded-lg bg-paper-2 p-3"><strong>Party fund</strong> · {formatCoins(data.fund)}</p>}
          <ul className="divide-y divide-rule">
            {data.currencies.map(c => <li key={c.id} className="flex justify-between gap-2 py-2"><span>{c.name}</span><strong>{c.abbreviation}</strong></li>)}
          </ul>
          {!data.currencies.length && <p>No active currencies.</p>}
        </Section>
        <Section title="Bastions">
          {!data.bastions ? <p>Bastions are unavailable in this view.</p> : !data.bastions.length ? <p>No bastions to show.</p> :
            <ul className="divide-y divide-rule">{data.bastions.map((b, i) => <li key={i} className="py-2">
              <strong>{b.name}</strong>{b.location && <span> · {b.location}</span>}
              <p className="text-sm text-ink-soft">{b.owners.join(', ') || 'Party'} · Defenders: {b.defenders}</p>
            </li>)}</ul>}
        </Section>
      </div>
    </div>
  );
}
