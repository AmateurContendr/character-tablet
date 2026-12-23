import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useMutation } from '@/api/client';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { ErrorText } from '@/ui/components/common';

/** A roll the DM made at the table, for the prompt with this key. */
export interface GivenRoll { key: string; value: number }
interface Prompt { key: string; question: string; die: string; low: number; high: number; hint: string; can_stop: boolean }
type MadeRoll = Prompt & { value: number; outcome: string };
/** One answer of a roll endpoint: the rolls that still count, then the next prompt or the finished result. */
export interface RollStep<T> { rolls: MadeRoll[]; next: Prompt | null; result: T | null }

/**
 * Asks the DM for each roll they make at the table, one step per roll. Back and Next go through the rolls already
 * entered; changing one keeps the later rolls that still fit and asks again for the rest (the server decides).
 * Mount it when the rolls start; `initial` reopens rolls entered before.
 */
export function RollPrompts<T>({ title, send, initial = [], onClose, onDone, doneLabel, stopLabel, skip, summary }: {
  title: string;
  send: (rolls: GivenRoll[], stop: boolean) => Promise<RollStep<T>>;
  initial?: GivenRoll[];
  onClose: () => void;
  onDone: (result: T, rolls: GivenRoll[]) => void;
  doneLabel: string;
  /** Finish early, at a prompt that allows it. */
  stopLabel?: string;
  /** Leave without rolling at all. */
  skip?: { label: string; onSkip: () => void };
  summary?: (result: T) => ReactNode;
}) {
  const [step, setStep] = useState<RollStep<T> | null>(null);
  const [at, setAt] = useState(0);
  const [text, setText] = useState('');
  const m = useMutation();
  const id = useId();

  const show = (s: RollStep<T>, index: number) => {
    const i = Math.min(index, s.rolls.length);
    setStep(s);
    setAt(i);
    setText(s.rolls[i] ? String(s.rolls[i].value) : '');
  };
  const load = (rolls: GivenRoll[], index: number, stop = false) =>
    void m.run(() => send(rolls, stop)).then((s) => { if (s) show(s, index); });
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    load(initial, initial.length);
  });

  const made = step?.rolls ?? [];
  const given = made.map(({ key, value }) => ({ key, value }));
  const cur: Prompt | null = made[at] ?? step?.next ?? null;
  const finished = step !== null && cur === null;
  const value = Number(text);
  const ok = cur !== null && text !== '' && value >= cur.low && value <= cur.high;

  const go = (i: number) => { if (step) show(step, i); };
  const next = () => {
    if (!cur || !ok || m.busy) return;
    if (made[at]?.value === value) go(at + 1);
    else load([...given.slice(0, at), { key: cur.key, value }, ...given.slice(at + 1)], at + 1);
  };

  return (
    <BottomSheet open onClose={onClose} title={title} footer={step && (
      <div className="flex w-full flex-wrap items-center justify-between gap-2">
        <button type="button" className="btn" disabled={at === 0 || m.busy} onClick={() => go(at - 1)}>Back</button>
        <span className="text-sm text-ink-soft">{finished ? 'All rolls are in' : `Roll ${at + 1}`}</span>
        {finished
          ? <button type="button" className="btn btn-primary" disabled={m.busy} onClick={() => onDone(step.result as T, given)}>{doneLabel}</button>
          : <button type="submit" form={`${id}-form`} className="btn btn-primary" disabled={!ok || m.busy}>Next</button>}
      </div>
    )}>
      {cur && (
        <form key={cur.key} id={`${id}-form`} className="space-y-2" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); next(); }}>
          <label className="block font-display text-lg font-semibold" htmlFor={`${id}-roll`}>{cur.question}</label>
          <div className="flex flex-wrap items-center gap-2">
            <input id={`${id}-roll`} className="field w-28 text-center text-xl font-bold" inputMode="numeric" autoComplete="off" autoFocus
              aria-describedby={`${id}-help`} value={text} onChange={(e) => setText(e.target.value.replace(/\D/g, '').slice(0, 7))} />
            <span id={`${id}-help`}><strong>{cur.die}</strong> <span className="text-ink-soft">({cur.low} to {cur.high.toLocaleString()})</span></span>
          </div>
          {cur.hint && <p className="text-sm text-ink-soft">{cur.hint}</p>}
          {text !== '' && !ok && <p role="alert" className="text-sm font-semibold text-danger">Enter a number from {cur.low} to {cur.high.toLocaleString()}.</p>}
          {made[at]?.outcome && made[at].value === value && <p>Result: <strong>{made[at].outcome}</strong></p>}
          {!made[at] && (cur.can_stop && stopLabel) && (
            <button type="button" className="btn" disabled={m.busy} onClick={() => load(given, made.length, true)}>{stopLabel}</button>
          )}
          {skip && <button type="button" className="btn" disabled={m.busy} onClick={skip.onSkip}>{skip.label}</button>}
        </form>
      )}
      {finished && summary && <div role="status">{summary(step.result as T)}</div>}
      {finished && made.length === 0 && <p>Nothing needs a roll here.</p>}
      {made.length > 0 && (
        <ol className="mt-3 divide-y divide-rule border-t border-rule" aria-label="Rolls so far">
          {made.map((r, i) => (
            <li key={r.key}>
              <button type="button" className={`flex min-h-[44px] w-full items-center gap-3 px-1 py-1 text-left ${i === at ? 'bg-paper-2' : ''}`}
                aria-current={i === at ? 'step' : undefined} aria-label={`Change roll ${i + 1}: ${r.value}, ${r.outcome}`} onClick={() => go(i)}>
                <span className="w-14 shrink-0 text-right font-bold">{r.value}</span>
                <span className="flex-1">{r.outcome}</span>
                <span className="text-sm text-ink-soft">{r.die}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      <ErrorText>{m.error}</ErrorText>
    </BottomSheet>
  );
}
