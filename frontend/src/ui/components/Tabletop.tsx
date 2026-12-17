import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import type { Reach, ReachOption, SceneToken, SceneTurn, SceneView } from '@/api/types';
import { OutOfPlaceMark } from '@/ui/components/initiative';

export type BoardRole = 'dm' | 'player' | 'present';
type Tool = 'move' | 'measure' | 'reveal' | 'hide';

export interface BoardActions {
  /** Move a token to a square (DM: any token; player: their own). */
  moveToken?: (id: number, x: number, y: number) => Promise<unknown>;
  /** Squares and feet between two squares (the server applies the SRD grid rules). */
  measure?: (x0: number, y0: number, x1: number, y1: number) => Promise<{ squares: number; feet: number } | undefined>;
  /** Attacks and spells of a token with who is in range. */
  reach?: (tokenId: number) => Promise<Reach | undefined>;
  fog?: (edit: { reveal?: [number, number][]; hide?: [number, number][] }) => Promise<unknown>;
  next?: () => void;
  prev?: () => void;
  endTurn?: () => void;
  /** Extra panel for the selected token (DM tools). */
  tokenPanel?: (t: SceneToken) => ReactNode;
}

const SIDE_FILL: Record<string, string> = { friendly: '#2f6fb3', enemy: '#b3362f', neutral: '#6b6b6b' };

function initials(name: string) {
  const w = name.split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] ?? '?') + (w[1]?.[0] ?? '')).toUpperCase();
}

/** The map of a scene: grid, tokens (Bloodied tint, skull when dead, ring on whoever's turn it is), fog of war, a
 * ruler, attack and spell ranges, and the turn order along the bottom. Distances come from the server. */
export function TabletopBoard({ scene, role, actions, toolbarExtra, fill = false }: {
  scene: SceneView; role: BoardRole; actions: BoardActions; toolbarExtra?: ReactNode; fill?: boolean;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const img = scene.image;
  const W = img?.width ?? 1400;
  const H = img?.height ?? 1000;
  const g = scene.grid;
  const cols = Math.max(1, Math.ceil((W - g.x) / g.px));
  const rows = Math.max(1, Math.ceil((H - g.y) / g.px));

  const [view, setView] = useState<{ k: number; x: number; y: number } | null>(null);
  const [tool, setTool] = useState<Tool>('move');
  const [selected, setSelected] = useState<number | null>(null);
  const [labels, setLabels] = useState(true);
  const [drag, setDrag] = useState<{ id: number; x: number; y: number } | null>(null);
  const [ruler, setRuler] = useState<{ a: [number, number]; b: [number, number]; label: string } | null>(null);
  const [paint, setPaint] = useState<[number, number][]>([]);
  const [reach, setReach] = useState<{ token: number; data: Reach } | null>(null);
  const [opt, setOpt] = useState<ReachOption | null>(null);
  const [fs, setFs] = useState(false);
  const gesture = useRef<{ kind: 'pan' | 'token' | 'measure' | 'paint'; sx: number; sy: number; vx: number; vy: number; id?: number; moved?: boolean } | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; k: number } | null>(null);
  const measureSeq = useRef(0);
  const frame = useRef<HTMLDivElement>(null);
  const zoomRef = useRef<(factor: number, cx?: number, cy?: number) => void>(() => undefined);

  // Fit the map to the frame on first show and whenever the image changes.
  const fit = useCallback(() => {
    const el = wrap.current;
    if (!el) return;
    const k = Math.min(el.clientWidth / W, (el.clientHeight - 56) / H);
    setView({ k, x: (el.clientWidth - W * k) / 2, y: Math.max(0, (el.clientHeight - 56 - H * k) / 2) });
  }, [W, H]);
  useEffect(() => { fit(); }, [fit, img?.url]);
  // Refit when the frame itself changes size (a page that fills the screen measures itself after the first paint).
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let last = `${el.clientWidth}x${el.clientHeight}`;
    const ro = new ResizeObserver(() => {
      const now = `${el.clientWidth}x${el.clientHeight}`;
      if (now !== last) { last = now; fit(); }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);
  useEffect(() => {
    const on = () => { setFs(document.fullscreenElement === wrap.current); setTimeout(fit, 50); };
    document.addEventListener('fullscreenchange', on);
    window.addEventListener('resize', fit);
    return () => { document.removeEventListener('fullscreenchange', on); window.removeEventListener('resize', fit); };
  }, [fit]);

  const v = view ?? { k: 1, x: 0, y: 0 };
  const cellAt = (clientX: number, clientY: number): [number, number] => {
    const r = stage.current!.getBoundingClientRect();
    const px = (clientX - r.left) / v.k;
    const py = (clientY - r.top) / v.k;
    return [Math.floor((px - g.x) / g.px), Math.floor((py - g.y) / g.px)];
  };
  const tokenById = useMemo(() => new Map(scene.tokens.map((t) => [t.id, t])), [scene.tokens]);
  const canMove = (t: SceneToken) => !!actions.moveToken && (role === 'dm' || t.is_me);

  const zoomAt = (factor: number, cx?: number, cy?: number) => {
    const el = wrap.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (cx ?? r.left + r.width / 2) - r.left;
    const py = (cy ?? r.top + r.height / 2) - r.top;
    setView((cur) => {
      const c = cur ?? v;
      const k = Math.min(8, Math.max(0.05, c.k * factor));
      return { k, x: px - ((px - c.x) * k) / c.k, y: py - ((py - c.y) * k) / c.k };
    });
  };

  useEffect(() => { zoomRef.current = zoomAt; });
  // The mouse wheel zooms the map and never scrolls the page: React's onWheel is passive and can't stop scrolling.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const on = (e: WheelEvent) => { e.preventDefault(); zoomRef.current(e.deltaY < 0 ? 1.1 : 0.9, e.clientX, e.clientY); };
    el.addEventListener('wheel', on, { passive: false });
    return () => el.removeEventListener('wheel', on);
  }, []);

  const runMeasure = (a: [number, number], b: [number, number]) => {
    const seq = ++measureSeq.current;
    void actions.measure?.(a[0], a[1], b[0], b[1]).then((m) => {
      if (m && seq === measureSeq.current) setRuler({ a, b, label: `${m.feet} ft (${m.squares} sq)` });
    });
  };

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [p, q] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      pinch.current = { d: Math.hypot(p.x - q.x, p.y - q.y), k: v.k };
      gesture.current = null;
      return;
    }
    const tokenEl = (e.target as Element).closest('[data-token]');
    const tid = tokenEl ? Number(tokenEl.getAttribute('data-token')) : null;
    const base = { sx: e.clientX, sy: e.clientY, vx: v.x, vy: v.y };
    if (tool === 'measure' && actions.measure) {
      const c = cellAt(e.clientX, e.clientY);
      gesture.current = { kind: 'measure', ...base };
      setRuler({ a: c, b: c, label: '0 ft' });
    } else if ((tool === 'reveal' || tool === 'hide') && role === 'dm') {
      gesture.current = { kind: 'paint', ...base };
      setPaint([cellAt(e.clientX, e.clientY)]);
    } else if (tid != null && tokenById.get(tid) && canMove(tokenById.get(tid)!)) {
      gesture.current = { kind: 'token', ...base, id: tid };
    } else {
      gesture.current = { kind: 'pan', ...base, id: tid ?? undefined };
    }
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && pointers.current.size === 2) {
      const [p, q] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      zoomAt((pinch.current.k * (d / pinch.current.d)) / v.k, (p.x + q.x) / 2, (p.y + q.y) / 2);
      return;
    }
    const gs = gesture.current;
    if (!gs) return;
    if (Math.hypot(e.clientX - gs.sx, e.clientY - gs.sy) > 4) gs.moved = true;
    if (gs.kind === 'pan') {
      setView({ k: v.k, x: gs.vx + e.clientX - gs.sx, y: gs.vy + e.clientY - gs.sy });
    } else if (gs.kind === 'token' && gs.moved) {
      const t = tokenById.get(gs.id!)!;
      const c = cellAt(e.clientX, e.clientY);
      const half = Math.floor((t.size - 1) / 2);
      setDrag({ id: t.id, x: c[0] - half, y: c[1] - half });
    } else if (gs.kind === 'measure' && ruler) {
      const b = cellAt(e.clientX, e.clientY);
      if (b[0] !== ruler.b[0] || b[1] !== ruler.b[1]) { setRuler({ ...ruler, b }); runMeasure(ruler.a, b); }
    } else if (gs.kind === 'paint') {
      const c = cellAt(e.clientX, e.clientY);
      setPaint((cur) => (cur.some(([x, y]) => x === c[0] && y === c[1]) ? cur : [...cur, c]));
    }
  };

  const onPointerUp = (e: RPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    const gs = gesture.current;
    gesture.current = null;
    if (!gs) return;
    if (gs.kind === 'token') {
      if (gs.moved && drag) void actions.moveToken!(drag.id, drag.x, drag.y).finally(() => setDrag(null));
      else select(gs.id!);
    } else if (gs.kind === 'pan' && !gs.moved) {
      if (gs.id != null) select(gs.id); else { setSelected(null); setReach(null); setOpt(null); }
    } else if (gs.kind === 'paint' && paint.length) {
      const cells = paint;
      void actions.fog?.(tool === 'reveal' ? { reveal: cells } : { hide: cells }).finally(() => setPaint([]));
    } else if (gs.kind === 'measure' && ruler) {
      runMeasure(ruler.a, ruler.b);
    }
  };

  const select = (id: number) => {
    setSelected(id);
    setOpt(null);
    setReach(null);
    const t = tokenById.get(id);
    if (t && actions.reach && (role === 'dm' || t.is_me) && t.kind !== 'marker') {
      void actions.reach(id).then((data) => data && setReach({ token: id, data }));
    }
  };

  const onKey = (e: KeyboardEvent<SVGGElement>, t: SceneToken) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(t.id); return; }
    const steps: Record<string, [number, number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    const d = steps[e.key];
    if (d && canMove(t)) {
      e.preventDefault();
      void actions.moveToken!(t.id, t.x + d[0], t.y + d[1]);
    }
  };

  const toggleFs = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrap.current?.requestFullscreen?.();
  };

  // Fog: everything not revealed is covered (players see nothing under it; the DM sees through it).
  const sel = selected != null ? tokenById.get(selected) : undefined;
  const inNormal = new Set(opt?.in_normal ?? []);
  const inLong = new Set(opt?.in_long ?? []);
  const sq = (n: number) => n * g.px;
  const tx = (c: number) => g.x + sq(c);
  const ty = (r: number) => g.y + sq(r);

  const rangeBox = (t: SceneToken, n: number) => (
    { x: tx(t.x - n), y: ty(t.y - n), w: sq(t.size + 2 * n), h: sq(t.size + 2 * n) }
  );

  const fogOpacity = role === 'dm' ? 0.55 : 1;
  const frameH = fill ? 'h-full' : 'h-[70vh] min-h-[360px]';

  return (
    <div ref={wrap} className={`relative flex flex-col overflow-hidden rounded-lg border border-rule bg-[#1d1b18] ${fs ? 'h-screen rounded-none' : frameH}`}>
      {role !== 'present' && (
        <div className="z-10 flex flex-wrap items-center gap-1 border-b border-rule bg-paper p-1" role="toolbar" aria-label="Map tools">
          <ToolButton on={tool === 'move'} onClick={() => setTool('move')}>Move</ToolButton>
          {actions.measure && <ToolButton on={tool === 'measure'} onClick={() => setTool('measure')}>Measure</ToolButton>}
          {role === 'dm' && actions.fog && scene.fog_on && (
            <>
              <ToolButton on={tool === 'reveal'} onClick={() => setTool('reveal')}>Reveal fog</ToolButton>
              <ToolButton on={tool === 'hide'} onClick={() => setTool('hide')}>Hide fog</ToolButton>
            </>
          )}
          <span className="mx-1 h-6 w-px bg-rule" aria-hidden />
          <button className="btn btn-ghost px-3" aria-label="Zoom in" onClick={() => zoomAt(1.25)}>+</button>
          <button className="btn btn-ghost px-3" aria-label="Zoom out" onClick={() => zoomAt(0.8)}>−</button>
          <button className="btn btn-ghost" onClick={fit}>Fit</button>
          <label className="chip min-h-[44px] cursor-pointer"><input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} /> Names</label>
          <button className="btn btn-ghost" onClick={toggleFs} aria-pressed={fs}>{fs ? 'Exit full screen' : 'Full screen'}</button>
          {toolbarExtra}
          {ruler && <span className="chip font-semibold" role="status" aria-live="polite">Distance: {ruler.label}</span>}
        </div>
      )}
      <div ref={frame} className="relative flex-1 touch-none select-none overflow-hidden overscroll-contain" data-board-frame
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
        onPointerCancel={(e) => { pointers.current.delete(e.pointerId); gesture.current = null; pinch.current = null; setDrag(null); }}
        style={{ cursor: tool === 'move' ? 'grab' : 'crosshair' }}>
        <div ref={stage} className="absolute left-0 top-0 origin-top-left" style={{ width: W, height: H, transform: `translate(${v.x}px, ${v.y}px) scale(${v.k})` }}>
          {img ? <img src={img.url} alt={`Map: ${img.map_name}`} width={W} height={H} draggable={false} className="pointer-events-none block max-w-none" />
            : <div className="h-full w-full bg-paper-2" />}
          <svg className="absolute inset-0" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-label={`Scene ${scene.name}`} role="group">
            <defs>
              <pattern id={`grid-${scene.id}`} x={g.x} y={g.y} width={g.px} height={g.px} patternUnits="userSpaceOnUse">
                <path d={`M ${g.px} 0 L 0 0 0 ${g.px}`} fill="none" stroke="rgba(0,0,0,0.45)" strokeWidth={Math.max(1, g.px / 60)} />
              </pattern>
              {scene.fog_on && (
                <mask id={`fog-${scene.id}`}>
                  <rect x={0} y={0} width={W} height={H} fill="white" />
                  {scene.revealed.map(([c, r]) => <rect key={`${c},${r}`} x={tx(c) - 0.5} y={ty(r) - 0.5} width={g.px + 1} height={g.px + 1} fill="black" />)}
                </mask>
              )}
            </defs>
            {g.show && <rect x={0} y={0} width={W} height={H} fill={`url(#grid-${scene.id})`} pointerEvents="none" />}

            {sel && opt && opt.long_squares != null && (() => { const b = rangeBox(sel, opt.long_squares); return <rect x={b.x} y={b.y} width={b.w} height={b.h} fill="rgba(240,180,40,0.10)" stroke="#d49a1a" strokeWidth={g.px / 14} strokeDasharray={`${g.px / 4} ${g.px / 6}`} pointerEvents="none" />; })()}
            {sel && opt && opt.normal_squares != null && (() => { const b = rangeBox(sel, opt.normal_squares); return <rect x={b.x} y={b.y} width={b.w} height={b.h} fill="rgba(60,180,90,0.16)" stroke="#2e9b4f" strokeWidth={g.px / 12} pointerEvents="none" />; })()}

            {scene.tokens.map((t0) => {
              const t = drag?.id === t0.id ? { ...t0, x: drag.x, y: drag.y } : t0;
              const r = sq(t.size) / 2;
              const cx = tx(t.x) + r;
              const cy = ty(t.y) + r;
              const ring = t.is_current ? '#ffd23f' : inNormal.has(t.id) ? '#3ccf6e' : inLong.has(t.id) ? '#f0b428' : selected === t.id ? '#ffffff' : 'rgba(0,0,0,0.6)';
              const state = [t.is_current && 'their turn', t.bloodied && 'Bloodied', t.dead && 'dead', t.hidden && 'hidden from players',
                inNormal.has(t.id) && 'in range', inLong.has(t.id) && 'in long range'].filter(Boolean).join(', ');
              return (
                <g key={t.id} data-token={t.id} role="button" tabIndex={0} aria-pressed={selected === t.id}
                  aria-label={`${t.name}${state ? ` (${state})` : ''}`} onKeyDown={(e) => onKey(e, t)}
                  style={{ cursor: canMove(t) ? 'move' : 'pointer' }} opacity={t.hidden ? 0.55 : 1}>
                  {t.is_current && <circle cx={cx} cy={cy} r={r * 0.98} fill="none" stroke="#ffd23f" strokeWidth={r * 0.22} opacity={0.5} />}
                  <circle cx={cx} cy={cy} r={r * 0.86} fill={t.kind === 'marker' ? '#4a4a4a' : SIDE_FILL[t.side] ?? SIDE_FILL.neutral}
                    stroke={ring} strokeWidth={r * (t.is_current || selected === t.id || inNormal.has(t.id) || inLong.has(t.id) ? 0.14 : 0.07)}
                    strokeDasharray={t.hidden ? `${r * 0.25} ${r * 0.15}` : undefined} />
                  <text x={cx} y={cy} dy="0.35em" textAnchor="middle" fontSize={r * 0.72} fontWeight={700} fill="#fff" pointerEvents="none">{initials(t.name)}</text>
                  {t.bloodied && !t.dead && (
                    <>
                      <circle cx={cx} cy={cy} r={r * 0.86} fill="#c0101a" opacity={0.42} pointerEvents="none" />
                      <path d={`M ${cx + r * 0.55} ${cy - r * 0.95} q ${r * 0.22} ${r * 0.3} ${r * 0.22} ${r * 0.42} a ${r * 0.22} ${r * 0.22} 0 1 1 ${-r * 0.44} 0 q 0 ${-r * 0.12} ${r * 0.22} ${-r * 0.42} z`} fill="#c0101a" stroke="#fff" strokeWidth={r * 0.05} pointerEvents="none" />
                    </>
                  )}
                  {t.dead && <Skull cx={cx} cy={cy} r={r} />}
                  {labels && (
                    <text x={cx} y={ty(t.y) + sq(t.size) + g.px * 0.05} dy="0.9em" textAnchor="middle" fontSize={Math.max(10, g.px * 0.24)}
                      fontWeight={600} fill="#fff" stroke="#000" strokeWidth={Math.max(2, g.px * 0.05)} paintOrder="stroke" pointerEvents="none">{t.name}</text>
                  )}
                </g>
              );
            })}

            {scene.fog_on && <rect x={0} y={0} width={W} height={H} fill="#0d0c0b" opacity={fogOpacity} mask={`url(#fog-${scene.id})`} pointerEvents="none" />}
            {paint.map(([c, r]) => <rect key={`p${c},${r}`} x={tx(c)} y={ty(r)} width={g.px} height={g.px} fill={tool === 'reveal' ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.6)'} pointerEvents="none" />)}
            {ruler && (
              <g pointerEvents="none">
                <line x1={tx(ruler.a[0]) + g.px / 2} y1={ty(ruler.a[1]) + g.px / 2} x2={tx(ruler.b[0]) + g.px / 2} y2={ty(ruler.b[1]) + g.px / 2}
                  stroke="#ffd23f" strokeWidth={g.px / 10} strokeLinecap="round" strokeDasharray={`${g.px / 4} ${g.px / 8}`} />
                <text x={tx(ruler.b[0]) + g.px / 2} y={ty(ruler.b[1]) - g.px * 0.15} textAnchor="middle" fontSize={g.px * 0.4} fontWeight={700}
                  fill="#ffd23f" stroke="#000" strokeWidth={g.px * 0.06} paintOrder="stroke">{ruler.label}</text>
              </g>
            )}
          </svg>
        </div>
        <span className="sr-only">{cols} by {rows} squares, {g.feet} feet each.</span>
      </div>
      {sel && role !== 'present' && (
        <TokenInfo t={sel} reach={reach?.token === sel.id ? reach.data : null} opt={opt} setOpt={setOpt}
          onClose={() => { setSelected(null); setReach(null); setOpt(null); }} extra={actions.tokenPanel?.(sel)} />
      )}
      <TurnBar turn={scene.turn} role={role} actions={actions} />
    </div>
  );
}

function ToolButton({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" className={`btn ${on ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={on} onClick={onClick}>{children}</button>;
}

function Skull({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  const s = r * 0.62;
  return (
    <g pointerEvents="none" aria-hidden>
      <circle cx={cx} cy={cy} r={r * 0.86} fill="#000" opacity={0.55} />
      <path d={`M ${cx - s} ${cy - s * 0.1} a ${s} ${s} 0 1 1 ${2 * s} 0 v ${s * 0.45} h ${-s * 0.35} v ${s * 0.35} h ${-s * 1.3} v ${-s * 0.35} h ${-s * 0.35} z`}
        fill="#f2efe6" stroke="#000" strokeWidth={s * 0.06} />
      <circle cx={cx - s * 0.4} cy={cy - s * 0.05} r={s * 0.25} fill="#111" />
      <circle cx={cx + s * 0.4} cy={cy - s * 0.05} r={s * 0.25} fill="#111" />
      <path d={`M ${cx} ${cy + s * 0.2} l ${-s * 0.12} ${s * 0.22} h ${s * 0.24} z`} fill="#111" />
    </g>
  );
}

function TokenInfo({ t, reach, opt, setOpt, onClose, extra }: {
  t: SceneToken; reach: Reach | null; opt: ReachOption | null; setOpt: (o: ReachOption | null) => void; onClose: () => void; extra?: ReactNode;
}) {
  return (
    <div className="z-10 max-h-[40%] overflow-y-auto border-t border-rule bg-paper p-2 text-sm" aria-label={`Selected: ${t.name}`} role="region">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-base">{t.name}</strong>
        {t.current_hp != null && <span>{t.current_hp}/{t.max_hp} HP{t.temp_hp ? ` +${t.temp_hp}` : ''}</span>}
        {t.armor_class != null && <span>AC {t.armor_class}</span>}
        {t.bloodied && <span className="chip border-danger/60">Bloodied</span>}
        {t.dead && <span className="chip">Dead</span>}
        {t.conditions?.length ? <span className="text-warn">{t.conditions.join(', ')}</span> : null}
        <button className="btn btn-ghost ml-auto" onClick={onClose} aria-label="Close token details">✕</button>
      </div>
      {reach && (
        <div className="mt-1">
          <span className="font-semibold">Ranges: </span>
          {reach.options.length === 0 && <span className="text-ink-soft">No attacks or spells with a range.</span>}
          <span className="inline-flex flex-wrap gap-1 align-middle">
            {reach.options.map((o, i) => {
              const on = opt?.name === o.name && opt?.text === o.text && opt?.normal_ft === o.normal_ft;
              const label = o.normal_ft ? `${o.normal_ft}${o.long_ft ? `/${o.long_ft}` : ''} ft` : o.text || '—';
              return (
                <button key={i} type="button" className={`btn ${on ? 'btn-primary' : ''}`} aria-pressed={on} disabled={!o.normal_ft}
                  onClick={() => setOpt(on ? null : o)}>
                  {o.name} <span className="font-normal">({label}{o.normal_ft ? ` · ${o.in_normal.length} in range` : ''})</span>
                </button>
              );
            })}
          </span>
        </div>
      )}
      {extra}
    </div>
  );
}

/** The turn order along the bottom: whoever's turn it is is highlighted. */
export function TurnBar({ turn, role, actions }: { turn: SceneTurn | null; role: BoardRole; actions: BoardActions }) {
  if (!turn) return <div className="z-10 border-t border-rule bg-paper px-2 py-2 text-sm text-ink-soft">No encounter on this scene.</div>;
  const mine = turn.order.some((o) => o.is_me && o.is_current);
  return (
    <div className="z-10 flex items-center gap-2 border-t border-rule bg-paper p-1.5" aria-label="Turn order">
      <span className="chip shrink-0 font-semibold">{turn.status === 'active' ? `Round ${turn.round}` : turn.status === 'ended' ? 'Ended' : 'Not started'}</span>
      {role === 'dm' && turn.status === 'active' && actions.prev && <button className="btn shrink-0" onClick={actions.prev} aria-label="Previous turn">◀</button>}
      <ol className="flex min-w-0 flex-1 gap-1 overflow-x-auto py-0.5" aria-label="Initiative order">
        {turn.order.map((o) => (
          <li key={o.participant_id} aria-current={o.is_current ? 'step' : undefined}
            className={`flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border px-2 ${o.is_current ? 'border-2 border-[#d4a017] bg-[#ffd23f] font-bold text-black' : 'border-rule'} ${role === 'dm' && o.visible_to_players === false ? 'opacity-60' : ''}`}>
            <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: SIDE_FILL[o.side] }} />
            <span>{o.name}<OutOfPlaceMark show={o.out_of_place} />{o.is_me ? ' (you)' : ''}</span>
            <span className={o.is_current ? '' : 'text-ink-soft'}>{o.initiative ?? '—'}</span>
          </li>
        ))}
        {turn.current_hidden && <li className="flex min-h-[44px] shrink-0 items-center rounded-lg border border-dashed border-rule px-2 text-ink-soft">Someone unseen is acting…</li>}
      </ol>
      {role === 'dm' && turn.status === 'active' && actions.next && <button className="btn btn-primary shrink-0" onClick={actions.next}>Next turn ▶</button>}
      {role === 'player' && mine && actions.endTurn && <button className="btn btn-primary shrink-0" onClick={actions.endTurn}>End my turn</button>}
    </div>
  );
}
