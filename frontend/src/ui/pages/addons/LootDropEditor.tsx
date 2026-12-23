import { useEffect, useId, useState } from 'react';
import { api, post, put, useMutation, useQuery } from '@/api/client';
import type { Currency } from '@/api/types';
import { ErrorText } from '@/ui/components/common';
import { useCurrencies } from '@/ui/components/money';
import { RollPrompts, type GivenRoll, type RollStep } from '@/ui/components/RollPrompts';
import {
  gpText, LOOT, LOOT_GROUPS, type LootAttributes, type LootDraft, type LootDrop, type LootGroup, type LootLine, type LootOptions, type LootTotals,
} from './loot';

/** Pick races (species and creature types), classes and faction types as toggle chips. */
function ChipPicker({ label, choices, value, onChange }: { label: string; choices: string[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset>
      <legend className="label">{label}</legend>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {choices.map((c) => {
          const on = value.includes(c);
          return (
            <button key={c} type="button" aria-pressed={on} className={`chip min-h-[44px] ${on ? 'border-accent bg-accent text-accent-ink' : ''}`}
              onClick={() => onChange(on ? value.filter((x) => x !== c) : [...value, c])}>
              {on ? '✓ ' : ''}{c}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** The loot table attributes: race, class, faction type and value in gold. */
export function LootAttributesForm({ options, value, onChange, valueNote }: {
  options: LootOptions; value: LootAttributes; onChange: (a: LootAttributes) => void; valueNote?: React.ReactNode;
}) {
  const valueId = useId();
  return (
    <div className="space-y-3">
      <div>
        <label className="label" htmlFor={valueId}>Value in gold</label>
        <div className="mt-1 flex items-center gap-2">
          <input id={valueId} className="field w-36" inputMode="decimal" value={value.value_gp ? String(value.value_gp) : ''}
            placeholder="e.g. 50" onChange={(e) => onChange({ ...value, value_gp: Number(e.target.value.replace(/[^0-9.]/g, '')) || 0 })} />
          <span>gp</span>
        </div>
        {valueNote}
      </div>
      <ChipPicker label="Faction type" choices={options.factions} value={value.factions} onChange={(factions) => onChange({ ...value, factions })} />
      <ChipPicker label="Race (species)" choices={options.species} value={value.races} onChange={(races) => onChange({ ...value, races })} />
      <details open={value.races.some((r) => options.creature_types.includes(r))}>
        <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">Creature types</summary>
        <ChipPicker label="Creature type" choices={options.creature_types} value={value.races} onChange={(races) => onChange({ ...value, races })} />
      </details>
      <details open={value.classes.length > 0}>
        <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">Class</summary>
        <ChipPicker label="Class" choices={options.classes} value={value.classes} onChange={(classes) => onChange({ ...value, classes })} />
      </details>
    </div>
  );
}

type EditLine = LootLine & { uid: number; value_gp_text?: string };
let nextUid = 1;
const withUid = (l: LootLine): EditLine => ({ ...l, uid: nextUid++ });

function lineBody(l: EditLine) {
  return l.key
    ? { key: l.key, quantity: l.quantity, table: l.table }
    : { name: l.name, group: l.group, quantity: l.quantity, description: l.description ?? '',
      ...(l.value_gp_text !== undefined ? { unit_value_gp: Number(l.value_gp_text) || 0 } : { unit_value_cp: l.unit_value_cp }) };
}

/**
 * A Loot Drop being made or edited: the DM rolls on the loot tables to fill the table (shown first, not saved); every
 * line can then be changed, removed or added (Library items and your own), coins too; Save keeps it in the Vault.
 */
export function LootDropEditor({ cid, options, attributes, onAttributes, existing, defaultName = '', valueNote, onSaved, saveLabel = 'Save', hideAttributes = false }: {
  cid: number; options: LootOptions; attributes: LootAttributes; onAttributes: (a: LootAttributes) => void;
  existing?: LootDrop | null; defaultName?: string; valueNote?: React.ReactNode; onSaved: (d: LootDrop) => void; saveLabel?: string;
  hideAttributes?: boolean;
}) {
  const currencies = useCurrencies(cid);
  const [lines, setLines] = useState<EditLine[] | null>(existing ? existing.lines.map(withUid) : null);
  const [coins, setCoins] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(existing?.coins ?? {}).map(([k, n]) => [k, String(n)])));
  const [tables, setTables] = useState<string[]>(existing?.tables ?? []);
  const [ownName, setOwnName] = useState<string | null>(existing?.name ?? null);
  const name = ownName ?? defaultName;
  const setName = setOwnName;
  const [packs, setPacks] = useState(true);
  const [totals, setTotals] = useState<(LootTotals & { lines: LootLine[] }) | null>(null);
  const save = useMutation();
  const nameId = useId();
  // The DM's rolls: null while not asking, the rolls entered before when reopened.
  const [asking, setAsking] = useState<GivenRoll[] | null>(null);
  const [rolls, setRolls] = useState<GivenRoll[]>([]);

  const use = (d: LootDraft, given: GivenRoll[]) => {
    setLines(d.lines.map(withUid));
    setCoins(Object.fromEntries(Object.entries(d.coins).map(([k, n]) => [k, String(n)])));
    setTables(d.tables);
    setRolls(given);
    setAsking(null);
  };

  const coinBody = Object.fromEntries(Object.entries(coins).filter(([, n]) => Number(n) > 0).map(([k, n]) => [k, Number(n)]));
  const body = JSON.stringify({ lines: (lines ?? []).map(lineBody), coins: coinBody });
  // Prices and totals come from the back end (Compendium prices), whenever the table changes.
  useEffect(() => {
    if (!lines) return;
    let alive = true;
    const t = setTimeout(() => {
      api<LootTotals & { lines: LootLine[] }>(`/api/campaigns/${cid}/addons/${LOOT}/preview`, { method: 'POST', json: JSON.parse(body) })
        .then((r) => alive && setTotals(r)).catch(() => alive && setTotals(null));
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [cid, body, lines]);

  const submit = async () => {
    const payload = { name: name.trim(), attributes, tables, lines: (lines ?? []).map(lineBody), coins: coinBody };
    const d = await save.run(() => (existing ? put<LootDrop>(`/api/campaigns/${cid}/loot-drops/${existing.id}`, payload) : post<LootDrop>(`/api/campaigns/${cid}/loot-drops`, payload)));
    if (d) onSaved(d);
  };

  return (
    <div className="space-y-3">
      {!hideAttributes && <LootAttributesForm options={options} value={attributes} onChange={onAttributes} valueNote={valueNote} />}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={`btn ${lines ? '' : 'btn-primary'}`} disabled={!attributes.value_gp} onClick={() => setAsking([])}>
          {lines ? 'Roll again' : 'Roll a Loot Drop'}
        </button>
        {lines && rolls.length > 0 && <button type="button" className="btn" disabled={!attributes.value_gp} onClick={() => setAsking(rolls)}>Change rolls</button>}
        {options.pack_items > 0 && (
          <label className="flex min-h-[44px] items-center gap-2">
            <input type="checkbox" className="h-5 w-5" checked={packs} onChange={(e) => setPacks(e.target.checked)} />
            Mix in my content-pack items
          </label>
        )}
        {!attributes.value_gp && <span className="text-sm text-ink-soft">Set a value in gold to roll.</span>}
      </div>
      {lines && <p className="text-sm text-ink-soft">This drop is not saved yet. New or changed rolls replace the table.</p>}
      {asking && (
        <RollPrompts<LootDraft> title="Roll a Loot Drop" initial={asking} doneLabel="Use this loot" stopLabel="No more items, the rest is coins"
          send={(given, stop) => post<RollStep<LootDraft>>(`/api/campaigns/${cid}/addons/${LOOT}/generate`, { ...attributes, include_pack_items: packs, rolls: given, stop })}
          summary={(d) => <p><strong>Total {gpText(d.total_cp)}</strong>: {d.lines.length} {d.lines.length === 1 ? 'item' : 'items'}, coins {gpText(d.coins_cp)}</p>}
          onClose={() => setAsking(null)} onDone={use} />
      )}
      {lines && (
        <>
          <LootTableEditor cid={cid} lines={lines} onLines={setLines} priced={totals?.lines} currencies={currencies} coins={coins} onCoins={setCoins} />
          {tables.length > 0 && <p className="text-sm text-ink-soft">From the loot tables: {tables.join(', ')}.</p>}
          <p className="font-semibold" aria-live="polite">
            {totals ? <>Total {gpText(totals.total_cp)} <span className="font-normal text-ink-soft">(items {gpText(totals.goods_cp)}, coins {gpText(totals.coins_cp)})</span></> : 'Working out the total…'}
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[12rem] flex-1">
              <label className="label" htmlFor={nameId}>Name</label>
              <input id={nameId} className="field mt-1" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder="e.g. Bandit purses" />
            </div>
            <button type="button" className="btn btn-primary" disabled={!name.trim() || save.busy} onClick={() => void submit()}>{saveLabel}</button>
          </div>
          <ErrorText>{save.error}</ErrorText>
        </>
      )}
    </div>
  );
}

/** The editable table: quantities, remove, add a Library item or your own, and the coins. */
function LootTableEditor({ cid, lines, onLines, priced, currencies, coins, onCoins }: {
  cid: number; lines: EditLine[]; onLines: (l: EditLine[]) => void; priced?: LootLine[]; currencies: Currency[];
  coins: Record<string, string>; onCoins: (c: Record<string, string>) => void;
}) {
  const [q, setQ] = useState('');
  const [own, setOwn] = useState({ name: '', gp: '', group: 'Gear' as LootGroup });
  const found = useQuery<{ key: string; name: string; user_created: boolean }[]>(q.trim().length > 1 ? `/api/compendium/items?q=${encodeURIComponent(q.trim())}` : null).data ?? [];
  const searchId = useId();
  const ownId = useId();
  const ownGpId = useId();
  const ownGroupId = useId();
  const setQty = (uid: number, n: number) => onLines(n <= 0 ? lines.filter((l) => l.uid !== uid) : lines.map((l) => (l.uid === uid ? { ...l, quantity: Math.min(100000, n) } : l)));
  const addKey = (key: string, name: string, userCreated: boolean) => {
    const same = lines.find((l) => l.key === key);
    if (same) setQty(same.uid, same.quantity + 1);
    else onLines([...lines, withUid({ key, name, group: 'Gear', quantity: 1, unit_value_cp: 0, rarity: '', user_created: userCreated, table: 'Added by you' })]);
  };
  return (
    <div className="space-y-3">
      {lines.length === 0 ? <p className="text-ink-soft">No items, only coins. Add items below.</p> : (
        <table className="w-full text-left">
          <caption className="sr-only">Items in this Loot Drop</caption>
          <thead className="text-sm text-ink-soft">
            <tr><th className="py-1">Item</th><th className="py-1 text-center">Qty</th><th className="hidden py-1 text-right sm:table-cell">Each</th><th><span className="sr-only">Remove</span></th></tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {lines.map((l, i) => {
              const p = priced?.[i];
              const each = p && (p.key ?? null) === (l.key ?? null) ? p.unit_value_cp : l.unit_value_cp;
              const group = p?.group ?? l.group;
              const rarity = p?.rarity ?? l.rarity;
              return (
                <tr key={l.uid}>
                  <td className="py-1 pr-2">
                    <strong>{p?.name ?? l.name}</strong>
                    <span className="block text-sm text-ink-soft">
                      {group}{rarity ? ` · ${rarity}` : ''}{l.key ? '' : ' · Your own'}{(p?.user_created ?? l.user_created) && l.key ? ' · User-created' : ''}
                      <span className="sm:hidden"> · {gpText(each)} each</span>
                    </span>
                  </td>
                  <td className="whitespace-nowrap py-1 text-center">
                    <button type="button" className="btn px-2" aria-label={`One fewer ${l.name}`} onClick={() => setQty(l.uid, l.quantity - 1)}>−</button>
                    <input className="field mx-1 inline-block w-14 text-center" inputMode="numeric" aria-label={`How many ${l.name}`} value={l.quantity}
                      onChange={(e) => setQty(l.uid, Math.max(1, Number(e.target.value.replace(/[^0-9]/g, '')) || 1))} />
                    <button type="button" className="btn px-2" aria-label={`One more ${l.name}`} onClick={() => setQty(l.uid, l.quantity + 1)}>+</button>
                  </td>
                  <td className="hidden py-1 text-right sm:table-cell">{gpText(each)}</td>
                  <td className="py-1 text-right">
                    <button type="button" className="btn btn-ghost" aria-label={`Remove ${l.name}`} onClick={() => setQty(l.uid, 0)}>✕</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label className="label" htmlFor={searchId}>Add an item from the Library</label>
          <input id={searchId} type="search" className="field mt-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. rope, potion, cloak" />
          <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Library items">
            {found.slice(0, 12).map((f) => (
              <li key={f.key}><button type="button" className="chip min-h-[44px]" onClick={() => addKey(f.key, f.name, f.user_created)}>+ {f.name}{f.user_created ? ' (User-created)' : ''}</button></li>
            ))}
          </ul>
        </div>
        <form onSubmit={(e) => {
          e.preventDefault();
          if (!own.name.trim()) return;
          onLines([...lines, { ...withUid({ key: null, name: own.name.trim(), group: own.group, quantity: 1, unit_value_cp: 0, rarity: '', user_created: true, table: '' }), value_gp_text: own.gp || '0' }]);
          setOwn({ name: '', gp: '', group: own.group });
        }}>
          <label className="label" htmlFor={ownId}>Add your own item</label>
          <input id={ownId} className="field mt-1" value={own.name} maxLength={200} onChange={(e) => setOwn({ ...own, name: e.target.value })} placeholder="e.g. Silver key with an owl crest" />
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <div className="w-28">
              <label className="label" htmlFor={ownGpId}>Value (gp)</label>
              <input id={ownGpId} className="field mt-0.5" inputMode="decimal" value={own.gp} onChange={(e) => setOwn({ ...own, gp: e.target.value.replace(/[^0-9.]/g, '') })} />
            </div>
            <div>
              <label className="label" htmlFor={ownGroupId}>Kind</label>
              <select id={ownGroupId} className="field mt-0.5" value={own.group} onChange={(e) => setOwn({ ...own, group: e.target.value as LootGroup })}>
                {LOOT_GROUPS.map((g) => <option key={g}>{g}</option>)}
              </select>
            </div>
            <button className="btn" disabled={!own.name.trim()}>Add</button>
          </div>
        </form>
      </div>
      {currencies.length > 0 && (
        <fieldset>
          <legend className="label">Coins</legend>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {[...currencies].sort((a, b) => b.value_in_copper - a.value_in_copper).map((c) => (
              <div key={c.id} className="w-20">
                <label className="label" htmlFor={`drop-${cid}-${c.abbreviation}`} title={c.name}>{c.abbreviation}</label>
                <input id={`drop-${cid}-${c.abbreviation}`} className="field mt-0.5" inputMode="numeric" value={coins[c.abbreviation] ?? ''}
                  onChange={(e) => onCoins({ ...coins, [c.abbreviation]: e.target.value.replace(/[^0-9]/g, '') })} />
              </div>
            ))}
          </div>
        </fieldset>
      )}
    </div>
  );
}
