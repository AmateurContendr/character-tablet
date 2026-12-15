import { useState } from 'react';
import { del, patch, post, put, useMutation } from '@/api/client';
import { ErrorText } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';
import { COMMISSION, days, money, type CommissionMenu, type MenuOption, type MenuStep } from './api';

const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

/**
 * The DM's editor for the commission menu: the menu's name, currency, rules and rarity order; its steps; and each
 * step's options (add, edit, remove). Every change is checked and saved by the server. Orders already made keep
 * their own copy of what was chosen.
 */
export function MenuEditor({ cid, menu }: { cid: number; menu: CommissionMenu }) {
  const url = `/api/campaigns/${cid}/addons/${COMMISSION}/menu`;
  const { run, busy, error } = useMutation();
  const [addingStep, setAddingStep] = useState(false);
  return (
    <div className="space-y-3">
      <form className="grid gap-2 md:grid-cols-2" onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        void run(() => patch(url, {
          title: String(f.get('title') ?? ''), currency: String(f.get('currency') ?? 'gp'),
          rules: String(f.get('rules') ?? '').split('\n'), rarities: list(String(f.get('rarities') ?? '')),
        }));
      }}>
        <div><label className="label" htmlFor="me-title">Menu name</label>
          <input id="me-title" name="title" className="field w-full" defaultValue={menu.title} maxLength={120} /></div>
        <div><label className="label" htmlFor="me-cur">Prices in (currency abbreviation)</label>
          <input id="me-cur" name="currency" className="field w-full" defaultValue={menu.currency} maxLength={12} /></div>
        <div className="md:col-span-2"><label className="label" htmlFor="me-rules">Rules (one per line)</label>
          <textarea id="me-rules" name="rules" className="field w-full" rows={3} defaultValue={menu.rules.join('\n')} /></div>
        <div className="md:col-span-2"><label className="label" htmlFor="me-rar">Rarities, lowest first (comma separated)</label>
          <input id="me-rar" name="rarities" className="field w-full" defaultValue={menu.rarities.join(', ')} /></div>
        <div><button type="submit" className="btn" disabled={busy}>Save menu details</button></div>
      </form>
      <ErrorText>{error}</ErrorText>
      {menu.steps.map((s, i) => <StepEditor key={s.key} url={url} step={s} first={i === 0} menu={menu} />)}
      {addingStep ? (
        <StepForm onCancel={() => setAddingStep(false)} busy={busy}
          onSave={(body) => void run(() => post(`${url}/steps`, body)).then((ok) => ok && setAddingStep(false))} />
      ) : (
        <button type="button" className="btn" onClick={() => setAddingStep(true)}><Icon name="plus" size={18} /> Add a step</button>
      )}
    </div>
  );
}

type StepBody = { title: string; description: string; required: boolean; max: number };

function StepForm({ step, onSave, onCancel, busy, lockRequired }: {
  step?: MenuStep; onSave: (b: StepBody) => void; onCancel: () => void; busy: boolean; lockRequired?: boolean;
}) {
  return (
    <form className="card grid gap-2 p-3 md:grid-cols-2" aria-label={step ? `Edit step ${step.title}` : 'New step'} onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      onSave({
        title: String(f.get('title') ?? ''), description: String(f.get('description') ?? ''),
        required: lockRequired || f.get('required') === 'on', max: Number(f.get('max') || 1),
      });
    }}>
      <div><label className="label" htmlFor={`st-t-${step?.key ?? 'new'}`}>Step title</label>
        <input id={`st-t-${step?.key ?? 'new'}`} name="title" required className="field w-full" defaultValue={step?.title} maxLength={120} /></div>
      <div><label className="label" htmlFor={`st-m-${step?.key ?? 'new'}`}>Choices allowed</label>
        <input id={`st-m-${step?.key ?? 'new'}`} name="max" type="number" min={1} max={20} className="field w-full" defaultValue={step?.max ?? 1} /></div>
      <div className="md:col-span-2"><label className="label" htmlFor={`st-d-${step?.key ?? 'new'}`}>Description</label>
        <input id={`st-d-${step?.key ?? 'new'}`} name="description" className="field w-full" defaultValue={step?.description} maxLength={1000} /></div>
      {!lockRequired && (
        <label className="flex min-h-[44px] items-center gap-2"><input type="checkbox" name="required" className="h-5 w-5" defaultChecked={step?.required} /> Required</label>
      )}
      <div className="flex gap-2 md:col-span-2">
        <button type="submit" className="btn btn-primary" disabled={busy}>Save step</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function StepEditor({ url, step, first, menu }: { url: string; step: MenuStep; first: boolean; menu: CommissionMenu }) {
  const { run, busy, error } = useMutation();
  const [editing, setEditing] = useState<string | null>(null); // option id, 'new', or null
  const [editStep, setEditStep] = useState(false);
  const [q, setQ] = useState('');
  const shown = step.options.filter((o) => !q || `${o.name} ${o.group}`.toLowerCase().includes(q.toLowerCase()));
  const save = (body: Partial<MenuOption>, id?: string) => run(() => (id
    ? put(`${url}/steps/${step.key}/options/${encodeURIComponent(id)}`, body)
    : post(`${url}/steps/${step.key}/options`, body))).then((ok) => { if (ok) setEditing(null); });
  return (
    <details className="rounded-lg border border-rule p-3">
      <summary className="min-h-[44px] cursor-pointer py-2 font-display font-semibold">
        {step.title} <span className="font-sans text-sm font-normal text-ink-soft">({step.options.length} options{step.required ? ', required' : ''})</span>
      </summary>
      <div className="mt-2 space-y-2">
        {editStep ? (
          <StepForm step={step} busy={busy} lockRequired={first} onCancel={() => setEditStep(false)}
            onSave={(b) => void run(() => patch(`${url}/steps/${step.key}`, b)).then((ok) => ok && setEditStep(false))} />
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={() => setEditStep(true)}><Icon name="edit" size={18} /> Edit step</button>
            {!first && <button type="button" className="btn btn-danger" disabled={busy}
              onClick={() => { if (confirm(`Remove the step “${step.title}” and its ${step.options.length} options?`)) void run(() => del(`${url}/steps/${step.key}`)); }}>Remove step</button>}
            <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" size={18} /> Add option</button>
          </div>
        )}
        <ErrorText>{error}</ErrorText>
        {editing === 'new' && <OptionForm step={step} base={first} menu={menu} busy={busy} onSave={(b) => void save(b)} onCancel={() => setEditing(null)} />}
        {step.options.length > 8 && (
          <div><label className="label" htmlFor={`find-${step.key}`}>Find an option</label>
            <input id={`find-${step.key}`} type="search" className="field w-full" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        )}
        <ul className="divide-y divide-rule">
          {shown.map((o) => (
            <li key={o.id} className="py-2">
              {editing === o.id ? (
                <OptionForm step={step} base={first} menu={menu} option={o} busy={busy} onSave={(b) => void save(b, o.id)} onCancel={() => setEditing(null)} />
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{o.name}{o.attunement ? ' (attunement)' : ''}</p>
                    <p className="text-sm text-ink-soft">
                      {[o.group, money(o.cost, menu.currency), o.days ? days(o.days) : '', o.rarity, o.restriction].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <button type="button" className="btn" aria-label={`Edit ${o.name}`} onClick={() => setEditing(o.id)}><Icon name="edit" size={18} /> Edit</button>
                  <button type="button" className="btn btn-danger" aria-label={`Remove ${o.name}`} disabled={busy}
                    onClick={() => { if (confirm(`Remove “${o.name}” from the menu? Orders already made keep it.`)) void run(() => del(`${url}/steps/${step.key}/options/${encodeURIComponent(o.id)}`)); }}>
                    <Icon name="trash" size={18} />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

function OptionForm({ step, base, menu, option, busy, onSave, onCancel }: {
  step: MenuStep; base: boolean; menu: CommissionMenu; option?: MenuOption; busy: boolean;
  onSave: (b: Partial<MenuOption>) => void; onCancel: () => void;
}) {
  const id = `${step.key}-${option?.id ?? 'new'}`;
  const groups = [...new Set(step.options.map((o) => o.group).filter(Boolean))];
  const field = (name: keyof MenuOption, label: string, extra: Record<string, unknown> = {}, wide = false) => (
    <div className={wide ? 'md:col-span-2' : ''}>
      <label className="label" htmlFor={`${id}-${name}`}>{label}</label>
      <input id={`${id}-${name}`} name={name} className="field w-full"
        defaultValue={Array.isArray(option?.[name]) ? (option?.[name] as string[]).join(', ') : String(option?.[name] ?? '')} {...extra} />
    </div>
  );
  return (
    <form className="card grid gap-2 bg-paper-2 p-3 md:grid-cols-2" aria-label={option ? `Edit ${option.name}` : `New option in ${step.title}`} onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const s = (k: string) => String(f.get(k) ?? '');
      onSave({
        name: s('name'), group: s('group'), cost: Number(s('cost') || 0), days: Number(s('days') || 0), rarity: s('rarity'),
        details: s('details'), properties: s('properties'), effect: s('effect'), restriction: s('restriction'),
        requires_any: list(s('requires_any')), excludes: list(s('excludes')), tags: list(s('tags')), item_type: s('item_type'),
        attunement: f.get('attunement') === 'on', rarity_bonus: Number(s('rarity_bonus') || 0), rarity_cap: s('rarity_cap'),
      });
    }}>
      {field('name', 'Name', { required: true, maxLength: 120 })}
      {field('group', 'Group (heading in the list)', { list: `${id}-groups`, maxLength: 120 })}
      <datalist id={`${id}-groups`}>{groups.map((g) => <option key={g} value={g} />)}</datalist>
      {field('cost', `Cost (${menu.currency})`, { type: 'number', min: 0, step: 'any' })}
      {field('days', 'Days', { type: 'number', min: 0, step: 1 })}
      <div>
        <label className="label" htmlFor={`${id}-rarity`}>Rarity</label>
        <select id={`${id}-rarity`} name="rarity" className="field w-full" defaultValue={option?.rarity ?? ''}>
          <option value="">None</option>
          {[...new Set([...menu.rarities, ...(option?.rarity ? [option.rarity] : [])])].map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </div>
      <label className="flex min-h-[44px] items-center gap-2 self-end"><input type="checkbox" name="attunement" className="h-5 w-5" defaultChecked={option?.attunement} /> Requires attunement</label>
      {field('details', base ? 'Damage / AC' : 'Details', { maxLength: 200 })}
      {field('properties', 'Properties', { maxLength: 300 })}
      <div className="md:col-span-2">
        <label className="label" htmlFor={`${id}-effect`}>Effect</label>
        <textarea id={`${id}-effect`} name="effect" className="field w-full" rows={2} maxLength={2000} defaultValue={option?.effect} />
      </div>
      {base ? (
        <>
          {field('tags', 'Tags other steps check (comma separated, e.g. weapon, melee, metal)', {}, true)}
          {field('item_type', 'Item type in the inventory (weapon, armor, gear…)', { maxLength: 40 })}
        </>
      ) : (
        <>
          {field('restriction', 'Restriction (shown to players)', { maxLength: 200 })}
          {field('requires_any', 'Only for base items tagged (any of, comma separated)')}
          {field('excludes', 'Not for base items tagged (comma separated)')}
          {field('rarity_bonus', 'Raises rarity by', { type: 'number', min: 0, max: 10 })}
          {field('rarity_cap', 'Up to rarity', { maxLength: 40 })}
        </>
      )}
      <div className="flex gap-2 md:col-span-2">
        <button type="submit" className="btn btn-primary" disabled={busy}>{option ? 'Save option' : 'Add option'}</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
