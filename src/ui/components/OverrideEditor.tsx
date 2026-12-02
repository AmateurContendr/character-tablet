import { createContext, use, useCallback, useMemo, useState, type ReactNode } from 'react';
import { removeIn, setIn } from '@/model/sheet';
import { signed, type Stat } from '@/rules/stat';
import { useChar } from '@/ui/hooks/CharacterContext';
import { BottomSheet } from './BottomSheet';

type Format = 'signed' | 'plain';
interface Target { stat: Stat; label: string; format: Format }

const Ctx = createContext<(t: Target) => void>(() => {});
export const useOverrideEditor = () => use(Ctx);

export const fmt = (n: number, f: Format) => (f === 'signed' ? signed(n) : String(n));

export function OverrideProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<Target | null>(null);
  const open = useCallback((t: Target) => setTarget(t), []);
  return (
    <Ctx value={open}>
      {children}
      {target && <OverrideSheet key={target.stat.id} target={target} onClose={() => setTarget(null)} />}
    </Ctx>
  );
}

function OverrideSheet({ target, onClose }: { target: Target; onClose: () => void }) {
  const { update } = useChar();
  const { stat, label, format } = target;
  const [mode, setMode] = useState<'set' | 'bonus'>(stat.override?.mode ?? 'set');
  const [value, setValue] = useState<string>(String(stat.override?.value ?? (mode === 'set' ? stat.computed : 0)));
  const n = Number.parseInt(value, 10);
  const valid = Number.isFinite(n);
  const preview = useMemo(() => (valid ? (mode === 'set' ? n : stat.computed + n) : stat.computed), [mode, n, valid, stat.computed]);

  const save = async () => {
    if (!valid) return;
    await update([setIn('overrides', stat.id, { mode, value: n })]);
    onClose();
  };
  const reset = async () => {
    await update([removeIn('overrides', stat.id)]);
    onClose();
  };

  return (
    <BottomSheet
      open
      onClose={onClose}
      title={label}
      footer={
        <>
          {stat.override && <button className="btn btn-danger mr-auto" onClick={reset}>Reset to {fmt(stat.computed, format)}</button>}
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={save} disabled={!valid}>Save</button>
        </>
      }
    >
      <p className="label mb-1">How it’s calculated</p>
      <ul className="mb-3 divide-y divide-rule rounded-lg border border-rule">
        {stat.parts.map((p, i) => (
          <li key={i} className="flex justify-between px-3 py-1.5"><span>{p.label}</span><span className="font-semibold">{i === 0 && format === 'plain' ? p.value : signed(p.value)}</span></li>
        ))}
        <li className="flex justify-between px-3 py-1.5 font-bold"><span>Calculated</span><span>{fmt(stat.computed, format)}</span></li>
      </ul>

      <fieldset>
        <legend className="label mb-1">Override</legend>
        <div role="radiogroup" aria-label="Override mode" className="mb-2 grid grid-cols-2 gap-2">
          <button role="radio" aria-checked={mode === 'set'} className={`btn ${mode === 'set' ? 'btn-primary' : ''}`} onClick={() => { setMode('set'); setValue(String(stat.computed)); }}>Set value</button>
          <button role="radio" aria-checked={mode === 'bonus'} className={`btn ${mode === 'bonus' ? 'btn-primary' : ''}`} onClick={() => { setMode('bonus'); setValue('0'); }}>Add bonus</button>
        </div>
        <label className="label" htmlFor="ov-val">{mode === 'set' ? 'Value' : 'Bonus (can be negative)'}</label>
        <div className="flex items-center gap-2">
          <button className="btn" aria-label="Decrease" onClick={() => setValue(String((valid ? n : 0) - 1))}>−</button>
          <input id="ov-val" className="field text-center text-xl font-bold" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value.replace(/[^0-9-]/g, ''))} />
          <button className="btn" aria-label="Increase" onClick={() => setValue(String((valid ? n : 0) + 1))}>+</button>
        </div>
        <p className="mt-2 text-ink-soft">Result: <strong className="text-ink">{fmt(preview, format)}</strong></p>
      </fieldset>
    </BottomSheet>
  );
}

/** A tappable computed number. Shows a marker when overridden. */
export function StatButton({ stat, label, format = 'signed', className = '', size = 'md', sublabel }: {
  stat: Stat; label: string; format?: Format; className?: string; size?: 'sm' | 'md' | 'lg'; sublabel?: ReactNode;
}) {
  const open = useOverrideEditor();
  const sizes = { sm: 'text-lg', md: 'text-2xl', lg: 'text-4xl' };
  const ov = !!stat.override;
  return (
    <button
      type="button"
      onClick={() => open({ stat, label, format })}
      className={`relative flex min-h-[44px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 ${ov ? 'border-override border-2' : 'border-rule'} bg-card ${className}`}
    >
      <span className="text-[0.72rem] font-bold uppercase tracking-wider text-ink-soft">{label}</span>
      <span className={`font-display font-bold leading-tight ${sizes[size]} ${ov ? 'text-override' : ''}`}>{fmt(stat.value, format)}</span>
      {sublabel && <span className="text-xs text-ink-soft">{sublabel}</span>}
      {ov && <span aria-hidden className="absolute right-1 top-0.5 text-xs text-override">✎</span>}
      <span className="sr-only">{ov ? ' (overridden)' : ''}. Tap to see how it’s calculated or override.</span>
    </button>
  );
}
