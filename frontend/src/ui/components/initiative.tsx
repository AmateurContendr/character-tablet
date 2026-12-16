import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { post, put, useMutation } from '@/api/client';
import type { Encounter, NpcInitiativeMode, Participant } from '@/api/types';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { ErrorText, signed } from '@/ui/components/common';

/** The "*" after a name the DM placed out of its Initiative order. */
export function OutOfPlaceMark({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span className="ml-0.5 font-bold text-warn" title="Placed out of Initiative order">
      <span aria-hidden>*</span><span className="sr-only"> (placed out of Initiative order)</span>
    </span>
  );
}

/** Friendly and enemy combatants side by side. */
export function SidesSummary({ enc }: { enc: Encounter }) {
  const sides = [
    { key: 'friendly', label: 'Friendly', list: enc.participants.filter((p) => p.side === 'friendly') },
    { key: 'enemy', label: 'Enemies', list: enc.participants.filter((p) => p.side === 'enemy') },
  ];
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {sides.map((s) => (
        <div key={s.key} className="rounded-lg border border-rule p-2">
          <h4 className="font-semibold">{s.label} <span className="font-normal text-ink-soft">({s.list.length})</span></h4>
          {s.list.length ? (
            <ul className="mt-1 flex flex-wrap gap-1" aria-label={`${s.label} combatants`}>
              {s.list.map((p) => (
                <li key={p.id} className={`chip ${s.key === 'enemy' ? 'border-danger/60' : 'border-accent/60'}`}>
                  {p.creature.name}<span className="text-ink-soft">{p.initiative ?? '—'}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-ink-soft">None.</p>}
        </div>
      ))}
    </div>
  );
}

type Entry = { kind: 'roll' | 'total'; value: string };

/** Sets everyone's Initiative: automatically (no dice), or by asking for each roll made at the table. */
export function InitiativeSetup({ enc, open, onClose }: { enc: Encounter; open: boolean; onClose: () => void }) {
  const players = enc.participants.filter((p) => p.kind === 'player');
  const npcs = enc.participants.filter((p) => p.kind !== 'player');
  const [mode, setMode] = useState<'auto' | 'manual' | null>(null);
  const [npcMode, setNpcMode] = useState<NpcInitiativeMode>('auto');
  const [step, setStep] = useState(0);
  const [entries, setEntries] = useState<Record<number, Entry>>({});
  const [group, setGroup] = useState('');
  const m = useMutation();

  // Manual: one step per player, then the NPC choice, then one step per NPC (each) or the group roll.
  const steps: ({ t: 'pc' | 'npc'; p: Participant } | { t: 'npc-mode' } | { t: 'group' })[] = [
    ...players.map((p) => ({ t: 'pc' as const, p })),
    ...(npcs.length ? [{ t: 'npc-mode' as const }] : []),
    ...(npcMode === 'each' ? npcs.map((p) => ({ t: 'npc' as const, p })) : []),
    ...(npcs.length && npcMode === 'group' ? [{ t: 'group' as const }] : []),
  ];
  const cur = steps[Math.min(step, steps.length - 1)];
  const last = step >= steps.length - 1;

  const close = () => { setMode(null); setStep(0); setEntries({}); setGroup(''); onClose(); };
  const save = (body: object) => void m.run(() => post(`/api/encounters/${enc.id}/initiative`, body)).then((r) => r && close());
  const submitManual = () => save({
    mode: 'manual',
    npc_mode: npcMode,
    group_roll: npcMode === 'group' && group !== '' ? Number(group) : null,
    entries: Object.entries(entries).filter(([, e]) => e.value !== '').map(([id, e]) => ({
      participant_id: Number(id), [e.kind]: Number(e.value),
    })),
  });

  let body: ReactNode;
  let footer: ReactNode = null;
  if (mode === null) {
    body = (
      <div className="space-y-2">
        <p>How should Initiative be set for {enc.participants.length} combatants?</p>
        <button className="btn btn-primary w-full justify-start text-left" onClick={() => save({ mode: 'auto' })} disabled={m.busy}>
          <span><strong>Automatic</strong><br /><span className="text-sm font-normal">No dice: everyone gets 10 + their Initiative modifier. Tied NPCs are shuffled.</span></span>
        </button>
        <button className="btn w-full justify-start text-left" onClick={() => { setMode('manual'); setStep(0); }}>
          <span><strong>Enter rolls</strong><br /><span className="text-sm font-normal">Go down the party asking what each player rolled, then choose how NPCs go.</span></span>
        </button>
      </div>
    );
  } else if (!cur) {
    body = <p>There is no one in this encounter yet.</p>;
  } else if (cur.t === 'pc' || cur.t === 'npc') {
    const p = cur.p;
    body = (
      <RollEntry key={p.id} p={p} question={cur.t === 'pc' ? `What did ${p.creature.name} roll for Initiative?` : `What did ${p.creature.name} roll?`}
        value={entries[p.id] ?? { kind: 'roll', value: '' }} onChange={(e) => setEntries({ ...entries, [p.id]: e })}
        onEnter={() => (last ? submitManual() : setStep(step + 1))} />
    );
  } else if (cur.t === 'npc-mode') {
    const opts: [NpcInitiativeMode, string, string][] = [
      ['auto', 'Automatic for NPCs', 'No dice: each NPC gets 10 + its Initiative modifier.'],
      ['each', 'Roll for each NPC', 'Enter a roll for every NPC, one at a time.'],
      ['group', 'One roll for all NPCs', 'Roll once; each NPC adds its own modifier. Tied NPCs are shuffled.'],
    ];
    body = (
      <fieldset className="space-y-2">
        <legend className="font-semibold">NPCs ({npcs.length})</legend>
        {opts.map(([v, label, help]) => (
          <label key={v} className={`flex min-h-[44px] cursor-pointer items-start gap-2 rounded-lg border p-2 ${npcMode === v ? 'border-2 border-accent' : 'border-rule'}`}>
            <input type="radio" name="npc-mode" className="mt-1" checked={npcMode === v} onChange={() => setNpcMode(v)} />
            <span><strong>{label}</strong><br /><span className="text-sm">{help}</span></span>
          </label>
        ))}
      </fieldset>
    );
  } else {
    body = (
      <form onSubmit={(e) => { e.preventDefault(); submitManual(); }}>
        <label className="label" htmlFor="group-roll">The d20 you rolled for all NPCs</label>
        <input id="group-roll" className="field mt-1 w-28 text-center text-xl font-bold" inputMode="numeric" autoFocus value={group}
          onChange={(e) => setGroup(e.target.value.replace(/[^0-9]/g, '').slice(0, 2))} />
        <ul className="mt-2 text-sm text-ink-soft">
          {npcs.map((p) => <li key={p.id}>{p.creature.name}: modifier {signed(p.initiative_modifier)}</li>)}
        </ul>
      </form>
    );
  }
  if (mode === 'manual' && cur) {
    footer = (
      <div className="flex flex-wrap justify-between gap-2">
        <button className="btn" onClick={() => (step === 0 ? setMode(null) : setStep(step - 1))}>Back</button>
        <span className="self-center text-sm text-ink-soft">Step {step + 1} of {steps.length}</span>
        {last
          ? <button className="btn btn-primary" disabled={m.busy || (cur.t === 'group' && group === '')} onClick={submitManual}>Set turn order</button>
          : <button className="btn btn-primary" onClick={() => setStep(step + 1)}>Next</button>}
      </div>
    );
  }
  return (
    <BottomSheet open={open} onClose={close} title="Set Initiative" footer={footer}>
      {body}
      <ErrorText>{m.error}</ErrorText>
    </BottomSheet>
  );
}

function RollEntry({ p, question, value, onChange, onEnter }: {
  p: Participant; question: string; value: Entry; onChange: (e: Entry) => void; onEnter: () => void;
}) {
  const id = `roll-${p.id}`;
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); onEnter(); }}>
      <label className="block font-display text-lg font-semibold" htmlFor={id}>{question}</label>
      <div className="flex flex-wrap items-center gap-2">
        <input id={id} className="field w-28 text-center text-xl font-bold" inputMode="numeric" autoFocus value={value.value}
          onChange={(e) => onChange({ ...value, value: e.target.value.replace(/[^0-9-]/g, '').slice(0, 3) })} />
        <div role="radiogroup" aria-label="What the number is" className="flex gap-1">
          {(['roll', 'total'] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={value.kind === k}
              className={`btn ${value.kind === k ? 'btn-primary' : ''}`} onClick={() => onChange({ ...value, kind: k })}>
              {k === 'roll' ? `d20 roll (app adds ${signed(p.initiative_modifier)})` : 'Total'}
            </button>
          ))}
        </div>
      </div>
      <p className="text-sm text-ink-soft">Leave it empty to skip; they go last until you set it.</p>
    </form>
  );
}

/** The turn order, rearranged by dragging the handle (mouse or touch) or with the Move buttons. */
export function TurnOrderList({ enc, renderRow }: { enc: Encounter; renderRow: (p: Participant, handle: ReactNode) => ReactNode }) {
  const { run, error } = useMutation();
  const rows = useRef<Map<number, HTMLLIElement>>(new Map());
  const [drag, setDrag] = useState<{ id: number; to: number } | null>(null);
  const dragging = useRef<number | null>(null);
  const ids = enc.participants.map((p) => p.id);

  const save = (order: number[], moved: number) => {
    if (order.join() !== ids.join()) void run(() => put(`/api/encounters/${enc.id}/order`, { participant_ids: order, moved_id: moved }));
  };
  const moveTo = (id: number, to: number) => {
    const rest = ids.filter((x) => x !== id);
    rest.splice(to, 0, id);
    return rest;
  };
  const list = useRef<HTMLOListElement>(null);
  // Row midpoints are measured once when the drag starts, relative to the list, so the drop target depends neither
  // on the rows moving in the drag preview nor on the page scrolling under the pointer.
  const mids = useRef<Map<number, number>>(new Map());
  const measure = () => {
    const top = list.current?.getBoundingClientRect().top ?? 0;
    mids.current = new Map(ids.map((x) => {
      const r = rows.current.get(x)?.getBoundingClientRect();
      return [x, r ? r.top - top + r.height / 2 : 0];
    }));
  };
  const targetIndex = (y: number, id: number) => {
    const at = y - (list.current?.getBoundingClientRect().top ?? 0);
    return ids.filter((x) => x !== id && at > (mids.current.get(x) ?? 0)).length;
  };
  // Follow the pointer on the window, not by pointer capture: the browser can drop capture when the page scrolls
  // under a held pointer (long lists on phones).
  const onDown = (id: number) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || dragging.current !== null) return;
    e.preventDefault();
    dragging.current = id;
    measure();
    setDrag({ id, to: ids.indexOf(id) });
    const move = (ev: PointerEvent) => setDrag({ id, to: targetIndex(ev.clientY, id) });
    const stop = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      if (ev.type === 'pointerup') save(moveTo(id, targetIndex(ev.clientY, id)), id);
      dragging.current = null;
      setDrag(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const shown = drag ? moveTo(drag.id, drag.to) : ids;
  const byId = new Map(enc.participants.map((p) => [p.id, p]));
  return (
    <>
      <ol ref={list} className="space-y-2" aria-label="Initiative order">
        {shown.map((id, i) => {
          const p = byId.get(id)!;
          const handle = (
            <div className="flex items-center gap-1">
              <button type="button" className="btn btn-ghost cursor-grab touch-none px-2 text-lg" aria-label={`Drag ${p.creature.name} to a new place in the turn order`}
                onPointerDown={onDown(id)}>⠿</button>
              <div className="flex">
                <button type="button" className="btn btn-ghost px-2 text-sm" disabled={i === 0} aria-label={`Move ${p.creature.name} up`}
                  onClick={() => save(moveTo(id, i - 1), id)}>▲</button>
                <button type="button" className="btn btn-ghost px-2 text-sm" disabled={i === shown.length - 1} aria-label={`Move ${p.creature.name} down`}
                  onClick={() => save(moveTo(id, i + 1), id)}>▼</button>
              </div>
            </div>
          );
          return (
            <li key={id} ref={(el) => { if (el) rows.current.set(id, el); else rows.current.delete(id); }}
              className={drag?.id === id ? 'opacity-70 ring-2 ring-accent rounded-lg' : ''}>
              {renderRow(p, handle)}
            </li>
          );
        })}
      </ol>
      <ErrorText>{error}</ErrorText>
    </>
  );
}
