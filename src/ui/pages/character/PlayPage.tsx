import { useEffect, useState } from 'react';
import type { VitalsOp, VitalsOpBody } from '@/model/vitals';
import { UNCONSCIOUS } from '@/model/vitals';
import { describeRest, planRest } from '@/rules/rest';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { Markdown } from '@/ui/components/Markdown';
import { useChar } from '@/ui/hooks/CharacterContext';
import { useCore } from '@/ui/hooks/data';

type PadMode = 'damage' | 'heal' | 'temp' | 'setHp';
const PAD_TITLE: Record<PadMode, string> = { damage: 'Take damage', heal: 'Heal', temp: 'Set temporary HP', setHp: 'Set current HP' };

function Pips({ max, used, label, onSpend, onRestore }: { max: number; used: number; label: string; onSpend: () => void; onRestore: () => void }) {
  const left = Math.max(0, max - used);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button className="btn min-w-[44px] px-3" onClick={onRestore} disabled={used <= 0} aria-label={`Restore one ${label}`}>+</button>
      <div className="flex flex-1 flex-wrap gap-1" aria-hidden>
        {Array.from({ length: max }, (_, i) => (
          <span key={i} className={`h-4 w-4 rounded-full border-2 ${i < left ? 'border-accent bg-accent' : 'border-rule'}`} />
        ))}
      </div>
      <span className="font-display text-lg font-bold tabular-nums" aria-live="polite">{left}/{max}</span>
      <button className="btn btn-primary min-w-[52px]" onClick={onSpend} disabled={left <= 0} aria-label={`Use one ${label} (${left} of ${max} left)`}>Use</button>
    </div>
  );
}

function NumberPad({ mode, onClose, onSubmit }: { mode: PadMode; onClose: () => void; onSubmit: (n: number) => void }) {
  const [v, setV] = useState('');
  const n = Number.parseInt(v || '0', 10);
  const press = (d: string) => setV((x) => (x.length < 4 ? (x === '0' ? d : x + d) : x));
  const submit = () => { onSubmit(n); onClose(); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') setV((x) => x.slice(0, -1));
      else if (e.key === 'Enter') { e.preventDefault(); onSubmit(Number.parseInt(v || '0', 10)); onClose(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [v, onClose, onSubmit]);
  const btn = 'btn h-14 text-2xl font-bold';
  return (
    <BottomSheet open onClose={onClose} title={PAD_TITLE[mode]}>
      <output className="font-display mb-3 block rounded-xl border border-rule py-2 text-center text-5xl font-bold tabular-nums" aria-live="polite">{v || '0'}</output>
      <div className="grid grid-cols-3 gap-2">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} className={btn} onClick={() => press(d)}>{d}</button>)}
        <button className={btn} onClick={() => setV('')} aria-label="Clear">C</button>
        <button className={btn} onClick={() => press('0')}>0</button>
        <button className={btn} onClick={() => setV((x) => x.slice(0, -1))} aria-label="Delete digit">⌫</button>
      </div>
      <button className={`btn mt-3 h-14 w-full text-xl ${mode === 'damage' ? 'btn-danger' : 'btn-primary'}`} onClick={submit}>
        {mode === 'damage' ? `Take ${n} damage` : mode === 'heal' ? `Heal ${n}` : mode === 'temp' ? `Set temp HP to ${n}` : `Set HP to ${n}`}
      </button>
    </BottomSheet>
  );
}

function describeOp(op: VitalsOp, names: Record<string, string>): string {
  switch (op.type) {
    case 'damage': return `Took ${op.amount} damage`;
    case 'heal': return `Healed ${op.amount}`;
    case 'setHp': return `Set HP to ${op.current}`;
    case 'setTemp': return `Temp HP ${op.amount}`;
    case 'addCondition': return `+ ${names[op.key] ?? op.key}`;
    case 'removeCondition': return `− ${names[op.key] ?? op.key}`;
    case 'setExhaustion': return `Exhaustion ${op.level}`;
    case 'deathSave': return `Death save ${op.result}${op.count && op.count > 1 ? ` ×${op.count}` : ''}`;
    case 'resetDeathSaves': return 'Reset death saves';
    case 'stabilize': return 'Stabilized';
    case 'revive': return 'Revived';
    case 'spendSlot': return op.pact ? 'Used a Pact slot' : `Used a level ${op.level} slot`;
    case 'restoreSlot': return op.pact ? 'Restored a Pact slot' : `Restored a level ${op.level} slot`;
    case 'spendHitDie': return `Spent a d${op.die} Hit Die (+${op.healed} HP)`;
    case 'restoreHitDie': return `Restored a d${op.die} Hit Die`;
    case 'useResource': return `${names[op.id] ?? op.id} ${op.delta > 0 ? 'used' : 'restored'}`;
    case 'setResourceUsed': return `${names[op.id] ?? op.id} set`;
    case 'concentrate': return `Concentrating: ${op.name}`;
    case 'endConcentration': return 'Ended concentration';
    case 'setInspiration': return op.value ? 'Gained Heroic Inspiration' : 'Used Heroic Inspiration';
    case 'rest': return op.plan.kind === 'long' ? 'Long Rest' : 'Short Rest';
  }
}

function RestDialog({ kind, onClose }: { kind: 'short' | 'long'; onClose: () => void }) {
  const { computed: c, data, act } = useChar();
  const base = planRest(kind, c, data.rules);
  const [hp, setHp] = useState('0');
  const [dice, setDice] = useState<Record<number, number>>({});
  const list = describeRest(base, c);
  const confirm = async () => {
    await act({ type: 'rest', plan: { ...base, hpRegained: Math.max(0, Number.parseInt(hp, 10) || 0), hitDiceRegained: dice } });
    onClose();
  };
  return (
    <BottomSheet open onClose={onClose} title={kind === 'long' ? 'Long Rest' : 'Short Rest'}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={confirm}>Finish {kind === 'long' ? 'Long' : 'Short'} Rest</button></>}>
      <p className="label">Restored automatically (from your features’ SRD text)</p>
      {list.length ? <ul className="mb-3 list-disc pl-5">{list.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="mb-3 text-ink-soft">Nothing to restore from features.</p>}
      <p className="mb-2 text-sm text-ink-soft">Hit Point and Hit Die recovery for rests isn’t in the SRD data this app ships, so enter what your rules give you.</p>
      <label className="block"><span className="label">Hit Points regained ({c.hp.current}/{c.hp.max} now)</span>
        <div className="flex gap-2">
          <input className="field text-center text-xl" inputMode="numeric" value={hp} onChange={(e) => setHp(e.target.value.replace(/\D/g, ''))} />
          <button className="btn" onClick={() => setHp(String(c.hp.max - c.hp.current))}>To max</button>
        </div>
      </label>
      {c.hitDice.filter((h) => h.used > 0).map((h) => (
        <label key={h.die} className="mt-2 block"><span className="label">d{h.die} Hit Dice regained ({h.used} spent)</span>
          <select className="field" value={dice[h.die] ?? 0} onChange={(e) => setDice((d) => ({ ...d, [h.die]: Number(e.target.value) }))}>
            {Array.from({ length: h.used + 1 }, (_, i) => <option key={i} value={i}>{i}</option>)}
          </select>
        </label>
      ))}
    </BottomSheet>
  );
}

export default function PlayPage() {
  const { sheet, vitals, computed: c, act, service } = useChar();
  const core = useCore();
  const [pad, setPad] = useState<PadMode | null>(null);
  const [rest, setRest] = useState<'short' | 'long' | null>(null);
  const [conditionInfo, setConditionInfo] = useState<string | null>(null);
  const [hitDie, setHitDie] = useState<number | null>(null);
  const [history, setHistory] = useState<VitalsOp[] | null>(null);
  const [concName, setConcName] = useState('');
  const [showAllConditions, setShowAllConditions] = useState(false);
  const R = core.rules;
  const hpMax = c.hp.max;
  const run = (op: VitalsOpBody) => void act(op);

  const names: Record<string, string> = Object.fromEntries([...core.conditions.map((x) => [x.key, x.name]), ...c.resources.map((r) => [r.id, r.label])]);
  const atZero = c.hp.current === 0;
  const pct = hpMax > 0 ? Math.round((c.hp.current / hpMax) * 100) : 0;
  const condition = core.conditions.find((x) => x.key === conditionInfo);
  const exhaustionKey = core.conditions.find((x) => x.name === 'Exhaustion')?.key;
  const togglable = core.conditions.filter((x) => x.key !== exhaustionKey);

  const openHistory = async () => setHistory(await service.history(sheet.id, 30));

  return (
    <div className="space-y-3 pb-40 md:pb-4">
      <header className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="font-display truncate text-2xl font-bold">{sheet.name}</h1>
          <p className="text-sm text-ink-soft">Level {c.level} · AC {c.ac.value} · Speed {c.speed.value} ft · Init {c.initiative.value >= 0 ? '+' : ''}{c.initiative.value}</p>
        </div>
        <button className="btn" onClick={openHistory}>History</button>
      </header>

      {/* Hit points */}
      <section aria-labelledby="hp-h" className="card p-3">
        <h2 id="hp-h" className="sr-only">Hit points</h2>
        <div className="flex items-center gap-3">
          <button className="btn h-14 w-14 text-2xl" aria-label="Lose 1 hit point" onClick={() => run({ type: 'damage', amount: 1, hpMax })}>−</button>
          <button className="flex-1 text-center" onClick={() => setPad('setHp')} data-testid="hp" data-hp={c.hp.current}>
            <span className="sr-only">Hit points </span>
            <span className="font-display block text-5xl font-bold tabular-nums leading-none">{c.hp.current}<span className="text-2xl text-ink-soft">/{hpMax}</span></span>
            {c.hp.temp > 0 && <span className="mt-1 inline-block rounded-full bg-accent px-2 text-sm font-bold text-accent-ink">+{c.hp.temp} temp</span>}
            <span className="sr-only">. Tap to set.</span>
          </button>
          <button className="btn h-14 w-14 text-2xl" aria-label="Regain 1 hit point" onClick={() => run({ type: 'heal', amount: 1, hpMax })}>+</button>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-rule/40" aria-hidden>
          <div className={`h-full ${pct > 50 ? 'bg-good' : pct > 0 ? 'bg-warn' : 'bg-bad'}`} style={{ width: `${pct}%` }} />
        </div>
        {vitals.dead && <p className="mt-2 font-bold text-bad" role="alert">Dead. <button className="btn ml-2" onClick={() => run({ type: 'revive' })}>Revive</button></p>}
      </section>

      {atZero && !vitals.dead && (
        <section aria-labelledby="ds-h" className="card border-2 border-bad p-3">
          <h2 id="ds-h" className="font-display text-lg font-semibold">Death saving throws {vitals.stable && <span className="chip ml-1">Stable</span>}</h2>
          <div className="mt-2 grid grid-cols-2 gap-3">
            {(['success', 'failure'] as const).map((r) => {
              const n = r === 'success' ? vitals.deathSaves.successes : vitals.deathSaves.failures;
              const max = r === 'success' ? R.deathSaves.successesToStabilize : R.deathSaves.failuresToDie;
              return (
                <div key={r}>
                  <p className="label">{r === 'success' ? 'Successes' : 'Failures'} {n}/{max}</p>
                  <div className="mb-2 flex gap-1" aria-hidden>{Array.from({ length: max }, (_, i) => <span key={i} className={`h-5 w-5 rounded-full border-2 ${i < n ? (r === 'success' ? 'border-good bg-good' : 'border-bad bg-bad') : 'border-rule'}`} />)}</div>
                  <button className={`btn h-14 w-full ${r === 'failure' ? 'btn-danger' : 'btn-primary'}`} disabled={vitals.stable} onClick={() => run({ type: 'deathSave', result: r })}>{r === 'success' ? 'Success' : 'Failure'}</button>
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <button className="btn" onClick={() => run({ type: 'stabilize' })}>Stabilize</button>
            <button className="btn" onClick={() => run({ type: 'resetDeathSaves' })}>Reset</button>
          </div>
        </section>
      )}

      {/* Concentration + inspiration */}
      <section aria-label="Concentration and inspiration" className="card grid gap-3 p-3 sm:grid-cols-2">
        <div>
          <p className="font-semibold">Concentration</p>
          {vitals.concentration ? (
            <div className="flex items-center gap-2"><span className="chip border-accent">{vitals.concentration.name}</span>
              <button className="btn" onClick={() => run({ type: 'endConcentration' })}>End</button></div>
          ) : (
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (concName.trim()) { run({ type: 'concentrate', name: concName.trim() }); setConcName(''); } }}>
              <input className="field" placeholder="Spell or effect" aria-label="Concentrating on" value={concName} onChange={(e) => setConcName(e.target.value)} />
              <button className="btn">Start</button>
            </form>
          )}
        </div>
        <div>
          <p className="font-semibold">Heroic Inspiration</p>
          <button className={`btn ${vitals.heroicInspiration ? 'btn-primary' : ''}`} aria-pressed={vitals.heroicInspiration}
            onClick={() => run({ type: 'setInspiration', value: !vitals.heroicInspiration })}>{vitals.heroicInspiration ? 'Have it (tap to use)' : 'None (tap to gain)'}</button>
        </div>
      </section>

      {/* Spell slots */}
      {(c.slots.some((s) => s.max > 0) || c.pact) && (
        <section aria-labelledby="sl-h" className="card space-y-2 p-3">
          <h2 id="sl-h" className="font-display text-lg font-semibold">Spell slots</h2>
          {c.slots.filter((s) => s.max > 0).map((s) => (
            <div key={s.level}><p className="label">Level {s.level}</p>
              <Pips max={s.max} used={s.used} label={`level ${s.level} slot`} onSpend={() => run({ type: 'spendSlot', level: s.level })} onRestore={() => run({ type: 'restoreSlot', level: s.level })} /></div>
          ))}
          {c.pact && (
            <div><p className="label">Pact Magic (level {c.pact.slotLevel})</p>
              <Pips max={c.pact.count} used={c.pact.used} label="Pact slot" onSpend={() => run({ type: 'spendSlot', level: c.pact!.slotLevel, pact: true })} onRestore={() => run({ type: 'restoreSlot', level: c.pact!.slotLevel, pact: true })} /></div>
          )}
        </section>
      )}

      {/* Resources */}
      {c.resources.length > 0 && (
        <section aria-labelledby="rs-h" className="card space-y-2 p-3">
          <h2 id="rs-h" className="font-display text-lg font-semibold">Limited uses</h2>
          {c.resources.map((r) => (
            <div key={r.id}><p className="label">{r.label} <span className="font-normal normal-case">· {r.source}</span></p>
              <Pips max={r.max} used={r.used} label={r.label} onSpend={() => run({ type: 'useResource', id: r.id, delta: 1, max: r.max })} onRestore={() => run({ type: 'useResource', id: r.id, delta: -1, max: r.max })} /></div>
          ))}
        </section>
      )}

      {/* Hit dice */}
      {c.hitDice.length > 0 && (
        <section aria-labelledby="hd-h" className="card space-y-2 p-3">
          <h2 id="hd-h" className="font-display text-lg font-semibold">Hit Point Dice</h2>
          {c.hitDice.map((h) => (
            <div key={h.die}><p className="label">d{h.die}</p>
              <Pips max={h.total} used={h.used} label={`d${h.die} Hit Die`} onSpend={() => setHitDie(h.die)} onRestore={() => run({ type: 'restoreHitDie', die: h.die })} /></div>
          ))}
        </section>
      )}

      {/* Conditions and exhaustion */}
      <section aria-labelledby="co-h" className="card p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 id="co-h" className="font-display text-lg font-semibold">Conditions</h2>
          <button className="btn btn-ghost" aria-expanded={showAllConditions} onClick={() => setShowAllConditions((v) => !v)}>{showAllConditions ? 'Show active only' : 'All conditions'}</button>
        </div>
        {!showAllConditions && !togglable.some((x) => vitals.conditions.includes(x.key)) && <p className="text-sm text-ink-soft">None active.</p>}
        <div className="flex flex-wrap gap-1">
          {togglable.filter((x) => showAllConditions || vitals.conditions.includes(x.key)).map((x) => {
            const on = vitals.conditions.includes(x.key);
            return (
              <span key={x.key} className="inline-flex">
                <button type="button" aria-pressed={on} onClick={() => run({ type: on ? 'removeCondition' : 'addCondition', key: x.key })}
                  className={`chip min-h-[44px] rounded-r-none ${on ? 'border-accent bg-accent text-accent-ink' : ''}`}>{x.name}</button>
                <button type="button" className="chip min-h-[44px] rounded-l-none border-l-0 px-2" aria-label={`What ${x.name} does`} onClick={() => setConditionInfo(x.key)}>?</button>
              </span>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="font-semibold">Exhaustion</span>
          <button className="btn w-11" aria-label="Lower exhaustion" disabled={vitals.exhaustion <= 0} onClick={() => run({ type: 'setExhaustion', level: vitals.exhaustion - 1 })}>−</button>
          <output className="font-display w-8 text-center text-2xl font-bold" aria-live="polite">{vitals.exhaustion}</output>
          <button className="btn w-11" aria-label="Raise exhaustion" disabled={vitals.exhaustion >= R.exhaustion.maxLevel} onClick={() => run({ type: 'setExhaustion', level: vitals.exhaustion + 1 })}>+</button>
          {exhaustionKey && <button className="btn btn-ghost" onClick={() => setConditionInfo(exhaustionKey)} aria-label="What Exhaustion does">?</button>}
          {vitals.exhaustion > 0 && <span className="text-sm text-ink-soft">d20 tests −{c.exhaustion.d20Penalty} · Speed −{c.exhaustion.speedPenalty} ft</span>}
        </div>
      </section>

      {/* Bottom-anchored action bar for one-handed play */}
      <div className="no-print fixed inset-x-0 bottom-[56px] z-20 border-t border-rule bg-card/95 px-3 py-2 backdrop-blur md:sticky md:bottom-0 md:rounded-xl md:border">
        <div className="mx-auto grid max-w-3xl grid-cols-4 gap-2">
          <button className="btn btn-danger h-14" onClick={() => setPad('damage')}>Damage</button>
          <button className="btn btn-primary h-14" onClick={() => setPad('heal')}>Heal</button>
          <button className="btn h-14" onClick={() => setPad('temp')}>Temp</button>
          <div className="grid grid-rows-2 gap-1">
            <button className="btn min-h-[26px] py-0 text-sm" onClick={() => setRest('short')}>Short Rest</button>
            <button className="btn min-h-[26px] py-0 text-sm" onClick={() => setRest('long')}>Long Rest</button>
          </div>
        </div>
      </div>

      {pad && <NumberPad mode={pad} onClose={() => setPad(null)} onSubmit={(n) => {
        if (pad === 'damage' && n > 0) run({ type: 'damage', amount: n, hpMax });
        if (pad === 'heal' && n > 0) run({ type: 'heal', amount: n, hpMax });
        if (pad === 'temp') run({ type: 'setTemp', amount: n });
        if (pad === 'setHp') run({ type: 'setHp', current: Math.min(n, hpMax), hpMax });
      }} />}
      {hitDie !== null && <NumberPad mode="heal" onClose={() => setHitDie(null)} onSubmit={(n) => run({ type: 'spendHitDie', die: hitDie, healed: n, hpMax })} />}
      {rest && <RestDialog kind={rest} onClose={() => setRest(null)} />}
      {condition && (
        <BottomSheet open onClose={() => setConditionInfo(null)} title={condition.name}>
          <Markdown text={condition.desc} className="prose-srd" />
          {condition.key === UNCONSCIOUS && <p className="mt-2 text-sm text-ink-soft">Added automatically at 0 HP.</p>}
        </BottomSheet>
      )}
      {history && (
        <BottomSheet open onClose={() => setHistory(null)} title="Recent changes">
          {history.length === 0 ? <p className="text-ink-soft">Nothing yet.</p> : (
            <ul className="divide-y divide-rule">
              {history.map((op) => (
                <li key={op.id} className="flex items-center gap-2 py-2">
                  <span className="flex-1">{describeOp(op, names)}<span className="block text-xs text-ink-soft">{new Date(op.ts).toLocaleString()}</span></span>
                  <button className="btn" onClick={async () => { await service.undo(sheet.id, op.id); setHistory(await service.history(sheet.id, 30)); }}>Undo</button>
                </li>
              ))}
            </ul>
          )}
        </BottomSheet>
      )}
    </div>
  );
}
