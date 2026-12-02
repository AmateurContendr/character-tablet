import { useState } from 'react';
import { newId } from '@/model/clock';
import { customRef, type CustomDef } from '@/model/custom';
import { removeIn, set, setIn, type CurrencyRow, type InventoryEntry } from '@/model/sheet';
import { resolveItem } from '@/rules/compute';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { CustomEntryEditor, emptyCustom } from '@/ui/components/CustomEntryEditor';
import { Markdown } from '@/ui/components/Markdown';
import { StatButton } from '@/ui/components/OverrideEditor';
import { PageHeader } from '@/ui/components/PageHeader';
import { useChar } from '@/ui/hooks/CharacterContext';
import { useMagicItems } from '@/ui/hooks/data';

const nextOrder = (inv: Record<string, InventoryEntry>) => Object.values(inv).reduce((m, i) => Math.max(m, i.order), 0) + 1;

function AddItems({ onClose }: { onClose: () => void }) {
  const { sheet, data, update } = useChar();
  const [tab, setTab] = useState<'gear' | 'magic'>('gear');
  const [q, setQ] = useState('');
  const magic = useMagicItems(tab === 'magic');
  const [added, setAdded] = useState<string[]>([]);
  const match = (n: string) => n.toLowerCase().includes(q.toLowerCase());

  const add = (ref: string, name: string) => {
    const id = newId();
    const entry: InventoryEntry = { id, ref, name, qty: 1, equipped: false, attuned: false, order: nextOrder(sheet.inventory) };
    void update([setIn('inventory', id, entry)]);
    setAdded((a) => [...a, ref]);
  };

  const gear = data.items.filter((i) => match(i.name));
  const magicList = (magic ?? []).filter((m) => match(m.name));

  return (
    <BottomSheet open onClose={onClose} wide title="Add SRD items" footer={<button className="btn btn-primary" onClick={onClose}>Done</button>}>
      <div role="tablist" className="mb-2 grid grid-cols-2 gap-2">
        <button role="tab" aria-selected={tab === 'gear'} className={`btn ${tab === 'gear' ? 'btn-primary' : ''}`} onClick={() => setTab('gear')}>Equipment</button>
        <button role="tab" aria-selected={tab === 'magic'} className={`btn ${tab === 'magic' ? 'btn-primary' : ''}`} onClick={() => setTab('magic')}>Magic items</button>
      </div>
      <input className="field" placeholder="Search" aria-label="Search items" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="mt-2 divide-y divide-rule">
        {tab === 'gear' && gear.slice(0, 150).map((i) => (
          <li key={i.key} className="flex items-center gap-2 py-1.5">
            <span className="flex-1"><span className="font-semibold">{i.name}</span> <span className="text-sm text-ink-soft">{i.category} · {i.weight} lb · {i.costGp} GP</span></span>
            <button className="btn" onClick={() => add(`srd:${i.key}`, i.name)} aria-label={`Add ${i.name}`}>{added.includes(`srd:${i.key}`) ? 'Add another' : 'Add'}</button>
          </li>
        ))}
        {tab === 'magic' && !magic && <li role="status" className="py-2">Loading magic items…</li>}
        {tab === 'magic' && magicList.slice(0, 150).map((m) => (
          <li key={m.key} className="flex items-center gap-2 py-1.5">
            <span className="flex-1"><span className="font-semibold">{m.name}</span> <span className="text-sm text-ink-soft">{m.rarity?.name ?? ''}{m.requires_attunement ? ' · attunement' : ''}</span></span>
            <button className="btn" onClick={() => add(`magic:${m.key}`, m.name)} aria-label={`Add ${m.name}`}>{added.includes(`magic:${m.key}`) ? 'Add another' : 'Add'}</button>
          </li>
        ))}
        {((tab === 'gear' && gear.length > 150) || (tab === 'magic' && magicList.length > 150)) && <li className="py-2 text-sm text-ink-soft">Showing the first 150. Refine the search.</li>}
      </ul>
    </BottomSheet>
  );
}

function ItemDetail({ entry, onClose, onEditCustom }: { entry: InventoryEntry; onClose: () => void; onEditCustom: (d: CustomDef) => void }) {
  const { sheet, data, update } = useChar();
  const r = resolveItem(entry, sheet, data);
  const [notes, setNotes] = useState(entry.notes ?? '');
  const [weight, setWeight] = useState(entry.weight === undefined || entry.weight === null ? '' : String(entry.weight));
  const save = (patch: Partial<InventoryEntry>) => update([setIn('inventory', entry.id, { ...entry, ...patch })]);
  const custom = entry.ref.startsWith('custom:') ? sheet.custom[entry.ref.slice(7)] : undefined;
  return (
    <BottomSheet open onClose={onClose} wide title={<span>{r.name} {r.custom && <span className="tag-custom">User-created</span>}</span>}
      footer={<>
        <button className="btn btn-danger mr-auto" onClick={async () => { await update([removeIn('inventory', entry.id)]); onClose(); }}>Remove</button>
        {custom && <button className="btn" onClick={() => onEditCustom(custom)}>Edit custom item</button>}
        <button className="btn btn-primary" onClick={async () => {
          const w = Number.parseFloat(weight);
          await save({ notes, weight: weight === '' || !Number.isFinite(w) ? null : w });
          onClose();
        }}>Save</button>
      </>}>
      <p className="text-ink-soft">{r.category}{r.rarity ? ` · ${r.rarity}` : ''}{r.requiresAttunement ? ' · Requires attunement' : ''} · {r.weight} lb each</p>
      {r.weapon && <p className="mt-1 text-sm">{r.weapon.damageDice} {r.weapon.damageType}{r.weapon.range ? ` · ${r.weapon.range} ft` : ''}{r.weapon.properties.length ? ` · ${r.weapon.properties.join(', ')}` : ''}{r.weapon.mastery ? ` · Mastery: ${r.weapon.mastery}` : ''}</p>}
      {r.armor && <p className="mt-1 text-sm">{r.armor.category === 'shield' ? `Shield +${r.armor.base}` : `AC ${r.armor.base}${r.armor.addDex ? ` + Dex${r.armor.dexCap !== null ? ` (max ${r.armor.dexCap})` : ''}` : ''}`}{r.armor.strengthRequired ? ` · Str ${r.armor.strengthRequired}` : ''}{r.armor.stealthDisadvantage ? ' · Stealth Disadvantage' : ''}</p>}
      {r.desc ? <Markdown text={r.desc} className="prose-srd mt-2" /> : null}
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label><span className="label">Weight per item (blank = default)</span><input className="field" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} /></label>
        <label className="sm:col-span-2"><span className="label">Notes</span><textarea className="field" value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      </div>
    </BottomSheet>
  );
}

function Currency() {
  const { sheet, update } = useChar();
  const [label, setLabel] = useState('');
  const save = (rows: CurrencyRow[]) => void update([set('currency', rows)]);
  return (
    <section className="card p-3" aria-labelledby="cur-h">
      <h2 id="cur-h" className="font-display mb-2 text-lg font-semibold">Coins and valuables</h2>
      <ul className="space-y-2">
        {sheet.currency.map((row) => (
          <li key={row.id} className="flex items-center gap-2">
            <span className="w-20 font-semibold">{row.label}</span>
            <button className="btn w-11" aria-label={`Subtract 1 ${row.label}`} onClick={() => save(sheet.currency.map((r) => (r.id === row.id ? { ...r, amount: Math.max(0, r.amount - 1) } : r)))}>−</button>
            <input className="field w-28 text-center" inputMode="numeric" aria-label={`${row.label} amount`} defaultValue={row.amount} key={`${row.id}:${row.amount}`}
              onBlur={(e) => { const n = Number.parseFloat(e.target.value); if (Number.isFinite(n) && n !== row.amount) save(sheet.currency.map((r) => (r.id === row.id ? { ...r, amount: n } : r))); }} />
            <button className="btn w-11" aria-label={`Add 1 ${row.label}`} onClick={() => save(sheet.currency.map((r) => (r.id === row.id ? { ...r, amount: r.amount + 1 } : r)))}>+</button>
            {row.id !== 'gp' && <button className="btn btn-ghost text-bad" aria-label={`Remove ${row.label}`} onClick={() => save(sheet.currency.filter((r) => r.id !== row.id))}>✕</button>}
          </li>
        ))}
      </ul>
      <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (label.trim()) { save([...sheet.currency, { id: newId(), label: label.trim(), amount: 0 }]); setLabel(''); } }}>
        <input className="field" placeholder="Add a coin or valuable (e.g. SP, gems)" aria-label="New currency label" value={label} onChange={(e) => setLabel(e.target.value)} />
        <button className="btn">Add</button>
      </form>
    </section>
  );
}

export default function GearPage() {
  const { sheet, data, computed: c, update } = useChar();
  const [adding, setAdding] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
  const [editing, setEditing] = useState<CustomDef | null>(null);
  const items = Object.values(sheet.inventory).sort((a, b) => a.order - b.order);
  const attuned = items.filter((i) => i.attuned).length;
  const save = (e: InventoryEntry, patch: Partial<InventoryEntry>) => void update([setIn('inventory', e.id, { ...e, ...patch })]);
  const detailEntry = detail ? sheet.inventory[detail] : undefined;

  const saveCustom = async (d: CustomDef) => {
    const isNew = !sheet.custom[d.id];
    const changes = [setIn('custom', d.id, d)];
    if (isNew) {
      const id = newId();
      changes.push(setIn('inventory', id, { id, ref: customRef(d.id), name: d.name, qty: 1, equipped: false, attuned: false, order: nextOrder(sheet.inventory) } satisfies InventoryEntry));
    }
    await update(changes);
    setEditing(null);
  };

  return (
    <div className="space-y-3">
      <PageHeader title="Gear" subtitle={sheet.name}
        actions={<>
          <button className="btn" onClick={() => setEditing(emptyCustom('item'))}>+ Custom item</button>
          <button className="btn btn-primary" onClick={() => setAdding(true)}>+ SRD items</button>
        </>} />

      <div className="card flex flex-wrap items-center gap-3 p-3">
        <p>Carried: <strong>{c.carried.weight} lb</strong></p>
        {c.carried.capacity
          ? <StatButton stat={c.carried.capacity} label="Capacity" format="plain" size="sm" sublabel="lb" />
          : <p className="text-sm text-ink-soft">Enter your carrying capacity on the Edit page.</p>}
        {c.carried.capacity && c.carried.weight > c.carried.capacity.value && <p className="font-semibold text-bad" role="status">Over capacity</p>}
        <p className="text-sm">Attuned: {attuned}</p>
      </div>

      {items.length === 0 ? <p className="card p-4 text-ink-soft">No items yet.</p> : (
        <ul className="card divide-y divide-rule">
          {items.map((e) => {
            const r = resolveItem(e, sheet, data);
            const equippable = !!(r.weapon || r.armor) || e.ref.startsWith('magic:') || r.custom;
            return (
              <li key={e.id} className="flex flex-wrap items-center gap-2 p-2">
                <button className="min-h-[44px] flex-1 text-left" onClick={() => setDetail(e.id)}>
                  <span className="font-semibold">{r.name}</span> {r.custom && <span className="tag-custom">User-created</span>}
                  <span className="block text-xs text-ink-soft">{r.category} · {Math.round((e.weight ?? r.weight) * e.qty * 100) / 100} lb</span>
                </button>
                <div className="flex items-center gap-1">
                  <button className="btn w-11" aria-label={`One fewer ${r.name}`} onClick={() => (e.qty <= 1 ? void update([removeIn('inventory', e.id)]) : save(e, { qty: e.qty - 1 }))}>−</button>
                  <span className="w-8 text-center font-bold tabular-nums" aria-label={`Quantity ${e.qty}`}>{e.qty}</span>
                  <button className="btn w-11" aria-label={`One more ${r.name}`} onClick={() => save(e, { qty: e.qty + 1 })}>+</button>
                </div>
                {equippable && <button className={`chip min-h-[44px] ${e.equipped ? 'border-accent bg-accent text-accent-ink' : ''}`} aria-pressed={e.equipped} onClick={() => save(e, { equipped: !e.equipped })}>{e.equipped ? 'Equipped' : 'Equip'}</button>}
                {r.requiresAttunement && <button className={`chip min-h-[44px] ${e.attuned ? 'border-accent bg-accent text-accent-ink' : ''}`} aria-pressed={e.attuned} onClick={() => save(e, { attuned: !e.attuned })}>{e.attuned ? 'Attuned' : 'Attune'}</button>}
              </li>
            );
          })}
        </ul>
      )}

      <Currency />

      {adding && <AddItems onClose={() => setAdding(false)} />}
      {detailEntry && <ItemDetail key={detailEntry.id} entry={detailEntry} onClose={() => setDetail(null)} onEditCustom={(d) => { setDetail(null); setEditing(d); }} />}
      {editing && <CustomEntryEditor initial={editing} onClose={() => setEditing(null)} onSave={saveCustom} />}
    </div>
  );
}
