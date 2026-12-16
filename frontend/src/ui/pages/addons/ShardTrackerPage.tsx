import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { patch, post, put, useMutation, useQuery } from '@/api/client';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { PackPicker } from '@/ui/components/PackPicker';
import { Icon } from '@/ui/components/Icon';
import { PageHeader } from '@/ui/components/PageHeader';
import { addonBase, TRACKER, type Tracker } from './api';
import { LooseShards } from './LooseShards';

/**
 * The shard tracker: an artifact broken into pieces, drawn as stacked layers on one shared canvas (base first, then
 * each piece). The DM marks pieces found or lost; players see the base and the pieces the party holds (the
 * server never sends them a missing piece's picture). The DM sees missing pieces faint and grey.
 */
export default function ShardTrackerPage() {
  const params = useParams();
  const cid = Number(params.cid);
  const pid = params.pid ? Number(params.pid) : null;
  const dm = !pid;
  const base = `${addonBase(cid, pid)}/addons/${TRACKER}`;
  const { data, error } = useQuery<Tracker>(base, { pollMs: dm ? undefined : 15000 });
  const { run, busy, error: saveError } = useMutation();
  const [choosing, setChoosing] = useState(false);
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;

  const title = data.title || 'Shard tracker';
  const fromPack = (pack: string, index: number) =>
    run(() => post(`${base}/from-pack`, { pack, index })).then((r) => { if (r) setChoosing(false); });
  const counter = data.total == null
    ? `${data.found_count} ${data.found_count === 1 ? 'shard' : 'shards'} recovered`
    : `${data.found_count} / ${data.total} shards found`;
  const loose = !dm && data.scrambled;

  return (
    <div>
      <PageHeader title={title} subtitle={data.total || loose ? counter : undefined}
        actions={dm ? (
          <>
            <button type="button" className="btn" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
              <Icon name="upload" size={18} /> {data.builtin ? 'Use your own images' : 'Change tracker'}
            </button>
            {!data.builtin && (
              <button type="button" className="btn" disabled={busy}
                onClick={() => { if (confirm('Go back to the built-in obelisk? Your uploaded images are removed.')) void run(() => post(`${base}/builtin`)); }}>
                Use the built-in obelisk
              </button>
            )}
          </>
        ) : undefined} />
      <ErrorText>{saveError}</ErrorText>
      {dm && choosing && (
        <Section title="Trackers in your content packs">
          <p className="mb-2 text-sm text-ink-soft">
            A tracker is one base image and one transparent image per shard, all the same size, kept in a content pack (.tabletpack).
          </p>
          <PackPicker kind="trackers" busy={busy} onPick={fromPack} />
        </Section>
      )}

      {loose ? (
        <div className="rounded-xl bg-[#1d1c1a] p-3 md:p-6">
          <LooseShards pieces={data.pieces} />
          <p className="mt-3 text-center text-lg font-bold text-[#f3efe6]" aria-live="polite">{counter}</p>
        </div>
      ) : !data.total ? (
        <Section title="No tracker yet">
          {dm ? (
            <div className="space-y-2">
              <p>Choose a tracker from a content pack: one base image and one transparent image per shard, all the same size, so they stack into the whole artifact.</p>
              <PackPicker kind="trackers" busy={busy} onPick={fromPack} />
            </div>
          ) : <p>The DM hasn’t set this up yet.</p>}
        </Section>
      ) : (
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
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
            {dm && (
              <label className="mb-3 flex min-h-[44px] items-start gap-2 rounded-lg border border-rule p-2">
                <input type="checkbox" className="mt-1 h-5 w-5" checked={data.scrambled} disabled={busy}
                  onChange={(e) => void run(() => put(`${base}/scrambled`, { scrambled: e.target.checked }))} />
                <span><strong>Scrambled</strong><span className="block text-sm text-ink-soft">For before the party knows how many shards there are: players see only the shards they hold, loose and unnumbered, with no obelisk outline and no total.</span></span>
              </label>
            )}
            {dm && <p className="mb-2 text-sm text-ink-soft">Tap a shard to mark it found or lost. {data.visible_to_players ? 'Players see the change and get a notification.' : 'Players can’t see this tracker yet: tick Enable for Players on the Add-ons page.'}</p>}
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-1 lg:grid-cols-2">
              {data.pieces.map((p) => (
                <li key={p.id}>
                  {dm ? (
                    <button type="button" className={`btn w-full justify-start ${p.found ? 'btn-primary' : ''}`} aria-pressed={p.found} disabled={busy}
                      onClick={() => void run(() => put(`${base}/pieces/${encodeURIComponent(p.id)}`, { found: !p.found }))}>
                      <Icon name={p.found ? 'check' : 'minus'} size={18} />
                      {p.label}<span className="sr-only">{p.found ? ' (found)' : ' (missing)'}</span>
                    </button>
                  ) : (
                    <p className={`flex min-h-[44px] items-center gap-2 rounded-lg border px-3 ${p.found ? 'border-accent font-semibold' : 'border-rule text-ink-soft'}`}>
                      <Icon name={p.found ? 'check' : 'minus'} size={18} /> {p.label} <span className="ml-auto text-sm">{p.found ? 'Found' : 'Missing'}</span>
                    </p>
                  )}
                </li>
              ))}
            </ul>
            {dm && (
              <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={(e) => {
                e.preventDefault();
                const v = String(new FormData(e.currentTarget).get('title') ?? '');
                void run(() => patch(`/api/campaigns/${cid}/addons/${TRACKER}`, { title: v }));
              }}>
                <div className="min-w-0 flex-1">
                  <label className="label" htmlFor="tracker-title">Name shown to players</label>
                  <input id="tracker-title" name="title" className="field w-full" defaultValue={data.title} placeholder="Shard tracker" maxLength={120} />
                </div>
                <button type="submit" className="btn" disabled={busy}>Save name</button>
              </form>
            )}
          </Section>
        </div>
      )}
    </div>
  );
}
