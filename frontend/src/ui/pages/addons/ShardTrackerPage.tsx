import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { put, useMutation, useQuery } from '@/api/client';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { Icon } from '@/ui/components/Icon';
import { PageHeader } from '@/ui/components/PageHeader';
import { addonBase, TRACKER, type Tracker, type TrackerPiece } from './api';
import { LooseShards } from './LooseShards';

/** The artwork can be shown as separate recovered shards or stacked to reconstruct the obelisk.
 * Only the DM changes the saved mode. The preview never changes it or sends any images to players.
 */
export default function ShardTrackerPage() {
  const params = useParams();
  const cid = Number(params.cid);
  const pid = params.pid ? Number(params.pid) : null;
  const dm = !pid;
  const base = `${addonBase(cid, pid)}/addons/${TRACKER}`;
  const { data, error } = useQuery<Tracker>(base, { pollMs: dm ? undefined : 15000 });
  const { run, busy, error: saveError } = useMutation();
  const [preview, setPreview] = useState(false);
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;

  const counter = data.total == null
    ? `${data.found_count} ${data.found_count === 1 ? 'shard' : 'shards'} recovered`
    : `${data.found_count} / ${data.total} shards found`;
  const loose = data.scrambled;
  const pieces = dm || !loose ? data.pieces : data.pieces.filter(p => p.found);
  const pieceUrl = (p: TrackerPiece) => `${base}/pieces/${encodeURIComponent(p.id)}`;
  const toggleMode = () => {
    if (loose && !confirm('Do you wish to assemble to obelisk?')) return;
    void run(() => put(`${base}/scrambled`, { scrambled: !loose }));
  };

  return (
    <div className="space-y-4">
      <PageHeader title={loose ? 'Shards' : 'Obelisk'} />
      <ErrorText>{saveError}</ErrorText>
      <div className="rounded-xl bg-[#1d1c1a] p-3 md:p-6">
        {loose ? <LooseShards pieces={data.pieces.filter(p => p.found)} /> : <ObeliskImage data={data} />}
        <p className="mt-3 text-center text-lg font-bold text-[#f3efe6]" aria-live="polite">{counter}</p>
        {dm && (
          <div className="mt-3 flex justify-end gap-2">
            {loose && <button type="button" className="btn min-h-[44px] min-w-[44px] bg-card text-ink" title="Preview assembled"
              aria-label="Preview assembled" disabled={busy} onClick={() => setPreview(true)}><Icon name="eye" size={20} /></button>}
            <button type="button" className="btn btn-primary" disabled={busy} onClick={toggleMode}>
              {loose ? 'Assemble' : 'Shatter'}
            </button>
          </div>
        )}
      </div>

      <Section title="Shard list">
        {dm && (
          <p className="mb-2 text-sm text-ink-soft">
            Unrecovered shards are stored in the Vault. Assign a recovered shard to a player’s inventory.
            {data.visible_to_players ? ' Players see the change and get a notification.' : ' Players can’t see this tracker yet: tick Enable for Players on the Add-ons page.'}
          </p>
        )}
        {pieces.length ? (
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Shard table scroll area">
            <table aria-label="Shard list" className={`w-full text-left text-sm ${dm ? 'min-w-[42rem]' : 'min-w-[20rem]'}`}>
              <thead>
                <tr className="border-b border-rule text-ink-soft">
                  <th scope="col" className="px-2 py-2">Shard</th>
                  <th scope="col" className="px-2 py-2">Status</th>
                  <th scope="col" className="px-2 py-2">Weight (lb)</th>
                  <th scope="col" className="px-2 py-2">Location</th>
                  {dm && <th scope="col" className="px-2 py-2">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {pieces.map(p => dm ? (
                  <DmShard key={p.id} p={p} data={data} busy={busy}
                    save={(body) => void run(() => put(pieceUrl(p), body))}
                    saveWeight={(weight) => void run(() => put(`${pieceUrl(p)}/weight`, { weight }))} />
                ) : <PlayerShard key={p.id} p={p} />)}
              </tbody>
            </table>
          </div>
        ) : <p className="text-ink-soft">No shards yet.</p>}
      </Section>
      {dm && loose && (
        <BottomSheet open={preview} onClose={() => setPreview(false)} title="Preview assembled" wide>
          <div className="rounded-xl bg-[#1d1c1a] p-3 md:p-6">
            <ObeliskImage data={data} />
            <p className="mt-3 text-center text-lg font-bold text-[#f3efe6]">{counter}</p>
          </div>
          <p className="mt-2 text-sm text-ink-soft">Only you can see this preview. The shards remain separate until you assemble them.</p>
        </BottomSheet>
      )}
    </div>
  );
}

function ObeliskImage({ data }: { data: Tracker }) {
  return (
    <div role="img" aria-label="Assembled obelisk" className="relative mx-auto"
      style={{ aspectRatio: `${data.width ?? 2} / ${data.height ?? 3}`, width: `min(100%, 28rem, calc(70dvh * ${data.width ?? 2} / ${data.height ?? 3}))` }}>
      {data.base_url && <img src={data.base_url} alt="" className="pointer-events-none absolute inset-0 h-full w-full" />}
      {data.pieces.map(p => p.image_url && (
        <img key={p.id} src={p.image_url} alt="" draggable={false}
          className={`pointer-events-none absolute inset-0 h-full w-full transition-[opacity,filter] duration-500 ${p.found ? '' : 'opacity-15 grayscale'}`} />
      ))}
    </div>
  );
}

function ShardStatus({ found }: { found: boolean }) {
  return <span className={`flex items-center gap-1 ${found ? 'font-semibold' : 'text-ink-soft'}`}><Icon name={found ? 'check' : 'minus'} size={18} />{found ? 'Found' : 'Missing'}</span>;
}

function PlayerShard({ p }: { p: TrackerPiece }) {
  return (
    <tr className="border-b border-rule last:border-0">
      <th scope="row" className="px-2 py-2 font-semibold">{p.label}</th>
      <td className="px-2 py-2"><ShardStatus found={p.found} /></td>
      <td className="px-2 py-2 whitespace-nowrap">{p.found ? p.weight ?? '?' : '—'}</td>
      <td className="px-2 py-2">{p.found ? (p.where?.label ?? 'Somewhere with the party') : '—'}</td>
    </tr>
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
  const [editing, setEditing] = useState(false);
  const currentPlace = places.find(x => x.container_id === p.where?.container_id);
  const [lo, hi] = data.weight_range;
  const w = Number(weight);
  const weightOk = weight !== '' && w >= lo && w <= hi;
  const id = `shard-${p.id}`;
  return (
    <tr className="border-b border-rule last:border-0">
      <th scope="row" className="px-2 py-2 align-top font-semibold">{p.label}</th>
      <td className="px-2 py-2 align-top"><ShardStatus found={p.found} /></td>
      <td className="w-28 px-2 py-2 align-top">
        {editing ? <>
          <input id={`${id}-w`} aria-label="Weight (lb)" className="field min-h-[44px]" inputMode="decimal"
            value={weight} disabled={busy} autoFocus
            onChange={e => setWeight(e.target.value.replace(/[^0-9.]/g, ''))}
            onKeyDown={e => {
              if (e.key === 'Enter' && weightOk) e.currentTarget.blur();
              if (e.key === 'Escape') setEditing(false);
            }}
            onBlur={() => {
              if (!weightOk) return;
              setEditing(false);
              if (w !== p.weight) saveWeight(w);
            }} aria-invalid={!weightOk}
            aria-describedby={!weightOk ? `${id}-weight-error` : undefined} />
          {!weightOk && <p id={`${id}-weight-error`} className="mt-1 text-sm text-bad">A shard weighs {lo} to {hi} lb.</p>}
        </> : <button type="button" className="min-h-[44px] min-w-[44px] rounded px-2 text-ink underline-offset-2 hover:underline" aria-label="Override weight" disabled={busy}
          onClick={() => { setWeight(String(p.weight ?? 30)); setEditing(true); }}>{p.weight ?? 30}</button>}
      </td>
      <td className="min-w-[13rem] px-2 py-2 align-top">
        <select id={`${id}-where`} aria-label={p.found ? 'Where it is' : 'Found by / put in'} className="field min-h-[44px]"
          value={place || (currentPlace ? String(currentPlace.container_id) : '')} disabled={busy}
          onChange={e => {
            setPlace(e.target.value);
            if (p.found && e.target.value) save({ found: true, container_id: Number(e.target.value) });
          }}>
          <option value="">Choose…</option>
          <optgroup label="Player inventories">
            {places.map(x => <option key={x.container_id} value={x.container_id}>{x.label}</option>)}
          </optgroup>
        </select>
        {p.where && <p className="mt-1 text-sm text-ink-soft">{p.found ? `with ${p.where.label}` : p.where.label}</p>}
      </td>
      <td className="whitespace-nowrap px-2 py-2 align-top">
        {p.found ? (
          <button type="button" className="btn" disabled={busy}
            onClick={() => { if (confirm(`Mark ${p.label} lost? It returns to the Vault.`)) { setPlace(''); save({ found: false }); } }}>Mark lost</button>
        ) : (
          <button type="button" className="btn btn-primary" disabled={busy || !place || editing}
            onClick={() => save({ found: true, container_id: Number(place) })}>Mark found</button>
        )}
      </td>
    </tr>
  );
}
