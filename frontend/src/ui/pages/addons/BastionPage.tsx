import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, del, post, put, useMutation, useQuery } from '@/api/client';
import { ErrorText, formatCoins, Loading, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { addonBase, BASTION, type BastionFacility, type BastionHireling, type BastionInfo, type BastionRules, type BastionView } from './api';
import { RulesPanel } from './BastionRules';

const STATE_LABEL = { ready: 'Ready', building: 'Being built', damaged: 'Damaged', closed: 'Closed' } as const;
const KIND_TITLE = { special: 'Special facilities', basic: 'Basic facilities' } as const;
const fullRules = (v: BastionView) => ('menu' in v.rules ? v.rules : null);

/**
 * The Bastion add-on: bastions with one or more owners, special facilities (slots from the highest owner's level) and
 * basic facilities (a purchase menu), orders, bastion turns, hirelings and their wages, and events. The numbers come
 * from the bastion rules in use (App-made, a content pack's, or the DM's own limits); the server checks and works out
 * everything. The DM enters event rolls manually by default; the optional Dice Roller can fill the field.
 */
export default function BastionPage() {
  const params = useParams();
  const cid = Number(params.cid);
  const pid = params.pid ? Number(params.pid) : null;
  const dm = !pid;
  const url = `${addonBase(cid, pid)}/addons/${BASTION}`;
  const { data, error } = useQuery<BastionView>(url, { pollMs: dm ? undefined : 30000 });
  const [pick, setPick] = useState<number | null>(null);
  const [editing, setEditing] = useState<'new' | 'edit' | null>(null);
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  const current = data.bastions.find((b) => b.id === pick) ?? data.bastions[0];
  return (
    <div className="space-y-3">
      <PageHeader title={data.title} subtitle={`Rules: ${data.rules.name}`}
        actions={dm ? <button className="btn btn-primary" onClick={() => setEditing('new')}>New bastion</button> : undefined} />
      {data.bastions.length > 1 && (
        <nav aria-label="Bastions" className="flex flex-wrap gap-2">
          {data.bastions.map((b) => (
            <button key={b.id} className={`chip min-h-[44px] ${current?.id === b.id ? 'border-2 border-accent font-semibold' : ''}`}
              aria-current={current?.id === b.id ? 'true' : undefined} onClick={() => { setPick(b.id); setEditing(null); }}>{b.name}</button>
          ))}
        </nav>
      )}
      {dm && fullRules(data) && <RulesPanel cid={cid} rules={fullRules(data)!} />}
      {dm && editing && (
        <BastionForm cid={cid} view={data} bastion={editing === 'edit' ? current ?? null : null}
          onDone={(id) => { setEditing(null); if (id) setPick(id); }} />
      )}
      {!current && !editing && (
        <Section title="No bastions yet">
          <p className="text-ink-soft">{dm ? 'Add a bastion, then its facilities, hirelings and events.' : 'The DM hasn’t shown you a bastion yet.'}</p>
        </Section>
      )}
      {current && editing !== 'edit' && <BastionDetail cid={cid} pid={pid} b={current} view={data} dm={dm} onEdit={() => setEditing('edit')} />}
    </div>
  );
}

function BastionDetail({ cid, pid, b, view, dm, onEdit }: { cid: number; pid: number | null; b: BastionInfo; view: BastionView; dm: boolean; onEdit: () => void }) {
  const { run, busy, error } = useMutation();
  const base = `/api/campaigns/${cid}/bastions/${b.id}`;
  // Where order changes go: the DM's routes, or an owner's own player route.
  const orderBase = dm ? base : `${addonBase(cid, pid)}/bastions/${b.id}`;
  const rules = fullRules(view);
  const s = b.slots;
  const sch = b.schedule;
  return (
    <>
      <Section title={b.name} actions={dm ? <>
        <span className="chip">{b.visible_to_players ? 'Players see it' : 'Hidden from players'}</span>
        <button className="btn" onClick={onEdit}>Edit bastion</button>
        <button className="btn btn-ghost" disabled={busy} onClick={() => {
          if (confirm(`Delete ${b.name} with its facilities, hirelings and events?`)) void run(() => del(base));
        }}>Delete</button>
      </> : undefined}>
        <p>
          <span className="font-semibold">{b.owners.length > 1 ? 'Owners' : 'Owner'}: </span>
          {b.owners.length ? b.owners.map((o) => `${o.name} (level ${o.level})`).join(', ') : 'The party'}
          {b.location && <> · <span className="font-semibold">Where: </span>{b.location}</>}
        </p>
        <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="bastion-stats">
          <div className="rounded-lg bg-paper-2 p-2"><dt className="text-xs text-ink-soft">Special facilities</dt><dd className="font-semibold">{s.used} of {s.slots}</dd></div>
          <div className="rounded-lg bg-paper-2 p-2"><dt className="text-xs text-ink-soft">Bastion turn</dt><dd className="font-semibold">{sch.turn}</dd></div>
          <div className="rounded-lg bg-paper-2 p-2"><dt className="text-xs text-ink-soft">Turn length</dt><dd className="font-semibold">{sch.turn_days} days</dd></div>
          <div className="rounded-lg bg-paper-2 p-2"><dt className="text-xs text-ink-soft">Defenders</dt><dd className="font-semibold">{b.defenders}</dd></div>
        </dl>
        <p className="mt-2 text-sm text-ink-soft">
          Slots come from the highest owner’s level ({s.top_level || 'no owner'}).
          {s.next && ` Level ${s.next.level} gives ${s.next.slots}.`}
          {sch.last_turn && ` Last turn: ${sch.last_turn}.`}
          {sch.next_turn && ` Next scheduled turn: ${sch.next_turn}.`}
          {sch.due != null && (sch.due > 0 ? ` ${sch.due} ${sch.due === 1 ? 'turn is' : 'turns are'} due by the Calendar.` : ' The next turn isn’t due yet.')}
        </p>
        {b.description && <p className="mt-1 whitespace-pre-line">{b.description}</p>}
        {dm && b.dm_notes && <p className="mt-2 rounded-lg bg-paper-2 p-2 text-sm whitespace-pre-line"><span className="font-semibold">DM notes: </span>{b.dm_notes}</p>}
        <ErrorText>{error}</ErrorText>
      </Section>
      {dm && rules && <TurnForm base={base} rules={rules} cid={cid} />}
      {(['special', 'basic'] as const).map((kind) => (
        <Facilities key={kind} kind={kind} b={b} base={base} orderBase={orderBase} dm={dm} canOrder={dm || !!b.mine} view={view} />
      ))}
      <Hirelings b={b} base={base} dm={dm} view={view} />
      <Events b={b} base={base} dm={dm} today={view.today ?? ''} />
    </>
  );
}

function TurnForm({ base, rules, cid }: { base: string; rules: BastionRules; cid: number }) {
  const dice = useQuery<{ enabled: boolean }>(`/api/campaigns/${cid}/addons/dice-roller`);
  const die = /^(\d*)d(\d+)$/i.exec(rules.events.die);
  const [hold, setHold] = useState(false);
  const [roll, setRoll] = useState('');
  const [result, setResult] = useState<{ turn: number; lines: string[]; event: { name: string; text: string } | null } | null>(null);
  const { run, busy, error } = useMutation();
  const hasEvents = rules.events.rows.length > 0;
  return (
    <Section title="Take a bastion turn">
      <form className="space-y-2" onSubmit={(e) => {
        e.preventDefault();
        const body = { hold, event_roll: roll === '' ? null : Number(roll) };
        void run(() => post<NonNullable<typeof result>>(`${base}/turn`, body)).then((r) => { if (r) { setResult(r); setRoll(''); setHold(false); } });
      }}>
        <p className="text-sm">Building and orders move on by {rules.turn_days} days. Finished work goes in the event log.</p>
        <div className="flex flex-wrap items-end gap-2">
          {rules.hold_order && (
            <label className="chip min-h-[44px]"><input type="checkbox" checked={hold} onChange={(e) => setHold(e.target.checked)} /> {rules.hold_order} (whole bastion)</label>
          )}
          {hasEvents && (
            <div>
              <label className="label block" htmlFor={`turn-roll-${base}`}>Event roll ({rules.events.die})</label>
              <input id={`turn-roll-${base}`} className="field mt-1 w-24" inputMode="numeric" value={roll} onChange={(e) => setRoll(e.target.value.replace(/\D/g, ''))} />
            </div>
          )}
          {hasEvents && dice.data?.enabled && die && <button type="button" className="btn" disabled={busy} onClick={() => void run(() => post<{total: number}>(`/api/campaigns/${cid}/addons/dice-roller/roll`, { count: Number(die[1] || 1), sides: Number(die[2]) })).then(r => { if (r) setRoll(String(r.total)); })}>Roll event dice</button>}
          <button className="btn btn-primary" disabled={busy}>Take turn</button>
        </div>
        {hasEvents && <p className="text-xs text-ink-soft">Roll at the table and type the number; the app looks it up on the events table. Leave it empty for no event.</p>}
        <ErrorText>{error}</ErrorText>
      </form>
      {result && (
        <div role="status" className="mt-2 rounded-lg bg-paper-2 p-2 text-sm">
          <p className="font-semibold">Turn {result.turn} done.</p>
          <ul className="list-disc pl-5">{result.lines.map((l) => <li key={l}>{l}</li>)}</ul>
          {result.event && <p><span className="font-semibold">Event: {result.event.name}.</span> {result.event.text}</p>}
        </div>
      )}
    </Section>
  );
}

// --- Facilities ---------------------------------------------------------------------------------------------------

function Facilities({ kind, b, base, orderBase, dm, canOrder, view }: {
  kind: 'special' | 'basic'; b: BastionInfo; base: string; orderBase: string; dm: boolean; canOrder: boolean; view: BastionView;
}) {
  const list = b.facilities.filter((f) => f.kind === kind);
  const [adding, setAdding] = useState<'rules' | 'own' | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const rules = fullRules(view);
  const full = kind === 'special' && b.slots.used >= b.slots.slots;
  const title = kind === 'special' ? `${KIND_TITLE.special} (${b.slots.used} of ${b.slots.slots})` : KIND_TITLE.basic;
  return (
    <Section title={title} actions={dm && !adding ? <>
      {rules && <button className="btn btn-primary" disabled={full} onClick={() => setAdding('rules')}>{kind === 'special' ? 'Add a special facility' : 'Buy a basic facility'}</button>}
      <button className="btn" disabled={full} onClick={() => setAdding('own')}>{kind === 'special' ? 'Write your own' : 'Add without paying'}</button>
    </> : undefined}>
      {dm && full && !adding && <p className="mb-2 text-sm text-ink-soft">All special facility slots are used.{b.slots.next && ` An owner at level ${b.slots.next.level} gives ${b.slots.next.slots}.`}</p>}
      {adding === 'rules' && rules && kind === 'special' && <AddSpecial base={base} b={b} rules={rules} onDone={() => setAdding(null)} />}
      {adding === 'rules' && rules && kind === 'basic' && <BuyBasic base={base} b={b} rules={rules} view={view} onDone={() => setAdding(null)} />}
      {adding === 'own' && <FacilityForm base={base} kind={kind} onDone={() => setAdding(null)} />}
      {list.length ? (
        <ul className="grid gap-2 md:grid-cols-2" aria-label={KIND_TITLE[kind]}>
          {list.map((f) => editing === f.id
            ? <li key={f.id} className="md:col-span-2"><FacilityForm base={base} kind={kind} facility={f} onDone={() => setEditing(null)} /></li>
            : <FacilityRow key={f.id} f={f} base={base} orderBase={orderBase} dm={dm} canOrder={canOrder} view={view} onEdit={() => setEditing(f.id)} />)}
        </ul>
      ) : !adding && <p className="text-ink-soft">None yet.</p>}
    </Section>
  );
}

function FacilityRow({ f, base, orderBase, dm, canOrder, view, onEdit }: {
  f: BastionFacility; base: string; orderBase: string; dm: boolean; canOrder: boolean; view: BastionView; onEdit: () => void;
}) {
  const { run, busy, error } = useMutation();
  const [ordering, setOrdering] = useState(false);
  const [growing, setGrowing] = useState(false);
  return (
    <li className="rounded-lg border border-rule p-2">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="flex-1">{f.name}{f.size && <span className="font-normal text-ink-soft"> · {f.size}</span>}</strong>
        {f.free && <span className="chip">Free at start</span>}
        <span className={`chip ${f.state === 'damaged' ? 'text-bad' : ''}`}>{STATE_LABEL[f.state]}{f.state === 'building' && f.build_days_left > 0 && `: ${f.build_days_left} days`}</span>
        {dm && <button className="btn" onClick={onEdit} aria-label={`Edit ${f.name}`}>Edit</button>}
        {dm && <button className="btn btn-ghost" disabled={busy} aria-label={`Remove ${f.name}`} onClick={() => void run(() => del(`${base}/facilities/${f.id}`))}>✕</button>}
      </div>
      {f.enlarging_to && <p className="text-sm">Growing to {f.enlarging_to}.</p>}
      {f.current_order && <p className="text-sm"><span className="font-semibold">Order: </span>{f.current_order}{f.order_days_left > 0 && ` · ${f.order_days_left} days left`}</p>}
      {f.description && <p className="text-sm whitespace-pre-line">{f.description}</p>}
      {f.staff.length > 0 && <p className="text-sm text-ink-soft">Staff: {f.staff.join(', ')}</p>}
      <div className="mt-1 flex flex-wrap gap-2">
        {canOrder && f.orders.length > 0 && f.state === 'ready' && (
          <button className="btn" aria-expanded={ordering} onClick={() => setOrdering(!ordering)}>{f.order_key ? 'Change order' : 'Give an order'}<span className="sr-only"> to {f.name}</span></button>
        )}
        {canOrder && f.order_key && (
          <button className="btn btn-ghost" disabled={busy} onClick={() => void run(() => put(`${orderBase}/facilities/${f.id}/order`, { order_key: '' }))}>Cancel order<span className="sr-only"> of {f.name}</span></button>
        )}
        {dm && f.enlarge && f.state === 'ready' && (
          <button className="btn" aria-expanded={growing} onClick={() => setGrowing(!growing)}>Enlarge<span className="sr-only"> {f.name}</span></button>
        )}
      </div>
      {ordering && <OrderForm f={f} url={`${orderBase}/facilities/${f.id}/order`} onDone={() => setOrdering(false)} />}
      {growing && f.enlarge && <EnlargeForm f={f} base={base} view={view} onDone={() => setGrowing(false)} />}
      <ErrorText>{error}</ErrorText>
    </li>
  );
}

function OrderForm({ f, url, onDone }: { f: BastionFacility; url: string; onDone: () => void }) {
  const [key, setKey] = useState(f.order_key || f.orders[0]?.key || '');
  const order = f.orders.find((o) => o.key === key);
  const [option, setOption] = useState(f.order_option || order?.options[0]?.name || '');
  const [note, setNote] = useState('');
  const { run, busy, error } = useMutation();
  const chosen = order?.options.find((o) => o.name === option);
  return (
    <form className="mt-2 space-y-2 rounded-lg bg-paper-2 p-2" onSubmit={(e) => {
      e.preventDefault();
      void run(() => put(url, { order_key: key, option, note })).then((r) => { if (r) onDone(); });
    }}>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label className="label block" htmlFor={`ord-${f.id}`}>Order</label>
          <select id={`ord-${f.id}`} className="field mt-1" value={key} onChange={(e) => {
            setKey(e.target.value); setOption(f.orders.find((o) => o.key === e.target.value)?.options[0]?.name ?? '');
          }}>
            {f.orders.map((o) => <option key={o.key} value={o.key}>{o.name}</option>)}
          </select>
        </div>
        {order && order.options.length > 0 && (
          <div>
            <label className="label block" htmlFor={`opt-${f.id}`}>Option</label>
            <select id={`opt-${f.id}`} className="field mt-1" value={option} onChange={(e) => setOption(e.target.value)}>
              {order.options.map((o) => <option key={o.name} value={o.name}>{o.name}</option>)}
            </select>
          </div>
        )}
      </div>
      {order && <p className="text-sm text-ink-soft">{order.description}</p>}
      {chosen && <p className="text-sm">{chosen.text}{chosen.days > 0 && ` Takes ${chosen.days} days.`}{chosen.cost > 0 && ` Costs ${chosen.cost}.`}{chosen.min_level > 0 && ` Owner level ${chosen.min_level}+.`}</p>}
      <div>
        <label className="label block" htmlFor={`ordnote-${f.id}`}>Details (optional)</label>
        <input id={`ordnote-${f.id}`} className="field mt-1" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={busy || !key}>Give order</button>
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function PayFrom({ id, view, value, onChange }: { id: string; view: BastionView; value: number | null; onChange: (v: number | null) => void }) {
  return (
    <div>
      <label className="label block" htmlFor={id}>Who pays</label>
      <select id={id} className="field mt-1" value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
        <option value="">Party fund</option>
        {view.players?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </div>
  );
}

function EnlargeForm({ f, base, view, onDone }: { f: BastionFacility; base: string; view: BastionView; onDone: () => void }) {
  const [payFrom, setPayFrom] = useState<number | null>(null);
  const { run, busy, error } = useMutation();
  const g = f.enlarge!;
  return (
    <form className="mt-2 space-y-2 rounded-lg bg-paper-2 p-2" onSubmit={(e) => {
      e.preventDefault();
      void run(() => post(`${base}/facilities/${f.id}/enlarge`, { pay_from: payFrom })).then((r) => { if (r) onDone(); });
    }}>
      <p className="text-sm">Enlarge to <strong>{g.to_name}</strong> for <strong>{g.price}</strong>{g.days > 0 && `, ${g.days} days of work`}.{g.text && ` ${g.text}`}</p>
      <PayFrom id={`grow-pay-${f.id}`} view={view} value={payFrom} onChange={setPayFrom} />
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={busy}>Pay and enlarge</button>
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function AddSpecial({ base, b, rules, onDone }: { base: string; b: BastionInfo; rules: BastionRules; onDone: () => void }) {
  const have = new Set(b.facilities.map((f) => f.catalog.toLowerCase()));
  const [q, setQ] = useState('');
  const { run, busy, error } = useMutation();
  const rows = rules.special_facilities.filter((f) => f.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="mb-3 space-y-2 rounded-lg border border-rule p-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1">
          <label className="label block" htmlFor={`sp-q-${b.id}`}>Find a special facility</label>
          <input id={`sp-q-${b.id}`} className="field mt-1" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <button type="button" className="btn" onClick={onDone}>Close</button>
      </div>
      <ErrorText>{error}</ErrorText>
      <ul className="grid gap-2 md:grid-cols-2" aria-label="Special facilities you can add">
        {rows.map((f) => {
          const why = b.slots.top_level < f.level ? `Needs an owner of level ${f.level}` : have.has(f.name.toLowerCase()) && !f.repeatable ? 'Already built' : '';
          return (
            <li key={f.name} className="rounded-lg border border-rule p-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="flex-1">{f.name}</strong>
                <span className="text-ink-soft">Level {f.level}{f.size_name && ` · ${f.size_name}`}</span>
                <button type="button" className="btn" disabled={busy || !!why} onClick={() => void run(() => post(`${base}/specials`, { name: f.name })).then((r) => { if (r) onDone(); })}>
                  Add<span className="sr-only"> {f.name}</span>
                </button>
              </div>
              {why && <p className="text-ink-soft">{why}.</p>}
              {f.prerequisite && <p><span className="font-semibold">Needs: </span>{f.prerequisite}</p>}
              {f.description && <p>{f.description}</p>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function BuyBasic({ base, b, rules, view, onDone }: { base: string; b: BastionInfo; rules: BastionRules; view: BastionView; onDone: () => void }) {
  const [name, setName] = useState(rules.basic_facilities[0]?.name ?? '');
  const [size, setSize] = useState(b.free_left[0]?.key ?? rules.menu[0]?.key ?? '');
  const [payFrom, setPayFrom] = useState<number | null>(null);
  const canFree = b.free_left.some((x) => x.key === size);
  const [free, setFree] = useState(canFree);
  const { run, busy, error } = useMutation();
  const row = rules.menu.find((m) => m.key === size);
  const isFree = free && canFree;
  return (
    <form className="mb-3 space-y-2 rounded-lg border border-rule p-2" onSubmit={(e) => {
      e.preventDefault();
      void run(() => post(`${base}/buy`, { name, size_key: size, pay_from: payFrom, free: isFree })).then((r) => { if (r) onDone(); });
    }}>
      <table className="w-full text-sm" aria-label="Basic facility prices">
        <thead><tr><th className="text-left">Size</th><th className="text-left">Squares</th><th className="text-left">Cost</th><th className="text-left">Time</th></tr></thead>
        <tbody>
          {rules.menu.map((m) => (
            <tr key={m.key} className="border-t border-rule"><td>{m.name}</td><td>{m.squares || '—'}</td><td>{m.price}</td><td>{m.days} days</td></tr>
          ))}
        </tbody>
      </table>
      <div className="grid gap-2 sm:grid-cols-3">
        <div>
          <label className="label block" htmlFor={`buy-name-${b.id}`}>Facility</label>
          <input id={`buy-name-${b.id}`} className="field mt-1" list={`buy-list-${b.id}`} required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
          <datalist id={`buy-list-${b.id}`}>{rules.basic_facilities.map((x) => <option key={x.name} value={x.name} />)}</datalist>
        </div>
        <div>
          <label className="label block" htmlFor={`buy-size-${b.id}`}>Size</label>
          <select id={`buy-size-${b.id}`} className="field mt-1" value={size} onChange={(e) => { setSize(e.target.value); setFree(b.free_left.some((x) => x.key === e.target.value)); }}>
            {rules.sizes.filter((s) => rules.menu.some((m) => m.key === s.key) || b.free_left.some((x) => x.key === s.key)).map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
          </select>
        </div>
        {!isFree && <PayFrom id={`buy-pay-${b.id}`} view={view} value={payFrom} onChange={setPayFrom} />}
      </div>
      {canFree && <label className="chip min-h-[44px]"><input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} /> Free starting facility</label>}
      <p className="font-semibold" data-testid="buy-total">{isFree ? 'Free, ready now' : row ? `${row.price} · ready in ${row.days} days` : 'No price for this size'}</p>
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={busy || (!isFree && !row)}>{isFree ? 'Add facility' : 'Buy facility'}</button>
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function FacilityForm({ base, kind, facility, onDone }: { base: string; kind: 'special' | 'basic'; facility?: BastionFacility; onDone: () => void }) {
  const [f, setF] = useState(() => ({
    kind, name: facility?.name ?? '', size: facility?.size ?? '', description: facility?.description ?? '',
    current_order: facility?.current_order ?? '', state: facility?.state ?? 'ready',
  }));
  const { run, busy, error } = useMutation();
  const id = `fac-${kind}-${facility?.id ?? 'new'}`;
  const submit = async () => {
    const r = await run(() => (facility ? put(`${base}/facilities/${facility.id}`, f) : post(`${base}/facilities`, f)));
    if (r) onDone();
  };
  return (
    <form className="mb-3 space-y-2 rounded-lg border border-rule p-2" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label className="label block" htmlFor={`${id}-name`}>Facility name</label>
          <input id={`${id}-name`} className="field mt-1" required maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </div>
        <div>
          <label className="label block" htmlFor={`${id}-size`}>Size</label>
          <input id={`${id}-size`} className="field mt-1" maxLength={80} value={f.size} onChange={(e) => setF({ ...f, size: e.target.value })} />
        </div>
        <div className="sm:col-span-2">
          <label className="label block" htmlFor={`${id}-order`}>Current order</label>
          <input id={`${id}-order`} className="field mt-1" maxLength={300} value={f.current_order} onChange={(e) => setF({ ...f, current_order: e.target.value })} />
        </div>
        <div>
          <label className="label block" htmlFor={`${id}-state`}>State</label>
          <select id={`${id}-state`} className="field mt-1" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value as BastionFacility['state'] })}>
            {Object.entries(STATE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
      </div>
      <div>
        <label className="label block" htmlFor={`${id}-desc`}>What it does</label>
        <textarea id={`${id}-desc`} className="field mt-1" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={busy}>{facility ? 'Save facility' : 'Add facility'}</button>
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

// --- Hirelings ----------------------------------------------------------------------------------------------------

function Hirelings({ b, base, dm, view }: { b: BastionInfo; base: string; dm: boolean; view: BastionView }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  return (
    <Section title="Hirelings" actions={dm && !adding ? <button className="btn" onClick={() => setAdding(true)}>Add a hireling</button> : undefined}>
      {adding && <HirelingForm base={base} b={b} view={view} onDone={() => setAdding(false)} />}
      {b.hirelings.length ? (
        <>
          <ul className="space-y-2" aria-label="Hirelings">
            {b.hirelings.map((h) => editing === h.id
              ? <li key={h.id}><HirelingForm base={base} b={b} view={view} hireling={h} onDone={() => setEditing(null)} /></li>
              : <HirelingRow key={h.id} h={h} base={base} dm={dm} onEdit={() => setEditing(h.id)} />)}
          </ul>
          <p className="mt-2 font-semibold" data-testid="wage-bill">Wages: {formatCoins(b.wages_per_day)} per day</p>
          {dm && <WageCalc base={base} />}
        </>
      ) : !adding && <p className="text-ink-soft">No hirelings yet.</p>}
    </Section>
  );
}

function HirelingRow({ h, base, dm, onEdit }: { h: BastionHireling; base: string; dm: boolean; onEdit: () => void }) {
  const { run, busy, error } = useMutation();
  return (
    <li className="rounded-lg border border-rule p-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <strong>{h.name}</strong>{h.specialty && <span className="text-ink-soft"> · {h.specialty}</span>}
          <p className="text-sm">{h.wage_cp ? `${formatCoins(h.wage)} per day` : 'Unpaid'}{h.facility_name && ` · works in the ${h.facility_name}`}</p>
        </div>
        {dm && <button className="btn" onClick={onEdit} aria-label={`Edit ${h.name}`}>Edit</button>}
        {dm && <button className="btn btn-ghost" disabled={busy} aria-label={`Dismiss ${h.name}`} onClick={() => void run(() => del(`${base}/hirelings/${h.id}`))}>✕</button>}
      </div>
      {dm && h.notes && <p className="text-sm whitespace-pre-line text-ink-soft">{h.notes}</p>}
      <ErrorText>{error}</ErrorText>
    </li>
  );
}

function HirelingForm({ base, b, view, hireling, onDone }: { base: string; b: BastionInfo; view: BastionView; hireling?: BastionHireling; onDone: () => void }) {
  const [f, setF] = useState(() => ({
    name: hireling?.name ?? '', specialty: hireling?.specialty ?? '', amount: hireling ? String(hireling.wage_cp) : '', currency: hireling ? 'cp' : 'gp',
    facility_id: hireling?.facility_id ?? null as number | null, notes: hireling?.notes ?? '',
  }));
  const { run, busy, error } = useMutation();
  const id = `hire-${hireling?.id ?? 'new'}`;
  const submit = async () => {
    const body = { name: f.name, specialty: f.specialty, facility_id: f.facility_id, notes: f.notes, wage: { amount: Number(f.amount) || 0, currency: f.currency } };
    const r = await run(() => (hireling ? put(`${base}/hirelings/${hireling.id}`, body) : post(`${base}/hirelings`, body)));
    if (r) onDone();
  };
  return (
    <form className="mb-3 space-y-2 rounded-lg border border-rule p-2" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label className="label block" htmlFor={`${id}-name`}>Hireling name</label>
          <input id={`${id}-name`} className="field mt-1" required maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </div>
        <div>
          <label className="label block" htmlFor={`${id}-spec`}>Specialty</label>
          <input id={`${id}-spec`} className="field mt-1" maxLength={200} value={f.specialty} onChange={(e) => setF({ ...f, specialty: e.target.value })} />
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label className="label block" htmlFor={`${id}-wage`}>Wage per day</label>
          <input id={`${id}-wage`} className="field mt-1 w-28" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^0-9.]/g, '') })} />
        </div>
        <div>
          <label className="label block" htmlFor={`${id}-cur`}>Coin</label>
          <select id={`${id}-cur`} className="field mt-1 w-auto" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>
            {['pp', 'gp', 'ep', 'sp', 'cp'].map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        {view.suggested_wages?.map((w) => (
          <button key={w.service} type="button" className="btn" onClick={() => setF({ ...f, amount: String(w.cost_cp), currency: 'cp' })}>
            {w.service}: {formatCoins(w.coins)}
          </button>
        ))}
      </div>
      {view.suggested_wages && <p className="text-xs text-ink-soft">SRD 5.2.1 › Equipment › Hirelings: the pay shown is a minimum; some expert hirelings require more.</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label className="label block" htmlFor={`${id}-fac`}>Works in</label>
          <select id={`${id}-fac`} className="field mt-1" value={f.facility_id ?? ''} onChange={(e) => setF({ ...f, facility_id: e.target.value ? Number(e.target.value) : null })}>
            <option value="">Anywhere</option>
            {b.facilities.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label block" htmlFor={`${id}-notes`}>DM notes</label>
          <input id={`${id}-notes`} className="field mt-1" maxLength={4000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </div>
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={busy}>{hireling ? 'Save hireling' : 'Add hireling'}</button>
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function WageCalc({ base }: { base: string }) {
  const [days, setDays] = useState('7');
  const [total, setTotal] = useState<string>('');
  const { run, busy, error } = useMutation();
  const n = Number(days);
  return (
    <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(e) => {
      e.preventDefault();
      void run(() => api<{ days: number; total: Record<string, number> }>(`${base}/wages?days=${n}`)).then((r) => r && setTotal(`${formatCoins(r.total)} for ${r.days} ${r.days === 1 ? 'day' : 'days'}`));
    }}>
      <div>
        <label className="label block" htmlFor="wage-days">Wages for how many days?</label>
        <input id="wage-days" className="field mt-1 w-24" inputMode="numeric" value={days} onChange={(e) => { setDays(e.target.value.replace(/\D/g, '')); setTotal(''); }} />
      </div>
      <button className="btn" disabled={busy || !(n >= 1)}>Work out wages</button>
      {total && <p role="status" className="font-semibold">{total}</p>}
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

// --- Events -------------------------------------------------------------------------------------------------------

function Events({ b, base, dm, today }: { b: BastionInfo; base: string; dm: boolean; today: string }) {
  const [f, setF] = useState({ title: '', when: '', text: '', secret: false });
  const add = useMutation();
  const remove = useMutation();
  return (
    <Section title="Bastion events">
      {dm && (
        <form className="mb-3 space-y-2" onSubmit={(e) => {
          e.preventDefault();
          void add.run(() => post(`${base}/events`, f)).then((r) => r && setF({ title: '', when: '', text: '', secret: false }));
        }}>
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="label block" htmlFor={`ev-title-${b.id}`}>What happened</label>
              <input id={`ev-title-${b.id}`} className="field mt-1" required maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
            </div>
            <div>
              <label className="label block" htmlFor={`ev-when-${b.id}`}>When</label>
              <input id={`ev-when-${b.id}`} className="field mt-1" maxLength={120} placeholder={today || 'e.g. Day 3'} value={f.when} onChange={(e) => setF({ ...f, when: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="label block" htmlFor={`ev-text-${b.id}`}>Details</label>
            <textarea id={`ev-text-${b.id}`} className="field mt-1" rows={2} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="chip min-h-[44px]"><input type="checkbox" checked={f.secret} onChange={(e) => setF({ ...f, secret: e.target.checked })} /> Secret (DM only)</label>
            <button className="btn btn-primary" disabled={add.busy}>Log event</button>
          </div>
          {today && <p className="text-xs text-ink-soft">Left blank, “When” is today on the Calendar: {today}.</p>}
          <ErrorText>{add.error}</ErrorText>
        </form>
      )}
      {b.events.length ? (
        <ol className="space-y-2" aria-label="Bastion events">
          {b.events.map((e) => (
            <li key={e.id} className="rounded-lg border border-rule p-2">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="flex-1">{e.title}</strong>
                {e.when && <span className="text-sm text-ink-soft">{e.when}</span>}
                {e.secret && <span className="chip">Secret</span>}
                {dm && <button className="btn btn-ghost" disabled={remove.busy} aria-label={`Delete event ${e.title}`} onClick={() => void remove.run(() => del(`${base}/events/${e.id}`))}>✕</button>}
              </div>
              {e.text && <p className="text-sm whitespace-pre-line">{e.text}</p>}
            </li>
          ))}
        </ol>
      ) : <p className="text-ink-soft">Nothing has happened yet.</p>}
      <ErrorText>{remove.error}</ErrorText>
    </Section>
  );
}

// --- Bastion form -------------------------------------------------------------------------------------------------

function BastionForm({ cid, view, bastion, onDone }: { cid: number; view: BastionView; bastion: BastionInfo | null; onDone: (id?: number) => void }) {
  const [f, setF] = useState(() => ({
    name: bastion?.name ?? '', owner_ids: bastion?.owner_ids ?? [] as number[], defenders: String(bastion?.defenders ?? 0), location: bastion?.location ?? '',
    description: bastion?.description ?? '', dm_notes: bastion?.dm_notes ?? '', visible_to_players: bastion?.visible_to_players ?? false,
  }));
  const { run, busy, error } = useMutation();
  const submit = async () => {
    const body = { ...f, defenders: Number(f.defenders) || 0 };
    const r = await run(() => (bastion ? put(`/api/campaigns/${cid}/bastions/${bastion.id}`, body) : post<{ id: number }>(`/api/campaigns/${cid}/bastions`, body)));
    if (r) onDone(bastion ? bastion.id : (r as { id: number }).id);
  };
  return (
    <Section title={bastion ? `Edit ${bastion.name}` : 'New bastion'}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="label block" htmlFor="bas-name">Bastion name</label>
            <input id="bas-name" className="field mt-1" required maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </div>
          <div>
            <label className="label block" htmlFor="bas-def">Defenders</label>
            <input id="bas-def" className="field mt-1" inputMode="numeric" value={f.defenders} onChange={(e) => setF({ ...f, defenders: e.target.value.replace(/\D/g, '') })} />
          </div>
          <div>
            <label className="label block" htmlFor="bas-where">Where</label>
            <input id="bas-where" className="field mt-1" maxLength={200} value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} />
          </div>
        </div>
        <fieldset>
          <legend className="label">Owners (none: the party)</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {view.players?.map((p) => (
              <label key={p.id} className="chip min-h-[44px]">
                <input type="checkbox" checked={f.owner_ids.includes(p.id)}
                  onChange={(e) => setF({ ...f, owner_ids: e.target.checked ? [...f.owner_ids, p.id] : f.owner_ids.filter((x) => x !== p.id) })} />
                {p.name} (level {p.level})
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-ink-soft">The highest-level owner sets how many special facilities the bastion can have.</p>
        </fieldset>
        <div>
          <label className="label block" htmlFor="bas-desc">Description</label>
          <textarea id="bas-desc" className="field mt-1" rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </div>
        <div>
          <label className="label block" htmlFor="bas-notes">DM notes (players never see these)</label>
          <textarea id="bas-notes" className="field mt-1" rows={2} value={f.dm_notes} onChange={(e) => setF({ ...f, dm_notes: e.target.value })} />
        </div>
        <label className="chip min-h-[44px]"><input type="checkbox" checked={f.visible_to_players} onChange={(e) => setF({ ...f, visible_to_players: e.target.checked })} /> Players can see this bastion</label>
        <ErrorText>{error}</ErrorText>
        <div className="flex gap-2">
          <button className="btn btn-primary" disabled={busy}>{bastion ? 'Save bastion' : 'Create bastion'}</button>
          <button type="button" className="btn" onClick={() => onDone()}>Cancel</button>
        </div>
      </form>
    </Section>
  );
}
