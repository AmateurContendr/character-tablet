import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { MapImage, Pin, PinType } from '@/api/types';
import { API_BASE } from '@/config';
import { Icon, type IconName } from '../Icon';
import { clampView, fitView, pinOffset, toFraction, zoomAt, type Size, type View } from './mapMath';

export const PIN_LABELS: Record<PinType, string> = {
  home: 'Home', shop: 'Shop', inn: 'Inn', tavern: 'Tavern', shrine: 'Shrine', farm: 'Farm', civic: 'Civic', landmark: 'Landmark', exit: 'Exit',
};
export const pinIcon = (t: PinType | undefined): IconName => (t && t in PIN_LABELS ? t : 'landmark') as IconName;
export const pinName = (p: Pin) => p.label || p.location_name || 'Pin';

const DRAG_PX = 6;

/**
 * A map picture with pan (drag), zoom (wheel, pinch, buttons, + / - keys) and pins.
 * Pins sit at x * width, y * height of the picture and move with the zoom; they keep a fixed, tappable size.
 * With `onPick`, a tap on the picture (not a drag) reports the picture fractions under it.
 */
export function MapCanvas({ image, pins, alt, selectedId, showLabels, onPinTap, onPick, ghost, pickHint }: {
  image: MapImage;
  pins: Pin[];
  alt: string;
  selectedId?: number | null;
  showLabels: boolean;
  onPinTap: (p: Pin) => void;
  onPick?: (at: { x: number; y: number }) => void;
  ghost?: { x: number; y: number } | null;
  pickHint?: string;
}) {
  const vpRef = useRef<HTMLDivElement>(null);
  const [vp, setVp] = useState<Size>({ w: 0, h: 0 });
  const img: Size = { w: image.width, h: image.height };
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ startX: number; startY: number; dragged: boolean; pinch?: number }>({ startX: 0, startY: 0, dragged: false });
  const suppressClick = useRef(false);

  useLayoutEffect(() => {
    const el = vpRef.current;
    if (!el) return;
    const measure = () => setVp({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fit the picture when the viewport first gets a size or the picture's shape changes. Switching between pictures
  // of one pack (same proportions, other resolution) keeps the same on-screen size instead.
  const fitKey = `${vp.w > 0}-${(image.width / image.height).toFixed(2)}`;
  const [state, setState] = useState<{ key: string; width: number; view: View }>({ key: '', width: image.width, view: { scale: 1, tx: 0, ty: 0 } });
  if (state.key !== fitKey) {
    setState({ key: fitKey, width: image.width, view: vp.w ? fitView(vp, img) : state.view });
  } else if (state.width !== image.width) {
    setState({ ...state, width: image.width, view: { ...state.view, scale: (state.view.scale * state.width) / image.width } });
  }
  const view = state.view;
  const setView = (next: View | ((v: View) => View)) => {
    setState((s) => ({ ...s, view: typeof next === 'function' ? next(s.view) : next }));
  };

  const zoom = (factor: number, px?: number, py?: number) => {
    setView((v) => zoomAt(v, factor, px ?? vp.w / 2, py ?? vp.h / 2, vp, img));
  };

  // The wheel listener must be non-passive to stop the page scrolling, so it is added by hand (once).
  const zoomRef = useRef(zoom);
  useEffect(() => { zoomRef.current = zoom; });
  useEffect(() => {
    const el = vpRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomRef.current(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = vpRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    if (pointers.current.size === 1) gesture.current = { startX: p.x, startY: p.y, dragged: false };
    else gesture.current.dragged = true; // a second finger: pinch, never a tap
    suppressClick.current = false;
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const p = local(e);
    const g = gesture.current;
    if (!g.dragged && Math.hypot(p.x - g.startX, p.y - g.startY) > DRAG_PX) {
      g.dragged = true;
      vpRef.current?.setPointerCapture(e.pointerId);
    }
    if (pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.entries()].map(([id, q]) => (id === e.pointerId ? p : q));
      const before = [...pointers.current.values()];
      const d0 = Math.hypot(before[0]!.x - before[1]!.x, before[0]!.y - before[1]!.y);
      const d1 = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      const mid = { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 };
      const mid0 = { x: (before[0]!.x + before[1]!.x) / 2, y: (before[0]!.y + before[1]!.y) / 2 };
      setView((v) => {
        const panned = { ...v, tx: v.tx + mid.x - mid0.x, ty: v.ty + mid.y - mid0.y };
        return d0 > 0 ? zoomAt(panned, d1 / d0, mid.x, mid.y, vp, img) : clampView(panned, vp, img);
      });
    } else if (g.dragged) {
      setView((v) => clampView({ ...v, tx: v.tx + p.x - prev.x, ty: v.ty + p.y - prev.y }, vp, img));
    }
    pointers.current.set(e.pointerId, p);
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (g.dragged) suppressClick.current = true;
    if (pointers.current.size === 0 && !g.dragged && onPick && !(e.target as HTMLElement).closest('[data-pin]')) {
      const p = local(e);
      const at = toFraction(p.x, p.y, view, img);
      if (at) onPick(at);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = 60;
    const pan = (dx: number, dy: number) => setView((v) => clampView({ ...v, tx: v.tx + dx, ty: v.ty + dy }, vp, img));
    const keys: Record<string, () => void> = {
      ArrowLeft: () => pan(step, 0), ArrowRight: () => pan(-step, 0), ArrowUp: () => pan(0, step), ArrowDown: () => pan(0, -step),
      '+': () => zoom(1.25), '=': () => zoom(1.25), '-': () => zoom(0.8), '0': () => setView(fitView(vp, img)),
    };
    if (keys[e.key] && e.target === e.currentTarget) { e.preventDefault(); keys[e.key]!(); }
  };

  const stageW = img.w * view.scale;
  const stageH = img.h * view.scale;
  return (
    <div className="relative">
      <div
        ref={vpRef}
        tabIndex={0}
        role="application"
        aria-label={`${alt}. Drag to move, pinch or scroll to zoom; arrow keys move, plus and minus zoom, 0 fits.`}
        aria-roledescription="map"
        style={{ aspectRatio: `${image.width} / ${image.height}` }}
        className={`relative max-h-[70vh] min-h-[240px] w-full touch-none select-none overflow-hidden rounded-lg border border-rule bg-paper-2 ${onPick ? 'cursor-crosshair' : 'cursor-grab'}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
      >
        <div className="absolute left-0 top-0" style={{ width: stageW, height: stageH, transform: `translate(${view.tx}px, ${view.ty}px)` }}>
          <img src={API_BASE + image.url} alt={alt} width={img.w} height={img.h} draggable={false}
            className="pointer-events-none block h-full w-full max-w-none" />
          {pins.map((p) => {
            const at = pinOffset(p, view, img);
            const selected = selectedId === p.id;
            const hidden = p.visible_to_players === false;
            return (
              <button
                key={p.id}
                type="button"
                data-pin
                aria-pressed={selected}
                aria-label={`${pinName(p)} (${PIN_LABELS[p.type] ?? 'Landmark'})${hidden ? ', hidden from players' : ''}`}
                className={`absolute flex min-h-[44px] min-w-[44px] -translate-x-1/2 -translate-y-full flex-col items-center ${selected ? 'z-20' : 'z-10'}`}
                style={{ left: at.left, top: at.top }}
                onClick={(e) => { e.stopPropagation(); if (suppressClick.current) { suppressClick.current = false; return; } onPinTap(p); }}
              >
                {showLabels && (
                  <span className={`mb-0.5 max-w-[12rem] truncate rounded px-1.5 text-xs font-semibold shadow ${selected ? 'bg-accent text-accent-ink' : 'bg-card text-ink'} ${hidden ? 'opacity-70' : ''}`}>
                    {pinName(p)}
                  </span>
                )}
                <span className={`relative grid h-8 w-8 place-items-center rounded-full border-2 shadow ${selected ? 'border-ink bg-accent text-accent-ink' : 'border-card bg-accent text-accent-ink'} ${hidden ? 'opacity-60 [border-style:dashed]' : ''}`}>
                  <Icon name={pinIcon(p.type)} size={18} />
                  {hidden && <span className="absolute -right-2 -top-2 grid h-4 w-4 place-items-center rounded-full bg-card text-ink"><Icon name="eyeOff" size={12} /></span>}
                </span>
                <span aria-hidden className="-mt-0.5 h-0 w-0 border-x-[6px] border-t-[7px] border-x-transparent border-t-accent" />
              </button>
            );
          })}
          {ghost && (() => {
            const at = pinOffset(ghost, view, img);
            return <span aria-hidden className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-full text-3xl leading-none text-bad drop-shadow" style={{ left: at.left, top: at.top }}>▼</span>;
          })()}
        </div>
        {pickHint && <p className="pointer-events-none absolute inset-x-2 top-2 mx-auto w-fit rounded bg-ink/80 px-2 py-1 text-sm font-semibold text-paper">{pickHint}</p>}
      </div>
      <div className="absolute bottom-2 right-2 flex flex-col gap-1">
        <button type="button" className="btn bg-card px-2" aria-label="Zoom in" onClick={() => zoom(1.4)}><Icon name="plus" size={18} /></button>
        <button type="button" className="btn bg-card px-2" aria-label="Zoom out" onClick={() => zoom(1 / 1.4)}><Icon name="minus" size={18} /></button>
        <button type="button" className="btn bg-card px-2" aria-label="Fit the whole map" onClick={() => setView(fitView(vp, img))}><Icon name="fit" size={18} /></button>
      </div>
    </div>
  );
}

/** Buttons to switch between a map's pictures (e.g. unlabeled and labeled). */
export function ImageSwitcher({ images, value, onChange }: { images: MapImage[]; value: string; onChange: (key: string) => void }) {
  if (images.length < 2) return null;
  return (
    <div role="group" aria-label="Map picture" className="flex flex-wrap gap-1">
      {images.map((i) => (
        <button key={i.key} type="button" className={`btn ${value === i.key ? 'btn-primary' : ''}`} aria-pressed={value === i.key}
          title={i.role || undefined} onClick={() => onChange(i.key)}>
          {i.key === 'base' ? 'Base' : i.key.charAt(0).toUpperCase() + i.key.slice(1).replace(/[-_]/g, ' ')}
        </button>
      ))}
    </div>
  );
}

/** "Show labels" toggle. The choice is remembered on this device. */
export function useShowLabels(): [boolean, (v: boolean) => void] {
  const [v, setV] = useState(() => localStorage.getItem('map-labels') !== 'off');
  return [v, (next: boolean) => { localStorage.setItem('map-labels', next ? 'on' : 'off'); setV(next); }];
}
