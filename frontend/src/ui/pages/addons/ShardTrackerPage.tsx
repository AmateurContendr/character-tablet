import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { put, useMutation, useQuery } from '@/api/client';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';
import { PageHeader } from '@/ui/components/PageHeader';
import { addonBase, TRACKER, type Tracker, type TrackerPiece } from './api';
import { LooseShards } from './LooseShards';

/**
 * The shard tracker: an obelisk broken into pieces, drawn as stacked layers on one shared canvas (base first, then
 * each piece). A found shard is an item (20 to 40 lb) in a character's inventory or a container such as a chest; the
 * tracker shows where each one is. Players see the base and the pieces the party holds (the server never sends them a
 * missing piece's picture). The DM sees missing pieces faint and grey.
 */
export default function ShardTrackerPage() {
  const params = useParams();
  const cid = Number(params.cid);
  const pid = params.pid ? Number(params.pid) : null;
  const dm = !pid;
  const base = `${addonBase(cid, pid)}/addons/${TRACKER}`;
  const { data, error } = useQuery<Tracker>(base, { pollMs: dm ? undefined : 15000 });
  const { run, busy, error: saveError } = useMutation();
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;

  const title = data.title || 'Shard tracker';
  const counter = data.total == null
    ? `${data.found_count} ${data.found_count === 1 ? 'shard' : 'shards'} recovered`
    : `${data.found_count} / ${data.total} shards found`;
  const loose = !dm && data.scrambled;
  const pieceUrl = (p: TrackerPiece) => `${base}/pieces/${encodeURIComponent(p.id)}`;

  return (
    <div>
      <PageHeader title={title} subtitle={data.total || loose ? counter : undefined} />
      <ErrorText>{saveError}</ErrorText>

      {loose ? (
        <div className="space-y-3">
          <div className="rounded-xl bg-[#1d1c1a] p-3 md:p-6">
            <LooseShards pieces={data.pieces} />
            <p className="mt-3 text-center text-lg font-bold text-[#f3efe6]" aria-live="polite">{counter}</p>
          </div>
          <Section title="Where they are"><PlayerShardList pieces={data.pieces.filter((p) => p.found)} /></Section>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
          <div className="rounded-xl bg-[#1d1c1a] p-3 md:p-6">
            {/* Scaled as one unit, and kept short enough to see whole on a laptop screen. */}
            <div className="relative mx-auto"
              style={{ aspectRatio: `${data.width ?? 2} / ${data.height ?? 3}`, width: `min(100%, 28rem, calc(70dvh * ${data.width ?? 2} / ${data.height ?? 3}))` }}>
              {data.base_url && <img src={data.base_url} alt="" className="pointer-events-none absolute inset-0 h-full w-full" />}
              {data.pieces.map((p) => p.image_url && (
                <img key={p.id} src={p.image_url} alt="" draggable={false}
                  className={`pointer-events-none absolute inset-0 h-full w-full transition-[opacity,filter] duration-500 ${p.found ? '' : 'opacity-15 grayscale'}`} />
              ))}
            </div>
            <p className="mt-3 text-center text-lg font-bold text-[#f3efe6]" aria-live="polite">{counter}</p>
          </div>
          <Section title={dm ? 'Shards' : 'Recovered'}>
            {dm ? (
              <>
                <label className="mb-3 flex min-h-[44px] items-start gap-2 rounded-lg border border-rule p-2">
                  <input type="checkbox" className="mt-1 h-5 w-5" checked={data.scrambled} disabled={busy}
                    onChange={(e) => void run(() => put(`${base}/scrambled`, { scrambled: e.target.checked }))} />
                  <span><strong>Scrambled</strong><span className="block text-sm text-ink-soft">For before the party knows how many shards there are: players see only the shards they hold, loose and unnumbered, with no obelisk outline and no total.</span></span>
                </label>
                <p className="mb-2 text-sm text-ink-soft">
                  A found shard becomes an item in the inventory or container you pick, so its weight counts and it moves with the item.
                  {data.visible_to_players ? ' Players see the change and get a notification.' : ' Players can’t see this tracker yet: tick Enable for Players on the Add-ons page.'}
                </p>
                <ul className="space-y-2">
                  {data.pieces.map((p) => (
                    <DmShard key={p.id} p={p} data={data} busy={busy}
                      save={(body) => void run(() => put(pieceUrl(p), body))}
                      saveWeight={(weight) => void run(() => put(`${pieceUrl(p)}/weight`, { weight }))} />
                  ))}
                </ul>
              </>
            ) : <PlayerShardList pieces={data.pieces} />}
          </Section>
        </div>
      )}
    </div>
  );
}

function PlayerShardList({ pieces }: { pieces: TrackerPiece[] }) {
  if (!pieces.length) return <p className="text-ink-soft">No shards yet.</p>;
  return (
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-1">
      {pieces.map((p) => (
        <li key={p.id} className={`flex min-h-[44px] flex-wrap items-center gap-x-2 rounded-lg border px-3 py-1.5 ${p.found ? 'border-accent' : 'border-rule text-ink-soft'}`}>
          <Icon name={p.found ? 'check' : 'minus'} size={18} />
          <span className="font-semibold">{p.label}</span>
          <span className="ml-auto text-sm">{p.found ? `${p.weight ?? '?'} lb` : 'Missing'}</span>
          {p.found && <span className="w-full text-sm text-ink-soft">{p.where ? p.where.label : 'Somewhere with the party'}</span>}
        </li>
      ))}
    </ul>
  );
}

function DmShard({ p, data, busy, save, saveWeight }: {
  p: TrackerPiece; data: Tracker; busy: boolean;
  save: (body: { found: boolean; container_id?: number; weight?: number }) => void;
  saveWeight: (w: number) => void;
}) {
  const places = data.places ?? [];
  const [place, setPlace] = useState<string>('');
  const [weight, setWeight] = useState<string>(String(p.weight ?? 30));
  const [lo, hi] = data.weight_range;
  const w = Number(weight);
  const weightOk = weight !== '' && w >= lo && w <= hi;
  const id = `shard-${p.id}`;
  return (
    <li className={`rounded-lg border p-2 ${p.found ? 'border-accent' : 'border-rule'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Icon name={p.found ? 'check' : 'minus'} size={18} />
        <strong>{p.label}</strong>
        <span className="text-sm text-ink-soft">{p.found ? (p.where ? `with ${p.where.label}` : 'found, place not set') : 'missing'}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <div className="w-24">
          <label className="label" htmlFor={`${id}-w`}>Weight (lb)</label>
          <input id={`${id}-w`} className="field mt-0.5" inputMode="decimal" value={weight}
            onChange={(e) => setWeight(e.target.value.replace(/[^0-9.]/g, ''))}
            onBlur={() => { if (p.found && weightOk && w !== p.weight) saveWeight(w); }} aria-invalid={!weightOk} />
        </div>
        <div className="min-w-[10rem] flex-1">
          <label className="label" htmlFor={`${id}-where`}>{p.found ? 'Where it is' : 'Found by / put in'}</label>
          <select id={`${id}-where`} className="field mt-0.5" value={place || (p.where ? String(p.where.container_id) : '')}
            onChange={(e) => {
              setPlace(e.target.value);
              if (p.found && e.target.value) save({ found: true, container_id: Number(e.target.value) });
            }}>
            <option value="">Choose…</option>
            {places.map((x) => <option key={x.container_id} value={x.container_id}>{x.label}</option>)}
          </select>
        </div>
        {p.found ? (
          <button type="button" className="btn" disabled={busy}
            onClick={() => { if (confirm(`Mark ${p.label} lost? Its item leaves the party's inventory.`)) save({ found: false }); }}>
            Mark lost
          </button>
        ) : (
          <button type="button" className="btn btn-primary" disabled={busy || !place || !weightOk}
            onClick={() => save({ found: true, container_id: Number(place), weight: w })}>
            Mark found
          </button>
        )}
      </div>
      {!weightOk && <p className="mt-1 text-sm text-bad">A shard weighs {lo} to {hi} lb.</p>}
    </li>
  );
}
