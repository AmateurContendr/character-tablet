import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Pin, PinType } from '@/api/types';
import { API_BASE } from '@/config';

/** Pin icons by marker type (24×24 strokes; original drawings). */
const PIN_PATHS: Record<PinType, string> = {
  home: 'M4 12l8-7 8 7M6 10v9h12v-9M10 19v-5h4v5',
  shop: 'M5 9h14l-1 10H6zM8 9V7a4 4 0 0 1 8 0v2',
  inn: 'M3 18V7M3 14h18v4M21 18v-6a2 2 0 0 0-2-2h-8v4M7 12a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3',
  tavern: 'M6 7h9v12H6zM15 10h2a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-2M8 4h5',
  shrine: 'M12 3v4M10 5h4M6 21V11l6-4 6 4v10M10 21v-5h4v5',
  farm: 'M12 21V8M12 12c-3 0-4-2-4-4 3 0 4 2 4 4zM12 12c3 0 4-2 4-4-3 0-4 2-4 4zM12 17c-3 0-4-2-4-4 3 0 4 2 4 4zM12 17c3 0 4-2 4-4-3 0-4 2-4 4z',
  civic: 'M4 9l8-5 8 5M5 9h14M6 9v9M10 9v9M14 9v9M18 9v9M4 20h16',
  landmark: 'M6 21V4M6 4h11l-2 4 2 4H6',
  exit: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
};

export const PIN_TYPE_LABELS: Record<PinType, string> = {
  home: 'Home', shop: 'Shop', inn: 'Inn', tavern: 'Tavern', shrine: 'Shrine', farm: 'Farm', civic: 'Civic building',
  landmark: 'Landmark', exit: 'Exit / road out',
};

export function PinGlyph({ type, size = 18 }: { type: PinType; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PIN_PATHS[type] ?? PIN_PATHS.landmark} />
    </svg>
  );
}

const LABELS_KEY = 'character-tablet.map-labels';

/** "Show labels" on maps, remembered in this browser. */
export function useShowLabels(): [boolean, (v: boolean) => void] {
  const [show, setShow] = useState(() => {
    try { return localStorage.getItem(LABELS_KEY) !== 'hidden'; } catch { return true; }
  });
  return [show, (v: boolean) => {
    setShow(v);
    try { localStorage.setItem(LABELS_KEY, v ? 'shown' : 'hidden'); } catch { /* storage may be unavailable */ }
  }];
}

type View = { s: number; tx: number; ty: number };

/**
 * A map image you can pan (drag) and zoom (pinch, wheel, the + / − buttons or the keyboard), with pins drawn at
 * x·width, y·height of the image (fractions, origin top-left), so they stay on their spot at any zoom and for every
 * image of the map. Tapping the map (not a pin) reports the spot as fractions, for placing or moving a pin.
 */
export function MapCanvas({ name, url, width, height, pins, showLabels, selectedId, onPinTap, onMapTap, picking, overlay }: {
  name: string;
  url: string;
  width: number | null;
  height: number | null;
  pins: Pin[];
  showLabels: boolean;
  selectedId?: number | null;
  onPinTap: (pin: Pin) => void;
  onMapTap?: (x: number, y: number) => void;
  /** A hint shown while the next tap picks a spot (placing or moving a pin). */
  picking?: string | null;
  overlay?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState({ url: '', w: 0, h: 0 });
  const dims = width && height ? { w: width, h: height } : natural.url === url ? natural : { w: 0, h: 0 };
  const [view, setViewState] = useState<View>({ s: 1, tx: 0, ty: 0 });
  const viewRef = useRef(view);
  const setView = useCallback((v: View) => { viewRef.current = v; setViewState(v); }, []);
  const fitScale = useRef(1);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ moved: boolean; dist: number; mid: { x: number; y: number } } | null>(null);

  const fit = useCallback(() => {
    const el = box.current;
    if (!el || !dims.w || !dims.h) return;
    const cw = el.clientWidth, ch = el.clientHeight;
    const s = Math.min(cw / dims.w, ch / dims.h);
    fitScale.current = s;
    setView({ s, tx: (cw - dims.w * s) / 2, ty: (ch - dims.h * s) / 2 });
  }, [dims.w, dims.h, setView]);

  useLayoutEffect(() => { fit(); }, [fit]);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let first = true;
    const ro = new ResizeObserver(() => { if (first) { first = false; return; } fit(); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  const zoomAt = useCallback((factor: number, cx: number, cy: number) => {
    const v = viewRef.current;
    const min = fitScale.current * 0.5, max = Math.max(fitScale.current * 10, 4);
    const s = Math.min(max, Math.max(min, v.s * factor));
    const k = s / v.s;
    setView({ s, tx: cx - (cx - v.tx) * k, ty: cy - (cy - v.ty) * k });
  }, [setView]);

  const zoomCenter = (factor: number) => {
    const el = box.current;
    if (el) zoomAt(factor, el.clientWidth / 2, el.clientHeight / 2);
  };

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const pair = () => {
    const [a, b] = [...pointers.current.values()];
    return { dist: Math.hypot(a!.x - b!.x, a!.y - b!.y), mid: { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 } };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    box.current!.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, local(e));
    if (pointers.current.size === 1) gesture.current = { moved: false, dist: 0, mid: local(e) };
    if (pointers.current.size === 2 && gesture.current) { const p = pair(); gesture.current = { moved: true, ...p }; }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const prev = pointers.current.get(e.pointerId);
    const g = gesture.current;
    if (!prev || !g) return;
    const now = local(e);
    pointers.current.set(e.pointerId, now);
    if (pointers.current.size === 1) {
      const dx = now.x - prev.x, dy = now.y - prev.y;
      if (!g.moved && Math.hypot(now.x - g.mid.x, now.y - g.mid.y) < 6) return;
      g.moved = true;
      const v = viewRef.current;
      setView({ ...v, tx: v.tx + dx, ty: v.ty + dy });
    } else if (pointers.current.size === 2) {
      const p = pair();
      const v = viewRef.current;
      setView({ ...v, tx: v.tx + p.mid.x - g.mid.x, ty: v.ty + p.mid.y - g.mid.y });
      if (g.dist > 0) zoomAt(p.dist / g.dist, p.mid.x, p.mid.y);
      gesture.current = { moved: true, ...p };
    }
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const had = pointers.current.has(e.pointerId);
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (!had || !g) return;
    if (pointers.current.size === 0) {
      gesture.current = null;
      if (!g.moved && onMapTap && dims.w) {
        const p = local(e);
        const v = viewRef.current;
        const x = (p.x - v.tx) / (dims.w * v.s), y = (p.y - v.ty) / (dims.h * v.s);
        if (x >= 0 && x <= 1 && y >= 0 && y <= 1) onMapTap(x, y);
      }
    } else if (pointers.current.size === 1) {
      const [only] = [...pointers.current.values()];
      gesture.current = { moved: true, dist: 0, mid: only! };
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const v = viewRef.current, step = 60;
    const keys: Record<string, () => void> = {
      '+': () => zoomCenter(1.25), '=': () => zoomCenter(1.25), '-': () => zoomCenter(0.8), '0': fit,
      ArrowLeft: () => setView({ ...v, tx: v.tx + step }), ArrowRight: () => setView({ ...v, tx: v.tx - step }),
      ArrowUp: () => setView({ ...v, ty: v.ty + step }), ArrowDown: () => setView({ ...v, ty: v.ty - step }),
    };
    const fn = keys[e.key];
    if (fn) { e.preventDefault(); fn(); }
  };

  const { s, tx, ty } = view;
  return (
    <div className="relative">
      <div ref={box} role="application" tabIndex={0} aria-roledescription="map" aria-label={`Map: ${name}. Drag or use the arrow keys to move, pinch or + and − to zoom.`}
        style={dims.w ? { aspectRatio: `${dims.w} / ${dims.h}` } : undefined}
        className={`relative ${dims.w ? 'max-h-[70vh] w-full' : 'h-[62vh]'} min-h-[260px] touch-none select-none overflow-hidden rounded-lg border border-rule bg-paper-2 ${picking ? 'cursor-crosshair' : 'cursor-grab'}`}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onKeyDown={onKeyDown}>
        <img src={API_BASE + url} alt="" draggable={false}
          onLoad={(e) => setNatural({ url, w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          className="pointer-events-none absolute left-0 top-0 max-w-none origin-top-left"
          style={{ width: dims.w || undefined, height: dims.h || undefined, transform: `translate(${tx}px, ${ty}px) scale(${s})` }} />
        {dims.w > 0 && pins.map((p) => {
          const left = tx + p.x * dims.w * s, top = ty + p.y * dims.h * s;
          const hidden = p.revealed === false;
          const sel = selectedId === p.id;
          const name = p.label || p.location_name || 'Pin';
          return (
            <button key={p.id} type="button" onClick={() => onPinTap(p)} aria-pressed={sel}
              aria-label={`${name} (${PIN_TYPE_LABELS[p.type] ?? p.type}${hidden ? ', hidden from players' : ''})`}
              className={`absolute flex min-h-[44px] min-w-[44px] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center ${sel ? 'z-20' : 'z-10'}`}
              style={{ left, top }}>
              <span className={`flex h-8 w-8 items-center justify-center rounded-full border-2 shadow ${sel ? 'border-ink bg-ink text-paper' : 'border-card bg-accent text-accent-ink'} ${hidden ? 'border-dashed opacity-70' : ''}`}>
                <PinGlyph type={p.type} />
              </span>
              {showLabels && (
                <span aria-hidden className="pointer-events-none absolute top-[calc(100%-4px)] whitespace-nowrap rounded bg-card px-1.5 text-xs font-semibold text-ink shadow">{name}</span>
              )}
            </button>
          );
        })}
        {picking && <p className="pointer-events-none absolute inset-x-2 bottom-2 rounded-lg bg-card p-2 text-center text-sm font-semibold text-ink shadow" role="status">{picking}</p>}
        {overlay}
      </div>
      <div className="absolute right-2 top-2 z-30 flex flex-col gap-1">
        <button type="button" className="btn min-w-[44px] bg-card px-0 shadow" aria-label="Zoom in" onClick={() => zoomCenter(1.4)}>+</button>
        <button type="button" className="btn min-w-[44px] bg-card px-0 shadow" aria-label="Zoom out" onClick={() => zoomCenter(1 / 1.4)}>−</button>
        <button type="button" className="btn min-w-[44px] bg-card px-1 text-sm shadow" aria-label="Fit the whole map" onClick={fit}>Fit</button>
      </div>
    </div>
  );
}

/** Choose which image of the map to show (e.g. labeled or unlabeled), when it has more than one. */
export function ImagePicker({ images, value, onChange }: { images: { key: string; role: string }[]; value: string; onChange: (k: string) => void }) {
  if (images.length < 2) return null;
  return (
    <label className="flex items-center gap-2">
      <span className="label">Image</span>
      <select className="field w-auto" value={value} onChange={(e) => onChange(e.target.value)}>
        {images.map((i) => <option key={i.key} value={i.key}>{imageName(i)}</option>)}
      </select>
    </label>
  );
}

export function imageName(i: { key: string; role: string }): string {
  const t = i.role || (i.key === 'base' ? 'Base' : i.key);
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function LabelsToggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-[44px] items-center gap-2">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} /> Show labels
    </label>
  );
}
