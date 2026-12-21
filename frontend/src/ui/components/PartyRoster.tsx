import { useState } from 'react';
import { BottomSheet } from './BottomSheet';
import { Link } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Player, SharedItem } from '@/api/types';
import { ErrorText, Loading } from './common';
import { SCRYING, useMenuAddons } from '@/ui/pages/addons/api';

type PublicMember = Pick<Player, 'id' | 'name' | 'class_name' | 'race' | 'level'>;

export function PartyRoster({ cid, pid, exclude }: { cid: number; pid: number | null; exclude?: number[] }) {
  const [selected, setSelected] = useState<number | null>(null);
  const base = `/api/campaigns/${cid}`;
  const url = pid ? `${base}/as-player/${pid}/party` : base + '/players';
  const { data, error } = useQuery<PublicMember[]>(url, { pollMs: 30000 });
  const shared = useQuery<SharedItem[]>(selected && pid ? `${base}/as-player/${pid}/shared-items` : null);
  const canView = useMenuAddons(cid, pid, false).some(a => a.key === SCRYING);
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  const rows = data.filter(p => !exclude?.includes(p.id));
  if (!rows.length) return <p className="text-ink-soft">No other characters in this campaign yet.</p>;
  const profile = rows.find(p => p.id === selected);
  const items = shared.data?.filter(item => item.holder_id === selected);
  return (
    <>
    <ul aria-label={exclude ? 'Other characters' : 'Players'} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {rows.map(p => {
        const own = p.id === pid;
        const to = !pid ? `/c/${cid}/dm/play/exploration/characters/${p.id}` : own ? `/c/${cid}/p/${pid}/sheet`
          : canView ? `/c/${cid}/p/${pid}/addons/scrying/${p.id}` : null;
        return (
          <li key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-rule bg-card p-3">
            <div className="min-w-0">
              <h3 className="break-words font-display text-lg font-semibold">{p.name}{own && ' (you)'}</h3>
              <p className="text-sm text-ink-soft">{[p.race, p.class_name, 'Level ' + p.level].filter(Boolean).join(' · ')}</p>
            </div>
            {to ? <Link className="btn shrink-0" aria-label={'View ' + p.name} to={to}>View</Link>
              : <button type="button" className="btn shrink-0" aria-label={'View ' + p.name} onClick={() => setSelected(p.id)}>View</button>}
          </li>
        );
      })}
    </ul>
    <BottomSheet title={profile?.name ?? 'Party member'} open={!!profile} onClose={() => setSelected(null)}>
      {profile && <div className="space-y-3">
        <p>{[profile.race, profile.class_name, 'Level ' + profile.level].filter(Boolean).join(' - ')}</p>
        <h3 className="font-display text-lg font-semibold">Shared items</h3>
        {shared.error ? <ErrorText>{shared.error}</ErrorText> : !items ? <Loading /> : items.length
          ? <ul>{items.map(item => <li key={item.id}>{item.name} ({item.quantity})</li>)}</ul>
          : <p className="text-ink-soft">No items shared.</p>}
      </div>}
    </BottomSheet>
    </>
  );
}
