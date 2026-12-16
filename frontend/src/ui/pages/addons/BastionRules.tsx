import { useState } from 'react';
import { del, patch, put, useMutation } from '@/api/client';
import { ErrorText, Section } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';
import { PackPicker } from '@/ui/components/PackPicker';
import { BASTION, type BastionRules } from './api';

const KIND_LABEL = { builtin: 'App-made', pack: 'From a content pack', custom: 'Your limits' } as const;

/**
 * The DM's view of the bastion rules in use: where they come from (App-made, a content pack the campaign uses, or the
 * DM's own limits), a form to set the limits, rules from a pack, and a reference of the facilities, orders and events.
 */
export function RulesPanel({ cid, rules }: { cid: number; rules: BastionRules }) {
  const url = `/api/campaigns/${cid}/addons/${BASTION}/rules`;
  const [mode, setMode] = useState<'limits' | 'pack' | 'reference' | null>(null);
  const { run, busy, error } = useMutation();
  const toggle = (m: typeof mode) => setMode(mode === m ? null : m);
  return (
    <Section title="Bastion rules" actions={
      <>
        <button type="button" className="btn" aria-expanded={mode === 'limits'} onClick={() => toggle('limits')}>Set your limits</button>
        <button type="button" className="btn" aria-expanded={mode === 'pack'} onClick={() => toggle('pack')}><Icon name="upload" size={18} /> From a content pack</button>
        <button type="button" className="btn" aria-expanded={mode === 'reference'} onClick={() => toggle('reference')}>Reference</button>
        {rules.kind === 'custom' && (
          <button type="button" className="btn" disabled={busy} onClick={() => {
            if (confirm('Go back to the default rules? Your limits are dropped; bastions and facilities are kept.')) void run(() => del(url));
          }}>Reset to defaults</button>
        )}
        <a className="btn" href={`${url}/download`} download><Icon name="download" size={18} /> Download</a>
      </>
    }>
      <p>
        <strong>{rules.name}</strong> <span className="chip">{KIND_LABEL[rules.kind]}</span>
        {rules.kind !== 'builtin' && <span className="text-ink-soft"> · {rules.source}</span>}
      </p>
      <p className="mt-1 text-sm">
        A turn every {rules.turn_days} days · prices in {rules.currency}
        {rules.starting_basic.length > 0 && <> · a new bastion starts with {rules.starting_basic.length} free basic {rules.starting_basic.length === 1 ? 'facility' : 'facilities'} ({rules.starting_basic.join(', ')})</>}
      </p>
      <p className="text-sm">Special facility slots by highest owner level: {rules.special_slots.map((s) => `level ${s.level}: ${s.slots}`).join(' · ') || 'none'}</p>
      {rules.kind === 'builtin' && <p className="text-xs text-ink-soft">App-made rules written for this app (not SRD content). A content pack that your campaign uses can supply its own, and you can set your own limits.</p>}
      <ErrorText>{error}</ErrorText>
      {mode === 'limits' && <LimitsForm url={url} rules={rules} onDone={() => setMode(null)} />}
      {mode === 'pack' && (
        <div className="mt-3 rounded-lg border border-rule p-3">
          <h3 className="mb-2 font-display font-semibold">Bastion rules in your content packs</h3>
          <p className="mb-2 text-sm text-ink-soft">A content pack this campaign uses already supplies its rules as the defaults. Use this to pick rules from another pack.</p>
          <PackPicker kind="bastion_rules" busy={busy} onPick={(pack, index) => run(() => put(`${url}/from-pack`, { pack, index })).then((r) => { if (r) setMode(null); })} />
        </div>
      )}
      {mode === 'reference' && <Reference rules={rules} />}
    </Section>
  );
}

type SizeRow = { key: string; name: string; squares: string; cost: string; days: string };
type GrowRow = { from: string; to: string; cost: string; days: string };
type SlotRow = { level: string; slots: string };
const num = (v: string) => Number(v.replace(/[^0-9.]/g, '')) || 0;

function LimitsForm({ url, rules, onDone }: { url: string; rules: BastionRules; onDone: () => void }) {
  const [turnDays, setTurnDays] = useState(String(rules.turn_days));
  const [sizes, setSizes] = useState<SizeRow[]>(() => rules.sizes.map((s) => {
    const b = rules.menu.find((m) => m.key === s.key);
    return { key: s.key, name: s.name, squares: String(s.squares), cost: b ? String(b.cost) : '', days: b ? String(b.days) : '' };
  }));
  const [grow, setGrow] = useState<GrowRow[]>(() => rules.enlarge.map((e) => ({ from: e.from, to: e.to, cost: String(e.cost), days: String(e.days) })));
  const [starting, setStarting] = useState<string[]>(() => rules.sizes.filter((s) => rules.starting_basic.includes(s.name)).map((s) => s.key));
  const [slots, setSlots] = useState<SlotRow[]>(() => rules.special_slots.map((s) => ({ level: String(s.level), slots: String(s.slots) })));
  const { run, busy, error } = useMutation();
  const set = <T extends object>(rows: T[], i: number, k: keyof T, v: string): T[] => rows.map((r, j) => (j === i ? { ...r, [k]: v } : r));
  const submit = async () => {
    const body = {
      turn_days: num(turnDays),
      sizes: sizes.map((s) => ({ key: s.key, name: s.name.trim() || s.key, squares: num(s.squares) })),
      build: sizes.filter((s) => s.cost !== '').map((s) => ({ size: s.key, cost: num(s.cost), days: num(s.days) })),
      enlarge: grow.map((g) => ({ from: g.from, to: g.to, cost: num(g.cost), days: num(g.days) })),
      starting_basic: starting,
      special_slots: slots.filter((s) => s.level !== '').map((s) => ({ level: num(s.level), slots: num(s.slots) })).sort((a, b) => a.level - b.level),
    };
    if (await run(() => patch(url, body))) onDone();
  };
  return (
    <form className="mt-3 space-y-4 rounded-lg border border-rule p-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div>
        <label className="label block" htmlFor="lim-turn">Days per bastion turn</label>
        <input id="lim-turn" className="field mt-1 w-24" inputMode="numeric" value={turnDays} onChange={(e) => setTurnDays(e.target.value.replace(/\D/g, ''))} />
      </div>
      <fieldset>
        <legend className="label">Sizes and basic facility prices ({rules.currency})</legend>
        <div className="mt-1 space-y-2">
          {sizes.map((s, i) => (
            <div key={s.key} className="grid grid-cols-2 gap-2 rounded-lg bg-paper-2 p-2 sm:grid-cols-5">
              <div className="col-span-2 sm:col-span-1">
                <label className="label block text-xs" htmlFor={`lim-name-${s.key}`}>Size name</label>
                <input id={`lim-name-${s.key}`} className="field mt-1" maxLength={60} value={s.name} onChange={(e) => setSizes(set(sizes, i, 'name', e.target.value))} />
              </div>
              <div>
                <label className="label block text-xs" htmlFor={`lim-sq-${s.key}`}>Squares</label>
                <input id={`lim-sq-${s.key}`} className="field mt-1" inputMode="numeric" value={s.squares} onChange={(e) => setSizes(set(sizes, i, 'squares', e.target.value))} />
              </div>
              <div>
                <label className="label block text-xs" htmlFor={`lim-cost-${s.key}`}>Build cost ({s.name})</label>
                <input id={`lim-cost-${s.key}`} className="field mt-1" inputMode="decimal" value={s.cost} onChange={(e) => setSizes(set(sizes, i, 'cost', e.target.value))} />
              </div>
              <div>
                <label className="label block text-xs" htmlFor={`lim-days-${s.key}`}>Build days ({s.name})</label>
                <input id={`lim-days-${s.key}`} className="field mt-1" inputMode="numeric" value={s.days} onChange={(e) => setSizes(set(sizes, i, 'days', e.target.value))} />
              </div>
              <label className="chip mt-auto min-h-[44px]">
                <input type="checkbox" checked={starting.includes(s.key)} onChange={(e) => setStarting(e.target.checked ? [...starting, s.key] : starting.filter((k) => k !== s.key))} />
                Free at start
              </label>
            </div>
          ))}
        </div>
        <p className="mt-1 text-xs text-ink-soft">Leave a build cost empty to leave that size off the purchase menu.</p>
      </fieldset>
      {grow.length > 0 && (
        <fieldset>
          <legend className="label">Enlarging a basic facility</legend>
          <div className="mt-1 space-y-2">
            {grow.map((g, i) => {
              const from = rules.sizes.find((s) => s.key === g.from)?.name ?? g.from;
              const to = rules.sizes.find((s) => s.key === g.to)?.name ?? g.to;
              return (
                <div key={`${g.from}-${g.to}`} className="flex flex-wrap items-end gap-2">
                  <span className="min-w-[8rem] font-semibold">{from} → {to}</span>
                  <div>
                    <label className="label block text-xs" htmlFor={`lim-gc-${i}`}>Cost</label>
                    <input id={`lim-gc-${i}`} className="field mt-1 w-28" inputMode="decimal" value={g.cost} onChange={(e) => setGrow(set(grow, i, 'cost', e.target.value))} />
                  </div>
                  <div>
                    <label className="label block text-xs" htmlFor={`lim-gd-${i}`}>Days</label>
                    <input id={`lim-gd-${i}`} className="field mt-1 w-24" inputMode="numeric" value={g.days} onChange={(e) => setGrow(set(grow, i, 'days', e.target.value))} />
                  </div>
                </div>
              );
            })}
          </div>
        </fieldset>
      )}
      <fieldset>
        <legend className="label">Special facility slots (by the highest owner's level)</legend>
        <ul className="mt-1 space-y-2" aria-label="Slots by level">
          {slots.map((s, i) => (
            <li key={i} className="flex flex-wrap items-end gap-2">
              <div>
                <label className="label block text-xs" htmlFor={`lim-lv-${i}`}>From level</label>
                <input id={`lim-lv-${i}`} className="field mt-1 w-20" inputMode="numeric" value={s.level} onChange={(e) => setSlots(set(slots, i, 'level', e.target.value))} />
              </div>
              <div>
                <label className="label block text-xs" htmlFor={`lim-sl-${i}`}>Slots</label>
                <input id={`lim-sl-${i}`} className="field mt-1 w-20" inputMode="numeric" value={s.slots} onChange={(e) => setSlots(set(slots, i, 'slots', e.target.value))} />
              </div>
              <button type="button" className="btn btn-ghost" aria-label={`Remove level ${s.level} row`} onClick={() => setSlots(slots.filter((_, j) => j !== i))}>✕</button>
            </li>
          ))}
        </ul>
        <button type="button" className="btn mt-2" onClick={() => setSlots([...slots, { level: '', slots: '' }])}>Add a level</button>
      </fieldset>
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={busy}>Save limits</button>
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function Reference({ rules }: { rules: BastionRules }) {
  return (
    <div className="mt-3 space-y-3">
      <div>
        <h3 className="font-display font-semibold">Orders</h3>
        <ul className="text-sm">
          {rules.orders.map((o) => <li key={o.key}><strong>{o.name}</strong>{o.whole_bastion ? ' (whole bastion)' : ''}: {o.description}</li>)}
        </ul>
      </div>
      <div>
        <h3 className="font-display font-semibold">Special facilities</h3>
        <ul className="grid gap-2 md:grid-cols-2" aria-label="Special facilities in the rules">
          {rules.special_facilities.map((f) => (
            <li key={f.name} className="rounded-lg border border-rule p-2 text-sm">
              <strong>{f.name}</strong> <span className="text-ink-soft">· level {f.level}{f.size_name && ` · ${f.size_name}`} · {f.hirelings} {f.hirelings === 1 ? 'hireling' : 'hirelings'}</span>
              {f.prerequisite && <p><span className="font-semibold">Needs: </span>{f.prerequisite}</p>}
              {f.description && <p className="whitespace-pre-line">{f.description}</p>}
              {f.options.map((o) => <p key={`${o.order}-${o.name}`}><span className="font-semibold">{rules.orders.find((x) => x.key === o.order)?.name}: {o.name}.</span> {o.text}</p>)}
            </li>
          ))}
        </ul>
      </div>
      {rules.events.rows.length > 0 && (
        <div>
          <h3 className="font-display font-semibold">Events ({rules.events.die})</h3>
          <table className="w-full text-sm">
            <thead><tr><th className="text-left">Roll</th><th className="text-left">Event</th></tr></thead>
            <tbody>
              {rules.events.rows.map((r) => (
                <tr key={r.min} className="border-t border-rule align-top">
                  <td className="pr-2 whitespace-nowrap">{r.min === r.max ? r.min : `${r.min}–${r.max}`}</td>
                  <td><strong>{r.name}</strong> {r.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
