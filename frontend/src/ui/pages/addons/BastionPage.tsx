import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, del, post, put, useMutation, useQuery } from '@/api/client';
import { ErrorText, formatCoins, Loading, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { addonBase, BASTION, type BastionFacility, type BastionHireling, type BastionInfo, type BastionView } from './api';

const STATE_LABEL = { ready: 'Ready', building: 'Being built', damaged: 'Damaged', closed: 'Closed' } as const;
const KIND_TITLE = { special: 'Special facilities', basic: 'Basic facilities' } as const;

/**
 * The Bastion add-on: special and basic facilities, hirelings and their wages, and bastion events. The SRD has no
 * Bastion rules, so all of it is the DM's own writing (User-created); the suggested wages come from the SRD Hirelings
 * table and the server adds up the wage bill.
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
      <PageHeader title={data.title} subtitle={dm ? 'Facilities, hirelings and events · User-created' : 'Facilities, hirelings and events'}
        actions={dm ? <button className="btn btn-primary" onClick={() => setEditing('new')}>New bastion</button> : undefined} />
      {data.bastions.length > 1 && (
        <nav aria-label="Bastions" className="flex flex-wrap gap-2">
          {data.bastions.map((b) => (
            <button key={b.id} className={`chip min-h-[44px] ${current?.id === b.id ? 'border-2 border-accent font-semibold' : ''}`}
              aria-current={current?.id === b.id ? 'true' : undefined} onClick={() => { setPick(b.id); setEditing(null); }}>{b.name}</button>
          ))}
        </nav>
      )}
      {dm && editing && (
        <BastionForm cid={cid} view={data} bastion={editing === 'edit' ? current ?? null : null}
          onDone={(id) => { setEditing(null); if (id) setPick(id); }} />
      )}
      {!current && !editing && (
        <Section title="No bastions yet">
          <p className="text-ink-soft">{dm ? 'Add a bastion, then its facilities, hirelings and events.' : 'The DM hasn’t shown you a bastion yet.'}</p>
        </Section>
      )}
      {current && editing !== 'edit' && <BastionDetail cid={cid} b={current} view={data} dm={dm} onEdit={() => setEditing('edit')} />}
    </div>
  );
}

function BastionDetail({ cid, b, view, dm, onEdit }: { cid: number; b: BastionInfo; view: BastionView; dm: boolean; onEdit: () => void }) {
  const { run, busy, error } = useMutation();
  const base = `/api/campaigns/${cid}/bastions/${b.id}`;
  return (
    <>
      <Section title={b.name} actions={dm ? <>
        <span className="chip">{b.visible_to_players ? 'Players see it' : 'Hidden from players'}</span>
        <button className="btn" onClick={onEdit}>Edit bastion</button>
        <button className="btn btn-ghost" disabled={busy} onClick={() => {
          if (confirm(`Delete ${b.name} with its facilities, hirelings and events?`)) void run(() => del(base));
        }}>Delete</button>
      </> : undefined}>
        <p><span className="font-semibold">Owner: </span>{b.owner_name}{b.location && <> · <span className="font-semibold">Where: </span>{b.location}</>}</p>
        {b.description && <p className="mt-1 whitespace-pre-line">{b.description}</p>}
        {dm && b.dm_notes && <p className="mt-2 rounded-lg bg-paper-2 p-2 text-sm whitespace-pre-line"><span className="font-semibold">DM notes: </span>{b.dm_notes}</p>}
        <ErrorText>{error}</ErrorText>
      </Section>
      {(['special', 'basic'] as const).map((kind) => (
        <Facilities key={kind} kind={kind} b={b} base={base} dm={dm} />
      ))}
      <Hirelings b={b} base={base} dm={dm} view={view} />
      <Events b={b} base={base} dm={dm} today={view.today ?? ''} />
    </>
  );
}

// --- Facilities ---------------------------------------------------------------------------------------------------

function Facilities({ kind, b, base, dm }: { kind: 'special' | 'basic'; b: BastionInfo; base: string; dm: boolean }) {
  const list = b.facilities.filter((f) => f.kind === kind);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  return (
    <Section title={KIND_TITLE[kind]} actions={dm && !adding ? <button className="btn" onClick={() => setAdding(true)}>Add a {kind} facility</button> : undefined}>
      {adding && <FacilityForm base={base} kind={kind} onDone={() => setAdding(false)} />}
      {list.length ? (
        <ul className="grid gap-2 md:grid-cols-2" aria-label={KIND_TITLE[kind]}>
          {list.map((f) => editing === f.id
            ? <li key={f.id} className="md:col-span-2"><FacilityForm base={base} kind={kind} facility={f} onDone={() => setEditing(null)} /></li>
            : <FacilityRow key={f.id} f={f} base={base} dm={dm} onEdit={() => setEditing(f.id)} />)}
        </ul>
      ) : !adding && <p className="text-ink-soft">None yet.</p>}
    </Section>
  );
}

function FacilityRow({ f, base, dm, onEdit }: { f: BastionFacility; base: string; dm: boolean; onEdit: () => void }) {
  const { run, busy, error } = useMutation();
  return (
    <li className="rounded-lg border border-rule p-2">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="flex-1">{f.name}{f.size && <span className="font-normal text-ink-soft"> · {f.size}</span>}</strong>
        <span className={`chip ${f.state === 'damaged' ? 'text-bad' : ''}`}>{STATE_LABEL[f.state]}</span>
        {dm && <button className="btn" onClick={onEdit} aria-label={`Edit ${f.name}`}>Edit</button>}
        {dm && <button className="btn btn-ghost" disabled={busy} aria-label={`Remove ${f.name}`} onClick={() => void run(() => del(`${base}/facilities/${f.id}`))}>✕</button>}
      </div>
      {f.current_order && <p className="text-sm"><span className="font-semibold">Order: </span>{f.current_order}</p>}
      {f.description && <p className="text-sm whitespace-pre-line">{f.description}</p>}
      {f.staff.length > 0 && <p className="text-sm text-ink-soft">Staff: {f.staff.join(', ')}</p>}
      <ErrorText>{error}</ErrorText>
    </li>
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
    name: bastion?.name ?? '', owner_id: bastion?.owner_id ?? null as number | null, location: bastion?.location ?? '',
    description: bastion?.description ?? '', dm_notes: bastion?.dm_notes ?? '', visible_to_players: bastion?.visible_to_players ?? false,
  }));
  const { run, busy, error } = useMutation();
  const submit = async () => {
    const r = await run(() => (bastion ? put(`/api/campaigns/${cid}/bastions/${bastion.id}`, f) : post<{ id: number }>(`/api/campaigns/${cid}/bastions`, f)));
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
            <label className="label block" htmlFor="bas-owner">Owner</label>
            <select id="bas-owner" className="field mt-1" value={f.owner_id ?? ''} onChange={(e) => setF({ ...f, owner_id: e.target.value ? Number(e.target.value) : null })}>
              <option value="">The party</option>
              {view.players?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label className="label block" htmlFor="bas-where">Where</label>
            <input id="bas-where" className="field mt-1" maxLength={200} value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} />
          </div>
        </div>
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
