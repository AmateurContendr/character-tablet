import { useState } from 'react';
import { api, del, patch, post, useMutation, useQuery } from '@/api/client';
import { PIN_TYPES, type Location, type MapT, type Pin, type PinType } from '@/api/types';
import { API_BASE } from '@/config';
import { BottomSheet } from './BottomSheet';
import { ContainerView, ErrorText, FileButton, cap } from './common';
import { Icon } from './Icon';
import { PackPicker } from './PackPicker';
import { ImagePicker, LabelsToggle, MapCanvas, PIN_TYPE_LABELS, imageName, useShowLabels } from './MapCanvas';

const IMAGE_TYPES = 'image/png,image/jpeg,image/gif,image/webp';

function TypeSelect({ id, value, onChange }: { id: string; value: PinType; onChange: (t: PinType) => void }) {
  return (
    <select id={id} className="field mt-1" value={value} onChange={(e) => onChange(e.target.value as PinType)}>
      {PIN_TYPES.map((t) => <option key={t} value={t}>{PIN_TYPE_LABELS[t]}</option>)}
    </select>
  );
}

/**
 * The DM's map: pan and zoom, pins by type, labels on or off, switch between the map's images. Add, move, rename
 * and delete pins; choose whether players see the map and each pin.
 */
export function MapView({ cid, map, onOpenMap }: { cid: number; map: MapT; onOpenMap: (id: number) => void }) {
  const locations = useQuery<Location[]>(`/api/campaigns/${cid}/locations`).data ?? [];
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [mode, setMode] = useState<'place' | 'move' | null>(null);
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null);
  const [imageKey, setImageKey] = useState('base');
  const [showLabels, setShowLabels] = useShowLabels();
  const [settings, setSettings] = useState(false);
  const { run, busy, error } = useMutation();
  const selected = map.pins.find((p) => p.id === selectedId) ?? null;
  const image = map.images.find((i) => i.key === imageKey) ?? map.images[0];

  const onMapTap = (x: number, y: number) => {
    if (mode === 'place') { setDraft({ x, y }); setMode(null); setSelectedId(null); }
    else if (mode === 'move' && selected) { void run(() => patch(`/api/pins/${selected.id}`, { x, y })); setMode(null); }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {image && (
          <button type="button" className={`btn ${mode === 'place' ? 'btn-primary' : ''}`} aria-pressed={mode === 'place'}
            onClick={() => { setMode(mode === 'place' ? null : 'place'); setDraft(null); }}>
            <Icon name="pin" size={18} /> {mode === 'place' ? 'Cancel adding a pin' : 'Add pin'}
          </button>
        )}
        <ImagePicker images={map.images} value={image?.key ?? 'base'} onChange={setImageKey} />
        {image && <LabelsToggle value={showLabels} onChange={setShowLabels} />}
        <span className={`chip ${map.revealed ? '' : 'bg-paper-2'}`}>{map.revealed ? 'Players can see this map' : 'Hidden from players'}</span>
        <button type="button" className="btn ml-auto" onClick={() => setSettings(true)}><Icon name="cog" size={18} /> Map settings</button>
      </div>
      <ErrorText>{error}</ErrorText>
      {image ? (
        <MapCanvas name={map.name} url={image.url} width={image.width} height={image.height} showLabels={showLabels}
          pins={draft ? [...map.pins, { id: -1, x: draft.x, y: draft.y, label: 'New pin', type: 'landmark', location_id: null, location_name: null }] : map.pins}
          selectedId={draft ? -1 : selectedId} onPinTap={(p) => { if (!mode && p.id > 0) { setSelectedId(p.id); setDraft(null); } }} onMapTap={onMapTap}
          picking={mode === 'place' ? 'Tap the map where the pin goes' : mode === 'move' ? `Tap the new spot for ${selected?.label || 'the pin'}` : null}
        />
      ) : (
        <div className="rounded-lg border border-dashed border-rule p-6 text-center">
          <p className="text-ink-soft">This map has no image yet.</p>
          <FileButton label="Upload a map image" accept={IMAGE_TYPES} disabled={busy} className="btn btn-primary mt-2"
            onFile={(f) => run(() => uploadImage(map.id, f, 'base'))} />
        </div>
      )}
      {draft && <NewPinForm cid={cid} mapId={map.id} at={draft} locations={locations} onDone={(id) => { setDraft(null); if (id) setSelectedId(id); }} />}
      {selected && !draft && (
        <PinPanel key={selected.id} pin={selected} cid={cid} moving={mode === 'move'} onMove={() => setMode(mode === 'move' ? null : 'move')}
          onClose={() => { setSelectedId(null); setMode(null); }} onOpenMap={onOpenMap} />
      )}
      <MapSettings key={map.name} map={map} open={settings} onClose={() => setSettings(false)} />
    </div>
  );
}

function uploadImage(mapId: number, f: File, key: string, role = '') {
  const fd = new FormData();
  fd.append('file', f);
  if (role) fd.append('role', role);
  return api<MapT>(`/api/maps/${mapId}/image?key=${encodeURIComponent(key)}`, { method: 'POST', body: fd });
}

function NewPinForm({ cid, mapId, at, locations, onDone }: {
  cid: number; mapId: number; at: { x: number; y: number }; locations: Location[]; onDone: (newId?: number) => void;
}) {
  const [loc, setLoc] = useState('none');
  const [newName, setNewName] = useState('');
  const [label, setLabel] = useState('');
  const [type, setType] = useState<PinType>('landmark');
  const [hidden, setHidden] = useState(false);
  const { run, busy, error } = useMutation();
  const name = label.trim() || (loc === 'new' ? newName.trim() : locations.find((l) => String(l.id) === loc)?.name ?? '');
  return (
    <form className="card space-y-2 p-3" aria-label="New pin" onSubmit={(e) => {
      e.preventDefault();
      void run(async () => {
        let locationId = loc !== 'none' && loc !== 'new' ? Number(loc) : null;
        if (loc === 'new' && newName.trim()) locationId = (await post<Location>(`/api/campaigns/${cid}/locations`, { name: newName.trim() })).id;
        return post<Pin>(`/api/maps/${mapId}/pins`, { x: at.x, y: at.y, label: name, type, location_id: locationId, revealed: !hidden });
      }).then((p) => p && onDone(p.id));
    }}>
      <h3 className="font-display font-semibold">New pin</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="pin-label">Label</label>
          <input id="pin-label" className="field mt-1" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Miller's Cottage" />
        </div>
        <div>
          <label className="label" htmlFor="pin-type">Type</label>
          <TypeSelect id="pin-type" value={type} onChange={setType} />
        </div>
        <div>
          <label className="label" htmlFor="pin-loc">Linked location</label>
          <select id="pin-loc" className="field mt-1" value={loc} onChange={(e) => setLoc(e.target.value)}>
            <option value="none">None</option>
            <option value="new">New location…</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
        {loc === 'new' && (
          <div>
            <label className="label" htmlFor="pin-new">New location name</label>
            <input id="pin-new" className="field mt-1" value={newName} onChange={(e) => setNewName(e.target.value)} />
          </div>
        )}
      </div>
      <label className="flex min-h-[44px] items-center gap-2">
        <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> Hide this pin from players
      </label>
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={busy || !name}>Add pin</button>
        <button type="button" className="btn" onClick={() => onDone()}>Cancel</button>
      </div>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

function PinPanel({ pin, cid, moving, onMove, onClose, onOpenMap }: {
  pin: Pin; cid: number; moving: boolean; onMove: () => void; onClose: () => void; onOpenMap: (id: number) => void;
}) {
  const loc = useQuery<Location>(pin.location_id ? `/api/locations/${pin.location_id}` : null).data;
  const [label, setLabel] = useState(pin.label);
  const { run, error } = useMutation();
  const title = pin.label || loc?.name || 'Pin';
  return (
    <aside className="card space-y-3 p-3" aria-label={`Pin: ${title}`}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-display text-xl font-semibold">{title}</h3>
        <button className="btn btn-ghost" onClick={onClose} aria-label="Close panel">✕</button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => patch(`/api/pins/${pin.id}`, { label: label.trim() })); }}>
          <div className="flex-1">
            <label className="label" htmlFor={`pin-${pin.id}-label`}>Label</label>
            <input id={`pin-${pin.id}-label`} className="field mt-1" value={label} onChange={(e) => setLabel(e.target.value)} />
          </div>
          <button className="btn" disabled={label.trim() === pin.label}>Rename</button>
        </form>
        <div>
          <label className="label" htmlFor={`pin-${pin.id}-type`}>Type</label>
          <TypeSelect id={`pin-${pin.id}-type`} value={pin.type} onChange={(t) => void run(() => patch(`/api/pins/${pin.id}`, { type: t }))} />
        </div>
      </div>
      <label className="flex min-h-[44px] items-center gap-2">
        <input type="checkbox" checked={pin.revealed !== false} onChange={(e) => run(() => patch(`/api/pins/${pin.id}`, { revealed: e.target.checked }))} />
        Players can see this pin{pin.location_id ? ' (once they know the place)' : ''}
      </label>
      {loc && (
        <>
          <p>{loc.details || <span className="text-ink-soft">No details yet.</span>}</p>
          {loc.dm_notes && <p className="rounded bg-paper-2 p-2 text-sm"><strong>DM notes:</strong> {loc.dm_notes}</p>}
          <label className="flex min-h-[44px] items-center gap-2">
            <input type="checkbox" checked={loc.revealed} onChange={(e) => run(() => patch(`/api/locations/${loc.id}`, { revealed: e.target.checked }))} />
            Players know about this place
          </label>
          <div>
            <h4 className="font-semibold">NPCs here</h4>
            {loc.npcs.length ? (
              <ul className="mt-1 flex flex-wrap gap-1">{loc.npcs.map((n) => <li key={n.id} className="chip">{n.name} · {cap(n.disposition)}</li>)}</ul>
            ) : <p className="text-sm text-ink-soft">None.</p>}
            {loc.players.length > 0 && <p className="mt-1 text-sm">Party members here: {loc.players.map((p) => p.name).join(', ')}</p>}
          </div>
          <div>
            <h4 className="font-semibold">Items of interest</h4>
            {loc.items_of_interest.length ? (
              <ul className="mt-1 list-disc pl-5 text-sm">{loc.items_of_interest.map((i) => <li key={i.id}><strong>{i.name}</strong>{i.description ? `: ${i.description}` : ''}</li>)}</ul>
            ) : <p className="text-sm text-ink-soft">None.</p>}
          </div>
          {loc.containers.length > 0 && (
            <div>
              <h4 className="font-semibold">Containers</h4>
              {loc.containers.map((c) => <ContainerView key={c.id} c={c} />)}
            </div>
          )}
          {loc.children.length > 0 && <p className="text-sm">Places inside: {loc.children.map((c) => c.name).join(', ')}</p>}
          <div className="flex flex-wrap gap-2">
            {loc.sub_map_id ? (
              <button className="btn" onClick={() => onOpenMap(loc.sub_map_id!)}>Open {loc.name} map</button>
            ) : (
              <button className="btn" onClick={() => run(async () => { const m = await post<MapT>(`/api/campaigns/${cid}/maps`, { name: `${loc.name} map`, location_id: loc.id }); onOpenMap(m.id); return m; })}>Add a sub-map</button>
            )}
          </div>
        </>
      )}
      {!pin.location_id && <p className="text-sm text-ink-soft">This pin isn’t linked to a location.</p>}
      <div className="flex flex-wrap gap-2">
        <button className={`btn ${moving ? 'btn-primary' : ''}`} aria-pressed={moving} onClick={onMove}>{moving ? 'Cancel move' : 'Move pin'}</button>
        <button className="btn btn-danger" onClick={() => run(() => del(`/api/pins/${pin.id}`)).then(onClose)}>Remove pin</button>
      </div>
      <ErrorText>{error}</ErrorText>
    </aside>
  );
}

/** Rename, show to players, make it the default map, manage its images, download it as a map pack, delete it. */
function MapSettings({ map, open, onClose }: { map: MapT; open: boolean; onClose: () => void }) {
  const [name, setName] = useState(map.name);
  const [newKey, setNewKey] = useState('labeled');
  const { run, busy, error } = useMutation();
  return (
    <BottomSheet open={open} onClose={onClose} title="Map settings" wide>
      <div className="space-y-4">
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => patch(`/api/maps/${map.id}`, { name: name.trim() })); }}>
          <div className="flex-1">
            <label className="label" htmlFor="map-name">Map name</label>
            <input id="map-name" className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <button className="btn" disabled={!name.trim() || name.trim() === map.name}>Rename</button>
        </form>
        <div>
          <label className="flex min-h-[44px] items-center gap-2">
            <input type="checkbox" checked={!!map.revealed} onChange={(e) => run(() => patch(`/api/maps/${map.id}`, { revealed: e.target.checked }))} />
            Players can see this map
          </label>
          <p className="text-sm text-ink-soft">Players see the pins you leave visible. Pins linked to a location appear once players know the place.</p>
          <label className="flex min-h-[44px] items-center gap-2">
            <input type="checkbox" checked={map.is_default} onChange={(e) => run(() => patch(`/api/maps/${map.id}`, { is_default: e.target.checked }))} />
            Default map (opens first)
          </label>
        </div>
        <section aria-labelledby="map-images-h">
          <h3 id="map-images-h" className="font-display font-semibold">Images</h3>
          <ul className="mt-1 divide-y divide-rule">
            {map.images.map((i) => (
              <li key={i.key} className="flex flex-wrap items-center gap-2 py-1.5">
                <span className="flex-1">{imageName(i)} <span className="text-sm text-ink-soft">({i.width}×{i.height}{i.key === 'base' ? ', default image' : ''})</span></span>
                <FileButton label={`Replace ${imageName(i)} image`} accept={IMAGE_TYPES} disabled={busy} onFile={(f) => run(() => uploadImage(map.id, f, i.key))}>Replace</FileButton>
                {(i.key !== 'base' || map.images.length === 1) && (
                  <button className="btn btn-ghost" disabled={busy} onClick={() => run(() => api(`/api/maps/${map.id}/images/${i.key}`, { method: 'DELETE' }))}>Remove</button>
                )}
              </li>
            ))}
          </ul>
          {map.images.length > 0 && map.images.length < 8 && (
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <div>
                <label className="label" htmlFor="map-new-key">Another image, named</label>
                <input id="map-new-key" className="field mt-1 w-40" value={newKey} onChange={(e) => setNewKey(e.target.value.replace(/[^A-Za-z0-9_-]/g, ''))} />
              </div>
              <FileButton label="Add another image" accept={IMAGE_TYPES} disabled={busy || !newKey || map.images.some((i) => i.key === newKey)}
                onFile={(f) => run(() => uploadImage(map.id, f, newKey, newKey))} />
            </div>
          )}
          <p className="mt-1 text-sm text-ink-soft">Pins are placed by fractions of the image, so they line up on every image of the same map.</p>
        </section>
        <div className="flex flex-wrap gap-2 border-t border-rule pt-3">
          <a className="btn" href={`${API_BASE}/api/maps/${map.id}/pack`} download><Icon name="download" size={18} /> Download map pack</a>
          <button className="btn btn-danger" disabled={busy} onClick={() => {
            if (confirm(`Delete the map “${map.name}” and its pins?`)) void run(() => del(`/api/maps/${map.id}`)).then(onClose);
          }}>Delete map</button>
        </div>
        <p className="text-sm text-ink-soft">Maps may contain copyrighted artwork. Keep map packs for personal use.</p>
        <ErrorText>{error}</ErrorText>
      </div>
    </BottomSheet>
  );
}

/** Add a map: a map pack ZIP (images and pins), a single image file, an image address, or the sample map. */
export function AddMapSheet({ cid, open, onClose, onAdded }: { cid: number; open: boolean; onClose: () => void; onAdded: (m: MapT) => void }) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const { run, busy, error } = useMutation();
  const done = (m: MapT | undefined) => { if (m) { setName(''); setUrl(''); onAdded(m); onClose(); } };
  const send = (fd: FormData) => {
    if (name.trim()) fd.append('name', name.trim());
    return api<MapT>(`/api/campaigns/${cid}/maps/import`, { method: 'POST', body: fd });
  };
  return (
    <BottomSheet open={open} onClose={onClose} title="Add a map" wide>
      <div className="space-y-4">
        <p className="text-sm">New maps are hidden from players until you show them (Map settings). They are stored on this server for this campaign only.</p>
        <div>
          <label className="label" htmlFor="add-map-name">Name (optional)</label>
          <input id="add-map-name" className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="Taken from the pack or file if empty" />
        </div>
        <section className="space-y-1">
          <h3 className="font-display font-semibold">From a content pack</h3>
          <p className="text-sm text-ink-soft">Maps with their pins, from the .tabletpack files imported in Account settings.</p>
          <PackPicker kind="maps" verb="Add" busy={busy}
            onPick={(pack, index) => void run(() => post<MapT>(`/api/campaigns/${cid}/maps/from-pack`, { pack, index })).then(done)} />
        </section>
        <section className="space-y-1">
          <h3 className="font-display font-semibold">From a picture</h3>
          <p className="text-sm text-ink-soft">A single PNG, JPEG, GIF or WebP image (no pins).</p>
          <FileButton label="Choose a map picture" accept={IMAGE_TYPES} disabled={busy} className="btn"
            onFile={(f) => void run(() => { const fd = new FormData(); fd.append('file', f); return send(fd); }).then(done)} />
        </section>
        <form className="space-y-1" onSubmit={(e) => {
          e.preventDefault();
          void run(() => { const fd = new FormData(); fd.append('url', url.trim()); return send(fd); }).then(done);
        }}>
          <h3 className="font-display font-semibold">From an image address</h3>
          <label className="label" htmlFor="add-map-url">Image address (https://…)</label>
          <div className="flex flex-wrap gap-2">
            <input id="add-map-url" type="url" className="field min-w-[14rem] flex-1" value={url} onChange={(e) => setUrl(e.target.value)} />
            <button className="btn" disabled={busy || !/^https?:\/\//.test(url.trim())}>Add from address</button>
          </div>
          <p className="text-sm text-ink-soft">The server downloads the image once and keeps its own copy (no pins). Only use images you have the right to use.</p>
        </form>
        <section className="space-y-1">
          <h3 className="font-display font-semibold">Try the sample map</h3>
          <p className="text-sm text-ink-soft">An original placeholder map with invented place names, to try pins and zoom.</p>
          <button className="btn" disabled={busy} onClick={() => void run(() => post<MapT>(`/api/campaigns/${cid}/maps/sample`)).then(done)}>Use the sample map</button>
        </section>
        <p className="text-sm text-ink-soft">Maps may contain copyrighted artwork. Keep them and their exports for personal use.</p>
        {busy && <p role="status" className="text-sm">Adding the map…</p>}
        <ErrorText>{error}</ErrorText>
      </div>
    </BottomSheet>
  );
}
