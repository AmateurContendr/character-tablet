import { Link } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { PacksStatus } from '@/api/types';

type Kind = 'maps' | 'trackers' | 'commission_menus' | 'bastion_rules' | 'factions';

const WHAT: Record<Kind, string> = {
  maps: 'maps', trackers: 'shard trackers', commission_menus: 'commission menus', bastion_rules: 'bastion rules', factions: 'factions',
};

/**
 * "From a content pack": the maps, trackers, commission menus or factions of the content packs on this server, each
 * with a button that adds it. Files come in through one place only (Account settings › Import & export), so this is
 * how a campaign picks up what a .tabletpack brought.
 */
export function PackPicker({ kind, onPick, busy, verb = 'Use' }: {
  kind: Kind; onPick: (pack: string, index: number) => unknown; busy?: boolean; verb?: string;
}) {
  const packs = useQuery<PacksStatus>('/api/compendium/packs').data?.packs;
  if (!packs) return null;
  const rows = packs.flatMap((p) => kind === 'factions'
    ? (p.factions?.length ? [{ pack: p.key, packName: p.name, index: 0, name: `${p.factions.length} faction${p.factions.length === 1 ? '' : 's'}: ${p.factions.join(', ')}` }] : [])
    : (p[kind] ?? []).map((e) => ({ pack: p.key, packName: p.name, index: e.index, name: e.name })));
  if (!rows.length) {
    return (
      <p className="text-sm text-ink-soft">
        No content pack on this server has {WHAT[kind]}. Import a <strong>.tabletpack</strong> file in{' '}
        <Link className="underline" to="/account">Account settings › Import &amp; export</Link>, then come back here.
      </p>
    );
  }
  return (
    <ul className="space-y-2" aria-label={`${WHAT[kind]} in content packs`}>
      {rows.map((r) => (
        <li key={`${r.pack}-${r.index}`} className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 text-sm"><strong>{r.name}</strong> <span className="text-ink-soft">(from {r.packName})</span></span>
          <button type="button" className="btn" disabled={busy} onClick={() => void onPick(r.pack, r.index)}>
            {verb}<span className="sr-only"> {r.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
