import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, del, patch, post, useMutation, useQuery } from '@/api/client';
import type { Encounter, MapT, Npc, Player, Reach, SceneSummary, SceneToken, SceneView } from '@/api/types';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { HpControls } from '@/ui/components/combat';
import { ErrorText, FileButton, Loading } from '@/ui/components/common';
import { TabletopBoard } from '@/ui/components/Tabletop';

/** Where the Battle map add-on's pages live (its own page in the side menu). */
export const battleMapPath = (cid: number, rest = '') => `/c/${cid}/dm/addons/battle-map${rest}`;

/** The DM's virtual tabletop inside Combat: pick a scene (each scene is one map), place tokens, run turns. New scenes
 * are made on the Battle map page (New scene), which opens a tabletop of their own to set the scale. */
export function DmTabletop({ cid, fill = false }: { cid: number; fill?: boolean }) {
  const scenes = useQuery<SceneSummary[]>(`/api/campaigns/${cid}/scenes`);
  const [sid, setSid] = useState<number | null>(null);
  const list = scenes.data ?? [];
  const current = list.find((s) => s.id === sid) ?? list[0];
  if (!scenes.data) return scenes.error ? <ErrorText>{scenes.error}</ErrorText> : <Loading />;
  return (
    <div className={`flex flex-col gap-2 ${fill ? 'h-full' : ''}`}>
      <div className="flex flex-wrap items-end gap-2">
        {list.length > 0 && <ScenePicker list={list} value={current?.id ?? null} onPick={setSid} />}
        <Link className="btn" to={battleMapPath(cid, '/new')}>+ New scene</Link>
      </div>
      {current ? <SceneEditor key={current.id} cid={cid} sid={current.id} fill={fill} />
        : <p className="text-ink-soft">No scenes yet. A scene is one map with a grid, tokens and fog of war; you choose which players can see it.</p>}
    </div>
  );
}

export function ScenePicker({ list, value, onPick }: { list: SceneSummary[]; value: number | null; onPick: (id: number) => void }) {
  return (
    <div>
      <label className="label" htmlFor="scene-pick">Scene</label>
      <select id="scene-pick" className="field mt-1 w-auto" value={value ?? ''} onChange={(e) => onPick(Number(e.target.value))}>
        {list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
    </div>
  );
}

export function SceneEditor({ cid, sid, fill, scaleOpen = false, onScaleDone }: {
  cid: number; sid: number; fill: boolean; scaleOpen?: boolean; onScaleDone?: () => void;
}) {
  const q = useQuery<SceneView>(`/api/scenes/${sid}`, { pollMs: 2500 });
  const { run, error } = useMutation();
  const [settings, setSettings] = useState(false);
  const [scale, setScale] = useState(scaleOpen);
  const scene = q.data;
  if (!scene) return q.error ? <ErrorText>{q.error}</ErrorText> : <Loading />;
  const eid = scene.turn?.encounter_id;
  return (
    <div className={`flex flex-col gap-2 ${fill ? 'min-h-0 flex-1' : ''}`}>
      {/* On the Battle map page the tools stay on one row (swipe it sideways) so the map keeps the screen. */}
      <div className={`flex items-center gap-2 ${fill ? 'shrink-0 flex-nowrap overflow-x-auto pb-1 [&>*]:shrink-0' : 'flex-wrap'}`}>
        <button className="btn" onClick={() => setSettings(true)}>Scene settings…</button>
        <button className="btn" aria-pressed={scale} onClick={() => { setScale(!scale); if (scale) onScaleDone?.(); }}>Scale</button>
        <AddTokens cid={cid} scene={scene} />
        <a className="btn btn-ghost" href={`#/present/c/${cid}/scene/${sid}`} target="_blank" rel="noopener">Present on another screen ↗</a>
        <span className="text-sm text-ink-soft">
          {scene.player_ids?.length ? `${scene.player_ids.length} player${scene.player_ids.length === 1 ? '' : 's'} can view` : 'Hidden from players'}
        </span>
      </div>
      <ErrorText>{error}</ErrorText>
      <SceneSettings cid={cid} scene={scene} open={settings} onClose={() => setSettings(false)} />
      {scale && <ScalePanel scene={scene} compact={fill} onDone={() => { setScale(false); onScaleDone?.(); }} />}
      <div className={fill ? 'min-h-0 flex-1' : ''}>
        <TabletopBoard scene={scene} role="dm" fill={fill} actions={{
          moveToken: (id, x, y) => run(() => patch(`/api/tokens/${id}`, { x, y })),
          measure: (x0, y0, x1, y1) => api<{ squares: number; feet: number }>(`/api/scenes/${sid}/measure`, { method: 'POST', json: { x0, y0, x1, y1 } }).catch(() => undefined),
          reach: (id) => api<Reach>(`/api/tokens/${id}/reach`).catch(() => undefined),
          fog: (edit) => run(() => patch(`/api/scenes/${sid}/fog`, edit)),
          next: eid ? () => void run(() => post(`/api/encounters/${eid}/next`)) : undefined,
          prev: eid ? () => void run(() => post(`/api/encounters/${eid}/prev`)) : undefined,
          tokenPanel: (t) => <TokenTools t={t} />,
        }} />
      </div>
    </div>
  );
}

function TokenTools({ t }: { t: SceneToken }) {
  const { run, busy, error } = useMutation();
  const set = (body: object) => void run(() => patch(`/api/tokens/${t.id}`, body));
  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="chip min-h-[44px] cursor-pointer">
          <input type="checkbox" checked={!!t.hidden} disabled={busy} onChange={(e) => set({ hidden: e.target.checked })} /> Hidden from players
        </label>
        {t.kind !== 'marker' && (
          <>
            <label className="label" htmlFor={`dead-${t.id}`}>Dead</label>
            <select id={`dead-${t.id}`} className="field w-auto" value={t.dead_override == null ? 'auto' : t.dead_override ? 'dead' : 'alive'}
              onChange={(e) => set({ dead: e.target.value === 'auto' ? null : e.target.value === 'dead' })}>
              <option value="auto">By the rules (NPCs at 0 HP)</option>
              <option value="dead">Dead</option>
              <option value="alive">Alive</option>
            </select>
          </>
        )}
        <label className="label" htmlFor={`size-${t.id}`}>Size</label>
        <select id={`size-${t.id}`} className="field w-auto" value={t.size_override ?? ''} onChange={(e) => set({ size: e.target.value === '' ? null : Number(e.target.value) })}>
          <option value="">{t.kind === 'marker' ? '1 square' : 'From the creature'}</option>
          {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} by {n} squares</option>)}
        </select>
        <button className="btn btn-danger" disabled={busy} onClick={() => run(() => del(`/api/tokens/${t.id}`))}>Remove from scene</button>
      </div>
      {t.creature_id != null && <HpControls base={`/api/creatures/${t.creature_id}`} label={t.name} />}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

function AddTokens({ cid, scene }: { cid: number; scene: SceneView }) {
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`).data ?? [];
  const npcs = useQuery<Npc[]>(`/api/campaigns/${cid}/npcs`).data ?? [];
  const { run, busy, error } = useMutation();
  const [marker, setMarker] = useState('');
  const on = new Set(scene.tokens.map((t) => t.creature_id));
  const addable = [...players, ...npcs].filter((c) => !on.has(c.id));
  return (
    <>
      {scene.turn && <button className="btn" disabled={busy} onClick={() => run(() => post(`/api/scenes/${scene.id}/tokens/from-encounter`))}>Add combatants from “{scene.turn.name}”</button>}
      {addable.length > 0 && (
        <>
          <label className="sr-only" htmlFor={`add-tok-${scene.id}`}>Add a creature to the scene</label>
          <select id={`add-tok-${scene.id}`} className="field w-auto" value="" onChange={(e) => {
            const v = Number(e.target.value);
            if (v) void run(() => post(`/api/scenes/${scene.id}/tokens`, { creature_id: v, x: 0, y: 0 }));
          }}>
            <option value="">Add a creature…</option>
            {addable.map((c) => <option key={c.id} value={c.id}>{c.name}{c.kind === 'npc' ? ' (NPC)' : ''}</option>)}
          </select>
        </>
      )}
      <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); if (marker.trim()) void run(() => post(`/api/scenes/${scene.id}/tokens`, { name: marker.trim(), x: 0, y: 0, hidden: true })).then(() => setMarker('')); }}>
        <label className="sr-only" htmlFor={`marker-${scene.id}`}>Marker name</label>
        <input id={`marker-${scene.id}`} className="field w-36" placeholder="Marker name" value={marker} onChange={(e) => setMarker(e.target.value)} />
        <button className="btn" disabled={busy || !marker.trim()}>Add marker</button>
      </form>
      <ErrorText>{error}</ErrorText>
    </>
  );
}

type SceneForm = { name: string; map_id: number | null; encounter_id: number | null; player_ids: number[] };

function SceneFields({ cid, value, onChange }: { cid: number; value: SceneForm; onChange: (v: SceneForm) => void }) {
  const maps = useQuery<MapT[]>(`/api/campaigns/${cid}/maps`).data ?? [];
  const encounters = useQuery<Encounter[]>(`/api/campaigns/${cid}/encounters`).data ?? [];
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`).data ?? [];
  const up = useMutation();
  const upload = (f: File) => {
    const fd = new FormData();
    fd.append('file', f);
    return up.run(() => api<MapT>(`/api/campaigns/${cid}/maps/import`, { method: 'POST', body: fd }))
      .then((m) => m && onChange({ ...value, map_id: m.id, name: value.name || m.name }));
  };
  return (
    <div className="space-y-3">
      <div><label className="label" htmlFor="scene-name">Name</label>
        <input id="scene-name" className="field mt-1" value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} /></div>
      <div className="flex flex-wrap items-end gap-2">
        <div><label className="label" htmlFor="scene-map">Map</label>
          <select id="scene-map" className="field mt-1 w-auto" value={value.map_id ?? ''} onChange={(e) => onChange({ ...value, map_id: e.target.value ? Number(e.target.value) : null })}>
            <option value="">No map (blank grid)</option>
            {maps.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select></div>
        <FileButton label="Upload a map image" accept="image/png,image/jpeg,image/webp,image/gif" onFile={upload} disabled={up.busy}>Upload a map image…</FileButton>
      </div>
      <ErrorText>{up.error}</ErrorText>
      <div><label className="label" htmlFor="scene-enc">Turn order from</label>
        <select id="scene-enc" className="field mt-1 w-auto" value={value.encounter_id ?? ''} onChange={(e) => onChange({ ...value, encounter_id: e.target.value ? Number(e.target.value) : null })}>
          <option value="">The running encounter</option>
          {encounters.map((e) => <option key={e.id} value={e.id}>{e.name}{e.status === 'ended' ? ' (ended)' : ''}</option>)}
        </select></div>
      <fieldset>
        <legend className="label">Players who can view this scene</legend>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {players.map((p) => (
            <label key={p.id} className="chip min-h-[44px] cursor-pointer">
              <input type="checkbox" checked={value.player_ids.includes(p.id)}
                onChange={(e) => onChange({ ...value, player_ids: e.target.checked ? [...value.player_ids, p.id] : value.player_ids.filter((x) => x !== p.id) })} />
              {p.name}
            </label>
          ))}
          {players.length > 1 && <button type="button" className="btn btn-ghost" onClick={() => onChange({ ...value, player_ids: players.map((p) => p.id) })}>Everyone</button>}
        </div>
      </fieldset>
    </div>
  );
}

/** Step one of a new scene (the Battle map's New scene page): name, map, players, turn order. Creating it opens the
 * scene's own tabletop with the Scale panel, to line the squares up with the map. */
export function NewSceneForm({ cid, onCreated, onCancel }: { cid: number; onCreated: (id: number) => void; onCancel: () => void }) {
  const [form, setForm] = useState<SceneForm>({ name: '', map_id: null, encounter_id: null, player_ids: [] });
  const m = useMutation();
  const create = () => void m.run(() => post<SceneView>(`/api/campaigns/${cid}/scenes`, form)).then((s) => s && onCreated(s.id));
  return (
    <section aria-labelledby="new-scene-title" className="card mx-auto w-full max-w-2xl space-y-3 p-4">
      <h2 id="new-scene-title" className="font-display text-xl font-semibold">New scene</h2>
      <SceneFields cid={cid} value={form} onChange={setForm} />
      <p className="text-sm text-ink-soft">Next you set the scale: line the squares up with the map.</p>
      <ErrorText>{m.error}</ErrorText>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={!form.name.trim() || m.busy} onClick={create}>Create and set the scale</button>
      </div>
    </section>
  );
}

/** The scale of a scene: how big a square is on the map image, and where the grid starts. Changes show on the board
 * at once. A square is always 5 feet (SRD); the DM only matches the squares to the picture. */
function ScalePanel({ scene, compact = false, onDone }: { scene: SceneView; compact?: boolean; onDone: () => void }) {
  const m = useMutation();
  const g = scene.grid;
  const W = scene.image?.width ?? null;
  const setGrid = (body: object) => void m.run(() => patch(`/api/scenes/${scene.id}`, body));
  const across = W ? Math.round((W - g.x) / g.px * 10) / 10 : null;
  return (
    <section aria-label="Scale" className={`rounded-lg border border-accent bg-card p-2 ${compact ? 'max-h-[38dvh] shrink-0 overflow-y-auto' : ''}`}>
      <div className="grid grid-cols-2 items-end gap-2 sm:flex sm:flex-wrap">
        <NumberField id="scale-px" label="Square size (pixels)" value={g.px} step={1} onCommit={(v) => setGrid({ grid_px: Math.max(8, v) })} />
        {W && across != null && (
          <NumberField id="scale-across" label="Squares across the map" value={across} step={1}
            onCommit={(n) => n > 0 && setGrid({ grid_px: Math.max(8, Math.round(((W - g.x) / n) * 100) / 100) })} />
        )}
        <NumberField id="scale-x" label="Shift right" value={g.x} step={1} onCommit={(v) => setGrid({ grid_x: v })} />
        <NumberField id="scale-y" label="Shift down" value={g.y} step={1} onCommit={(v) => setGrid({ grid_y: v })} />
        <label className="chip min-h-[44px] cursor-pointer"><input type="checkbox" checked={g.show} onChange={(e) => setGrid({ show_grid: e.target.checked })} /> Show grid</label>
        <button type="button" className="btn btn-primary ml-auto" onClick={onDone}>Done</button>
      </div>
      <p className="mt-1 text-sm text-ink-soft">Each square is {g.feet} feet (SRD). If the map has its own grid, count its squares across and enter that number, then nudge the shift until the lines match.</p>
      <ErrorText>{m.error}</ErrorText>
    </section>
  );
}

function SceneSettings({ cid, scene, open, onClose }: { cid: number; scene: SceneView; open: boolean; onClose: () => void }) {
  const [form, setForm] = useState<SceneForm>({
    name: scene.name, map_id: scene.map_id ?? null, encounter_id: scene.encounter_id ?? null, player_ids: scene.player_ids ?? [],
  });
  const m = useMutation();
  const g = scene.grid;
  const setGrid = (body: object) => void m.run(() => patch(`/api/scenes/${scene.id}`, body));
  return (
    <BottomSheet open={open} onClose={onClose} title={`Scene settings: ${scene.name}`}
      footer={
        <div className="flex flex-wrap justify-between gap-2">
          <button className="btn btn-danger" onClick={() => { if (confirm(`Delete the scene “${scene.name}”? Its tokens and fog go too; the map stays.`)) void m.run(() => del(`/api/scenes/${scene.id}`)).then(onClose); }}>Delete scene</button>
          <button className="btn btn-primary" disabled={!form.name.trim() || m.busy} onClick={() => void m.run(() => patch(`/api/scenes/${scene.id}`, form)).then((r) => r && onClose())}>Save</button>
        </div>
      }>
      <SceneFields cid={cid} value={form} onChange={setForm} />
      <fieldset className="mt-4 space-y-2">
        <legend className="font-semibold">Grid</legend>
        <p className="text-sm text-ink-soft">Each square is {g.feet} feet (SRD). Match the squares to the map's own grid.</p>
        <div className="flex flex-wrap items-end gap-2">
          <NumberField id="grid-px" label="Square size (pixels)" value={g.px} step={1} onCommit={(v) => setGrid({ grid_px: v })} />
          <NumberField id="grid-x" label="Shift right" value={g.x} step={1} onCommit={(v) => setGrid({ grid_x: v })} />
          <NumberField id="grid-y" label="Shift down" value={g.y} step={1} onCommit={(v) => setGrid({ grid_y: v })} />
          <label className="chip min-h-[44px] cursor-pointer"><input type="checkbox" checked={g.show} onChange={(e) => setGrid({ show_grid: e.target.checked })} /> Show grid</label>
        </div>
      </fieldset>
      <fieldset className="mt-4 space-y-2">
        <legend className="font-semibold">Fog of war</legend>
        <div className="flex flex-wrap gap-2">
          <label className="chip min-h-[44px] cursor-pointer"><input type="checkbox" checked={scene.fog_on} onChange={(e) => setGrid({ fog_on: e.target.checked })} /> Fog on</label>
          <button className="btn" onClick={() => void m.run(() => patch(`/api/scenes/${scene.id}/fog`, { all: 'reveal' }))}>Reveal everything</button>
          <button className="btn" onClick={() => void m.run(() => patch(`/api/scenes/${scene.id}/fog`, { all: 'hide' }))}>Cover everything</button>
        </div>
        <p className="text-sm text-ink-soft">Use the Reveal fog and Hide fog tools on the map to paint squares.</p>
      </fieldset>
      <ErrorText>{m.error}</ErrorText>
    </BottomSheet>
  );
}

function NumberField({ id, label, value, step, onCommit }: { id: string; label: string; value: number; step: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  // Follow the value when it changes elsewhere (e.g. "Squares across" changes the square size).
  const [seen, setSeen] = useState(value);
  if (seen !== value) { setSeen(value); setText(String(value)); }
  const commit = (v: number) => { setText(String(v)); onCommit(v); };
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <div className="mt-1 flex items-center gap-1">
        <button type="button" className="btn btn-ghost px-3" aria-label={`${label}: less`} onClick={() => commit(Math.round((value - step) * 10) / 10)}>−</button>
        <input id={id} className="field w-20 text-center" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)}
          onBlur={() => { const n = Number(text); if (Number.isFinite(n) && n !== value) onCommit(n); else setText(String(value)); }} />
        <button type="button" className="btn btn-ghost px-3" aria-label={`${label}: more`} onClick={() => commit(Math.round((value + step) * 10) / 10)}>+</button>
      </div>
    </div>
  );
}
