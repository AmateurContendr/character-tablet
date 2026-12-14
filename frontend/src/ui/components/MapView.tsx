import { useRef, useState } from 'react';
import { api, del, patch, post, useMutation, useQuery } from '@/api/client';
import type { Location, MapT, Pin } from '@/api/types';
import { API_BASE } from '@/config';
import { ContainerView, ErrorText, cap } from './common';

/** Map image with pins at fractional x/y. DM can upload an image and drop pins; selecting a pin opens the panel. */
export function MapView({ cid, map, onOpenMap }: { cid: number; map: MapT; onOpenMap: (id: number) => void }) {
  const locations = useQuery<Location[]>(`/api/campaigns/${cid}/locations`).data ?? [];
  const [selected, setSelected] = useState<Pin | null>(null);
  const [placing, setPlacing] = useState(false);
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const { run, busy, error } = useMutation();
  const imgRef = useRef<HTMLDivElement>(null);

  const upload = (f: File) => run(async () => {
    const fd = new FormData();
    fd.append('file', f);
    return api(`/api/maps/${map.id}/image`, { method: 'POST', body: fd });
  });

  const onImageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!placing || !imgRef.current) return;
    const r = imgRef.current.getBoundingClientRect();
    setDraft({ x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) });
    setPlacing(false);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn" onClick={() => fileRef.current?.click()} disabled={busy}>{map.image_url ? 'Replace image' : 'Upload image'}</button>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="hidden" aria-label="Map image file"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
        {map.image_url && (
          <button className={`btn ${placing ? 'btn-primary' : ''}`} aria-pressed={placing} onClick={() => setPlacing(!placing)}>
            {placing ? 'Tap the map to place the pin…' : 'Drop a pin'}
          </button>
        )}
      </div>
      <ErrorText>{error}</ErrorText>
      {map.image_url ? (
        <div className="overflow-auto rounded-lg border border-rule">
          <div ref={imgRef} className={`relative min-w-[640px] ${placing ? 'cursor-crosshair' : ''}`} onClick={onImageClick}>
            <img src={API_BASE + map.image_url} alt={`Map: ${map.name}`} className="block w-full select-none" draggable={false} />
            {map.pins.map((p) => (
              <button key={p.id} className={`absolute flex min-h-[44px] min-w-[44px] -translate-x-1/2 -translate-y-full flex-col items-center ${selected?.id === p.id ? 'z-10' : ''}`}
                style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }} aria-pressed={selected?.id === p.id}
                onClick={(e) => { e.stopPropagation(); if (!placing) setSelected(p); }}>
                <span className={`rounded px-1.5 text-sm font-semibold shadow ${selected?.id === p.id ? 'bg-accent text-accent-ink' : 'bg-card text-ink'}`}>{p.label || p.location_name || 'Pin'}</span>
                <span aria-hidden className="text-2xl leading-none text-accent drop-shadow">▼</span>
              </button>
            ))}
            {draft && <span aria-hidden className="absolute -translate-x-1/2 -translate-y-full text-2xl text-bad" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%` }}>▼</span>}
          </div>
        </div>
      ) : (
        <p className="rounded-lg border border-dashed border-rule p-6 text-center text-ink-soft">No image yet. Upload a PNG, JPEG, GIF or WebP.</p>
      )}
      {draft && <NewPinForm cid={cid} mapId={map.id} at={draft} locations={locations} onDone={() => setDraft(null)} />}
      {selected && <PinPanel key={selected.id} pin={selected} cid={cid} onClose={() => setSelected(null)} onOpenMap={onOpenMap} />}
    </div>
  );
}

function NewPinForm({ cid, mapId, at, locations, onDone }: { cid: number; mapId: number; at: { x: number; y: number }; locations: Location[]; onDone: () => void }) {
  const [loc, setLoc] = useState('');
  const [newName, setNewName] = useState('');
  const [label, setLabel] = useState('');
  const { run, busy, error } = useMutation();
  return (
    <form className="card space-y-2 p-3" aria-label="New pin" onSubmit={(e) => {
      e.preventDefault();
      void run(async () => {
        let locationId = loc ? Number(loc) : null;
        if (!locationId && newName.trim()) locationId = (await post<Location>(`/api/campaigns/${cid}/locations`, { name: newName.trim() })).id;
        return post(`/api/maps/${mapId}/pins`, { x: at.x, y: at.y, label: label || newName, location_id: locationId });
      }).then((r) => r && onDone());
    }}>
      <h3 className="font-display font-semibold">New pin</h3>
      <div>
        <label className="label" htmlFor="pin-loc">Location</label>
        <select id="pin-loc" className="field mt-1" value={loc} onChange={(e) => setLoc(e.target.value)}>
          <option value="">New location…</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </div>
      {!loc && (
        <div>
          <label className="label" htmlFor="pin-new">New location name</label>
          <input id="pin-new" className="field mt-1" value={newName} onChange={(e) => setNewName(e.target.value)} />
        </div>
      )}
      <div>
        <label className="label" htmlFor="pin-label">Pin label (optional)</label>
        <input id="pin-label" className="field mt-1" value={label} onChange={(e) => setLabel(e.target.value)} />
      </div>
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={busy || (!loc && !newName.trim())}>Add pin</button>
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
      </div>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

function PinPanel({ pin, cid, onClose, onOpenMap }: { pin: Pin; cid: number; onClose: () => void; onOpenMap: (id: number) => void }) {
  const loc = useQuery<Location>(pin.location_id ? `/api/locations/${pin.location_id}` : null).data;
  const { run, error } = useMutation();
  return (
    <aside className="card space-y-3 p-3" aria-label={`Pin: ${pin.label || loc?.name || 'pin'}`}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-display text-xl font-semibold">{loc?.name ?? pin.label ?? 'Pin'}</h3>
        <button className="btn btn-ghost" onClick={onClose} aria-label="Close panel">✕</button>
      </div>
      {loc ? (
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
      ) : <p className="text-ink-soft">This pin isn’t linked to a location.</p>}
      <button className="btn btn-danger" onClick={() => run(() => del(`/api/pins/${pin.id}`)).then(onClose)}>Remove pin</button>
      <ErrorText>{error}</ErrorText>
    </aside>
  );
}
