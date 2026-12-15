import { useRef, useState } from 'react';
import { api, del, patch, post, useMutation, useQuery } from '@/api/client';
import { PIN_TYPES, type Location, type MapT, type Pin, type PinType } from '@/api/types';
import { API_BASE } from '@/config';
import { BottomSheet } from './BottomSheet';
import { ContainerView, ErrorText, Tabs, cap } from './common';
import { Icon } from './Icon';
import { ImageSwitcher, MapCanvas, PIN_LABELS, pinName, useShowLabels } from './map/MapCanvas';

const IMAGE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp';

/**
 * The DM's map: pan and zoom, pins by type, switch pictures, add / move / rename / delete pins, show or hide labels,
 * and choose what players see (the whole map, and each pin).
 */
export function MapView({ cid, map, onOpenMap }: { cid: number; map: MapT; onOpenMap: (id: number) => void }) {
  const locations = useQuery<Location[]>(`/api/campaigns/${cid}/locations`).data ?? [];
  const [imageKey, setImageKey] = useState('base');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [mode, setMode] = useState<'view' | 'place' | 'move'>('view');
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null);
  const [showLabels, setShowLabels] = useShowLabels();
  const [renaming, setRenaming] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { run, busy, error } = useMutation();
  const image = map.images.find((i) => i.key === imageKey) ?? map.images[0];
  const selected = map.pins.find((p) => p.id === selectedId) ?? null;

  const upload = (f: File) => run(async () => {
    const fd = new FormData();
    fd.append('file', f);
    return api(`/api/maps/${map.id}/image`, { method: 'POST', body: fd });
  });

  const onPick = (at: { x: number; y: number }) => {
    if (mode === 'place') { setDraft(at); setMode('view'); setSelectedId(null); }
    else if (mode === 'move' && selected) { void run(() => patch(`/api/pins/${selected.id}`, at)); setMode('view'); }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {renaming ? (
          <RenameForm value={map.name} onDone={(name) => { setRenaming(false); if (name && name !== map.name) void run(() => patch(`/api/maps/${map.id}`, { name })); }} />
        ) : (
          <button type="button" className="btn btn-ghost" onClick={() => setRenaming(true)}><Icon name="edit" size={18} /> Rename map</button>
        )}
        <label className="flex min-h-[44px] items-center gap-2 rounded-lg border border-rule px-3">
          <input type="checkbox" checked={!!map.visible_to_players} onChange={(e) => run(() => patch(`/api/maps/${map.id}`, { visible_to_players: e.target.checked }))} />
          <span>Players can see this map</span>
        </label>
      </div>

      {image ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <ImageSwitcher images={map.images} value={image.key} onChange={setImageKey} />
            <button type="button" className={`btn ${showLabels ? '' : 'btn-primary'}`} aria-pressed={!showLabels} onClick={() => setShowLabels(!showLabels)}>
              <Icon name={showLabels ? 'eyeOff' : 'eye'} size={18} /> {showLabels ? 'Hide labels' : 'Show labels'}
            </button>
            <button type="button" className={`btn ${mode === 'place' ? 'btn-primary' : ''}`} aria-pressed={mode === 'place'}
              onClick={() => { setMode(mode === 'place' ? 'view' : 'place'); setDraft(null); }}>
              <Icon name="plus" size={18} /> {mode === 'place' ? 'Cancel adding' : 'Add a pin'}
            </button>
          </div>
          <MapCanvas key={map.id} image={image} pins={map.pins} alt={`Map: ${map.name}`} selectedId={selectedId} showLabels={showLabels}
            onPinTap={(p) => { if (mode === 'view') { setSelectedId(p.id); setDraft(null); } }}
            onPick={mode === 'view' ? undefined : onPick} ghost={draft}
            pickHint={mode === 'place' ? 'Tap the map where the pin goes' : mode === 'move' ? `Tap the new spot for ${selected ? pinName(selected) : 'the pin'}` : undefined} />
        </>
      ) : (
        <div className="rounded-lg border border-dashed border-rule p-6 text-center">
          <p className="text-ink-soft">This map has no picture yet.</p>
          <button type="button" className="btn btn-primary mt-2" onClick={() => fileRef.current?.click()} disabled={busy}><Icon name="upload" size={18} /> Upload a picture</button>
        </div>
      )}
      <input ref={fileRef} type="file" accept={IMAGE_ACCEPT} className="sr-only" tabIndex={-1} aria-label="Map picture file"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
      <ErrorText>{error}</ErrorText>

      {draft && <NewPinForm cid={cid} mapId={map.id} at={draft} locations={locations} onDone={(id) => { setDraft(null); if (id) setSelectedId(id); }} />}
      {selected && mode !== 'place' && (
        <PinPanel key={selected.id} pin={selected} cid={cid} locations={locations} moving={mode === 'move'}
          onMove={() => setMode(mode === 'move' ? 'view' : 'move')}
          onClose={() => { setSelectedId(null); setMode('view'); }} onOpenMap={onOpenMap} />
      )}

      <details className="card p-3">
        <summary className="min-h-[44px] cursor-pointer content-center font-semibold">More map actions</summary>
        <div className="mt-2 flex flex-wrap gap-2">
          {image && <button type="button" className="btn" onClick={() => fileRef.current?.click()} disabled={busy}><Icon name="upload" size={18} /> Replace base picture</button>}
          {image && <a className="btn" href={`${API_BASE}/api/maps/${map.id}/pack`} download><Icon name="download" size={18} /> Download as map pack</a>}
          <button type="button" className="btn btn-danger" onClick={() => {
            if (confirm(`Delete the map “${map.name}” and all its pins? Its pictures are removed from the server.`)) void run(() => del(`/api/maps/${map.id}`));
          }}><Icon name="trash" size={18} /> Delete map</button>
        </div>
        <p className="mt-2 text-sm text-ink-soft">Pins added or moved here are included when you download the map pack or use Export my data (Account settings).</p>
      </details>
    </div>
  );
}

function RenameForm({ value, onDone }: { value: string; onDone: (name: string | null) => void }) {
  const [name, setName] = useState(value);
  return (
    <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); onDone(name.trim()); }}>
      <label className="sr-only" htmlFor="map-name">Map name</label>
      <input id="map-name" className="field w-auto" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <button className="btn btn-primary" disabled={!name.trim()}>Save</button>
      <button type="button" className="btn" onClick={() => onDone(null)}>Cancel</button>
    </form>
  );
}

function TypeSelect({ id, value, onChange }: { id: string; value: PinType; onChange: (t: PinType) => void }) {
  return (
    <select id={id} className="field mt-1" value={value} onChange={(e) => onChange(e.target.value as PinType)}>
      {PIN_TYPES.map((t) => <option key={t} value={t}>{PIN_LABELS[t]}</option>)}
    </select>
  );
}

function NewPinForm({ cid, mapId, at, locations, onDone }: { cid: number; mapId: number; at: { x: number; y: number }; locations: Location[]; onDone: (id?: number) => void }) {
  const [label, setLabel] = useState('');
  const [type, setType] = useState<PinType>('landmark');
  const [loc, setLoc] = useState('');
  const [visible, setVisible] = useState(true);
  const { run, busy, error } = useMutation();
  return (
    <form className="card space-y-2 p-3" aria-label="New pin" onSubmit={(e) => {
      e.preventDefault();
      void run(async () => {
        let locationId: number | null = loc && loc !== 'new' ? Number(loc) : null;
        if (loc === 'new') locationId = (await post<Location>(`/api/campaigns/${cid}/locations`, { name: label.trim() })).id;
        return post<Pin>(`/api/maps/${mapId}/pins`, { ...at, label: label.trim(), type, location_id: locationId, visible_to_players: visible });
      }).then((p) => p && onDone(p.id));
    }}>
      <h3 className="font-display font-semibold">New pin</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="pin-label">Label</label>
          <input id="pin-label" className="field mt-1" maxLength={200} value={label} onChange={(e) => setLabel(e.target.value)} autoFocus />
        </div>
        <div>
          <label className="label" htmlFor="pin-type">Type (sets the icon)</label>
          <TypeSelect id="pin-type" value={type} onChange={setType} />
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor="pin-loc">Linked location (optional)</label>
          <select id="pin-loc" className="field mt-1" value={loc} onChange={(e) => setLoc(e.target.value)}>
            <option value="">None</option>
            <option value="new" disabled={!label.trim()}>New location named after the label</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
      </div>
      <label className="flex min-h-[44px] items-center gap-2">
        <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /> Players can see this pin (when the map is shared)
      </label>
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={busy || (!label.trim() && !loc)}>Add pin</button>
        <button type="button" className="btn" onClick={() => onDone()}>Cancel</button>
      </div>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

function PinPanel({ pin, cid, locations, moving, onMove, onClose, onOpenMap }: {
  pin: Pin; cid: number; locations: Location[]; moving: boolean; onMove: () => void; onClose: () => void; onOpenMap: (id: number) => void;
}) {
  const loc = useQuery<Location>(pin.location_id ? `/api/locations/${pin.location_id}` : null).data;
  const [label, setLabel] = useState(pin.label);
  const { run, error } = useMutation();
  const save = (body: Partial<Pin>) => run(() => patch(`/api/pins/${pin.id}`, body));
  return (
    <aside className="card space-y-3 p-3" aria-label={`Pin: ${pinName(pin)}`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-display text-xl font-semibold"><Icon name={pin.type} size={20} className="mr-1 inline align-[-3px]" />{pinName(pin)}</h3>
          <p className="text-sm text-ink-soft">{PIN_LABELS[pin.type]}{pin.confidence ? ` · placement confidence: ${pin.confidence}` : ''}</p>
        </div>
        <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Close panel"><Icon name="close" size={18} /></button>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void save({ label: label.trim() }); }}>
          <div className="flex-1">
            <label className="label" htmlFor={`pin-${pin.id}-label`}>Label</label>
            <input id={`pin-${pin.id}-label`} className="field mt-1" maxLength={200} value={label} onChange={(e) => setLabel(e.target.value)} />
          </div>
          <button className="btn" disabled={label.trim() === pin.label}>Rename</button>
        </form>
        <div>
          <label className="label" htmlFor={`pin-${pin.id}-type`}>Type</label>
          <TypeSelect id={`pin-${pin.id}-type`} value={pin.type} onChange={(type) => void save({ type })} />
        </div>
        <div>
          <label className="label" htmlFor={`pin-${pin.id}-loc`}>Linked location</label>
          <select id={`pin-${pin.id}-loc`} className="field mt-1" value={pin.location_id ?? ''} onChange={(e) => void save({ location_id: e.target.value ? Number(e.target.value) : null })}>
            <option value="">None</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
        <label className="flex min-h-[44px] items-center gap-2 self-end">
          <input type="checkbox" checked={pin.visible_to_players !== false} onChange={(e) => void save({ visible_to_players: e.target.checked })} />
          Players can see this pin
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`btn ${moving ? 'btn-primary' : ''}`} aria-pressed={moving} onClick={onMove}><Icon name="move" size={18} /> {moving ? 'Cancel move' : 'Move pin'}</button>
        <button type="button" className="btn btn-danger" onClick={() => run(() => del(`/api/pins/${pin.id}`)).then(onClose)}><Icon name="trash" size={18} /> Delete pin</button>
      </div>
      {pin.location_id && loc && <LocationDetails loc={loc} cid={cid} onOpenMap={onOpenMap} />}
      <ErrorText>{error}</ErrorText>
    </aside>
  );
}

function LocationDetails({ loc, cid, onOpenMap }: { loc: Location; cid: number; onOpenMap: (id: number) => void }) {
  const { run, error } = useMutation();
  return (
    <section className="space-y-3 border-t border-rule pt-3" aria-label={`Location: ${loc.name}`}>
      <h4 className="font-display text-lg font-semibold">{loc.name}</h4>
      <p>{loc.details || <span className="text-ink-soft">No details yet.</span>}</p>
      {loc.dm_notes && <p className="rounded bg-paper-2 p-2 text-sm"><strong>DM notes:</strong> {loc.dm_notes}</p>}
      <label className="flex min-h-[44px] items-center gap-2">
        <input type="checkbox" checked={loc.revealed} onChange={(e) => run(() => patch(`/api/locations/${loc.id}`, { revealed: e.target.checked }))} />
        Players know about this place
      </label>
      <div>
        <h5 className="font-semibold">NPCs here</h5>
        {loc.npcs.length ? (
          <ul className="mt-1 flex flex-wrap gap-1">{loc.npcs.map((n) => <li key={n.id} className="chip">{n.name} · {cap(n.disposition)}</li>)}</ul>
        ) : <p className="text-sm text-ink-soft">None.</p>}
        {loc.players.length > 0 && <p className="mt-1 text-sm">Party members here: {loc.players.map((p) => p.name).join(', ')}</p>}
      </div>
      <div>
        <h5 className="font-semibold">Items of interest</h5>
        {loc.items_of_interest.length ? (
          <ul className="mt-1 list-disc pl-5 text-sm">{loc.items_of_interest.map((i) => <li key={i.id}><strong>{i.name}</strong>{i.description ? `: ${i.description}` : ''}</li>)}</ul>
        ) : <p className="text-sm text-ink-soft">None.</p>}
      </div>
      {loc.containers.length > 0 && (
        <div>
          <h5 className="font-semibold">Containers</h5>
          {loc.containers.map((c) => <ContainerView key={c.id} c={c} />)}
        </div>
      )}
      {loc.children.length > 0 && <p className="text-sm">Places inside: {loc.children.map((c) => c.name).join(', ')}</p>}
      <div className="flex flex-wrap gap-2">
        {loc.sub_map_id ? (
          <button type="button" className="btn" onClick={() => onOpenMap(loc.sub_map_id!)}>Open {loc.name} map</button>
        ) : (
          <button type="button" className="btn" onClick={() => run(async () => { const m = await post<MapT>(`/api/campaigns/${cid}/maps`, { name: `${loc.name} map`, location_id: loc.id }); onOpenMap(m.id); return m; })}>Add a sub-map</button>
        )}
      </div>
      <ErrorText>{error}</ErrorText>
    </section>
  );
}

type AddKind = 'pack' | 'image' | 'url';

/** "Add map": a map pack ZIP (pictures + pins), one picture, or a picture link (downloaded once, never hotlinked). */
export function AddMapSheet({ cid, open, onClose, onAdded }: { cid: number; open: boolean; onClose: () => void; onAdded: (m: MapT) => void }) {
  const [kind, setKind] = useState<AddKind>('pack');
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const { run, busy, error } = useMutation();
  const reset = () => { setFile(null); setUrl(''); setName(''); };
  const submit = () => run(async () => {
    if (kind === 'url') return post<MapT>(`/api/campaigns/${cid}/maps/import-url`, { url: url.trim(), name: name.trim() });
    const fd = new FormData();
    fd.append('file', file!);
    fd.append('name', name.trim());
    return api<MapT>(`/api/campaigns/${cid}/maps/import`, { method: 'POST', body: fd });
  }).then((m) => { if (m) { reset(); onAdded(m); onClose(); } });
  const ready = kind === 'url' ? /^https?:\/\/\S+$/i.test(url.trim()) : !!file;
  return (
    <BottomSheet open={open} onClose={onClose} title="Add a map" footer={
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary" disabled={!ready || busy} onClick={() => void submit()}>{busy ? 'Adding…' : 'Add map'}</button>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
      </div>
    }>
      <div className="space-y-3">
        <Tabs label="What to add" value={kind} onChange={(k) => { setKind(k); setFile(null); }} tabs={[
          { id: 'pack', label: 'Map pack (.zip)' }, { id: 'image', label: 'Picture' }, { id: 'url', label: 'Picture link' },
        ]} />
        {kind === 'pack' && <p className="text-sm text-ink-soft">A map pack is a ZIP with a <code>manifest.json</code> (schema <code>map-pack/1</code>), its pictures, and the pins. The format is in <code>docs/map-packs.md</code>.</p>}
        {kind === 'image' && <p className="text-sm text-ink-soft">A PNG, JPEG, GIF or WebP picture. You add the pins yourself.</p>}
        {kind === 'url' && <p className="text-sm text-ink-soft">The picture is downloaded once and kept on this server, so the map works offline and never loads from the other site.</p>}
        {kind === 'url' ? (
          <div>
            <label className="label" htmlFor="map-url">Picture link</label>
            <input id="map-url" type="url" inputMode="url" className="field mt-1" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
          </div>
        ) : (
          <div>
            <label className="label" htmlFor="map-file">{kind === 'pack' ? 'Map pack file' : 'Picture file'}</label>
            <input id="map-file" key={kind} type="file" className="field mt-1" accept={kind === 'pack' ? '.zip,.mappack,application/zip' : IMAGE_ACCEPT}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </div>
        )}
        <div>
          <label className="label" htmlFor="map-new-name">Map name {kind === 'pack' ? '(optional, the pack has one)' : '(optional)'}</label>
          <input id="map-new-name" className="field mt-1" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <p className="rounded bg-paper-2 p-2 text-sm">Maps are stored privately on your account. Players see a map only after you tick <strong>Players can see this map</strong>.</p>
        <ErrorText>{error}</ErrorText>
      </div>
    </BottomSheet>
  );
}
