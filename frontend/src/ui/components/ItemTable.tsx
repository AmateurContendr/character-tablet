import { Fragment, useId, useState, type ReactNode } from 'react';
import { patch, post, useMutation, useQuery } from '@/api/client';
import type { ContainerTree, Currency, Item, Location, LootClaim, Player } from '@/api/types';
import { BottomSheet } from './BottomSheet';
import { ErrorText, Loading, formatCoins } from './common';
import { Markdown } from './Markdown';

/** Items under one heading: the Vault itself (no heading) or a bag or chest kept inside it. */
export interface ItemGroup { key: string; heading?: string; items: Item[] }

/** The items of a container, then those of every container inside it, each under its own heading. */
export function itemGroups(c: ContainerTree, currencies?: Currency[], path = ''): ItemGroup[] {
  return [
    { key: String(c.id), items: c.items, heading: path ? `${path} (${c.total_weight} lb · ${formatCoins(c.coins, currencies)})` : undefined },
    ...c.containers.flatMap((k) => itemGroups(k, currencies, path ? `${path} › ${k.name}` : k.name)),
  ];
}

const gp = (cp: number) => (cp ? (cp / 100).toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—');

type Row = Pick<Item, 'type' | 'quantity' | 'weight' | 'value_cp'>;
const HEAD = 'px-1 text-center md:px-2';

/** The columns every item table shares after the name: type, weight, GP value (of one, when there are several). */
function ItemCells({ i }: { i: Row }) {
  const each = i.quantity > 1 && <span className="block text-xs text-ink-soft">each</span>;
  return (
    <>
      <td className="px-1 text-center capitalize md:px-2">{i.type || '—'}</td>
      <td className="px-1 text-center tabular-nums md:px-2">{i.weight ? `${i.weight} lb` : '—'}{i.weight > 0 && each}</td>
      <td className="px-1 text-center tabular-nums md:px-2">{gp(i.value_cp)}{i.value_cp > 0 && each}</td>
    </>
  );
}

/** A preview table of items: name, type, weight and GP value, with an optional button per row. Opening a name shows
 * the whole item; `details` adds controls there. */
export function ItemTable({ label, groups, action, actionLabel = 'Actions', details }: {
  label: string; groups: ItemGroup[]; action?: (i: Item) => ReactNode; actionLabel?: string; details?: (i: Item) => ReactNode;
}) {
  const [openId, setOpenId] = useState<number | null>(null);
  const open = groups.flatMap((g) => g.items).find((i) => i.id === openId);
  if (!groups.some((g) => g.items.length || g.heading)) return null;
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm" aria-label={label}>
          <thead className="text-xs font-semibold text-ink-soft">
            <tr className="border-b border-rule">
              <th scope="col" className="py-2 pr-2 text-left">Name</th>
              <th scope="col" className={HEAD}>Type</th><th scope="col" className={HEAD}>Weight</th><th scope="col" className={HEAD}>GP value</th>
              {action && <th scope="col"><span className="sr-only">{actionLabel}</span></th>}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <Fragment key={g.key}>
                {g.heading && <tr className="border-b border-rule bg-paper-2/60"><th scope="rowgroup" colSpan={action ? 5 : 4} className="px-2 py-2 text-left font-semibold">{g.heading}</th></tr>}
                {g.items.map((i) => (
                  <tr key={i.id} className="border-b border-rule">
                    <th scope="row" className="py-1 pr-2 text-left font-normal">
                      <button type="button" className="min-h-[44px] text-left font-semibold text-accent underline-offset-2 hover:underline" onClick={() => setOpenId(i.id)}>
                        {i.quantity > 1 && `${i.quantity}× `}{i.name}
                      </button>
                      {i.shared && <span className="chip ml-1 text-xs">Shared</span>}
                    </th>
                    <ItemCells i={i} />
                    {action && <td className="py-1 pl-1 text-right">{action(i)}</td>}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <BottomSheet open={!!open} onClose={() => setOpenId(null)} title={open?.name ?? ''}>
        {open && <><ItemDetail i={open} />{details?.(open)}</>}
      </BottomSheet>
    </>
  );
}

/** Everything about one item. */
function ItemDetail({ i }: { i: Item }) {
  const origin = i.source_label ?? (i.source === 'srd' ? 'SRD 5.2.1' : i.source === 'app' ? 'App-made' : '');
  const facts: [string, ReactNode][] = [
    ['Type', i.type && <span className="capitalize">{i.type}</span>], ['Quantity', i.quantity],
    ['Weight', i.weight ? `${i.weight} lb${i.quantity > 1 ? ' each' : ''}` : ''], ['Value', i.value_cp ? `${gp(i.value_cp)} gp${i.quantity > 1 ? ' each' : ''}` : ''],
    ['Rarity', i.rarity], ['Attunement', i.requires_attunement && 'Required'], ['Location', i.place],
    [i.source_is_reference ? 'Reference source' : 'Source', origin],
  ];
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {facts.filter(([, v]) => v).map(([k, v]) => <Fragment key={k}><dt className="text-ink-soft">{k}</dt><dd>{v}</dd></Fragment>)}
      </dl>
      {i.description && <Markdown text={i.description} />}
      {i.magic_properties && <Markdown text={i.magic_properties} />}
    </div>
  );
}

/** A container's items as a preview table, with its total weight and coins above. */
export function InventoryTable({ c, currencies, details }: { c: ContainerTree; currencies?: Currency[]; details?: (i: Item) => ReactNode }) {
  return (
    <>
      <p className="mb-1 text-right text-sm text-ink-soft">{c.total_weight} lb · {formatCoins(c.coins, currencies)}</p>
      {!c.items.length && !c.containers.length && <p className="text-ink-soft">Nothing here yet.</p>}
      <ItemTable label={c.name} groups={itemGroups(c, currencies)} details={details} />
    </>
  );
}

/** Loot claimed at a location. `who` adds the character's name (the DM's view). */
export function ClaimedTable({ claims, who = false, currencies }: { claims: LootClaim[]; who?: boolean; currencies?: Currency[] }) {
  if (!claims.length) return <p className="text-ink-soft">Nothing claimed here yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm" aria-label="Loot claimed">
        <thead className="text-xs font-semibold text-ink-soft">
          <tr className="border-b border-rule">
            <th scope="col" className="py-2 pr-2 text-left">Name</th>
            <th scope="col" className={HEAD}>Type</th><th scope="col" className={HEAD}>Weight</th><th scope="col" className={HEAD}>GP value</th>
          </tr>
        </thead>
        <tbody>
          {claims.map((c) => (
            <tr key={c.id} className="border-b border-rule">
              <th scope="row" className="py-2 pr-2 text-left font-semibold">
                {c.coins ? formatCoins(c.coins, currencies) : <>{c.quantity > 1 && `${c.quantity}× `}{c.name}</>}
                <span className="block text-xs font-normal text-ink-soft">
                  {c.how === 'claimed' ? `Claimed${who ? ` by ${c.player_name}` : ''}` : `Given ${who ? `to ${c.player_name} ` : ''}by the DM`}
                </span>
              </th>
              <ItemCells i={c} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** DM control in an item's details: the optional "first obtained at" location. */
export function FoundAt({ cid, item }: { cid: number; item: Item }) {
  const locations = useQuery<Location[]>(`/api/campaigns/${cid}/locations`).data ?? [];
  const m = useMutation();
  const id = useId();
  return (
    <div className="mt-3">
      <label className="label" htmlFor={id}>First obtained at (optional)</label>
      <select id={id} className="field mt-1" value={item.found_location_id ?? ''} disabled={m.busy}
        onChange={(e) => void m.run(() => patch(`/api/items/${item.id}`, { found_location_id: Number(e.target.value) || null }))}>
        <option value="">Not set</option>
        {locations.map((l) => ({ id: l.id, label: placePath(l, locations) })).sort((a, b) => a.label.localeCompare(b.label))
          .map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
      </select>
      <p className="mt-1 text-sm text-ink-soft">Fills in by itself when a player first gets the item.</p>
      <ErrorText>{m.error}</ErrorText>
    </div>
  );
}

/** DM table of items with a Give button that asks where the item goes. */
export function GiveTable({ cid, label, groups, from, reason, details }: {
  cid: number; label: string; groups: ItemGroup[]; from: 'vault' | Location; reason: string; details?: (i: Item) => ReactNode;
}) {
  const [giving, setGiving] = useState<Item | null>(null);
  const [done, setDone] = useState('');
  return (
    <>
      <p role="status" className={done ? 'mb-2 text-sm font-semibold text-good' : 'sr-only'}>{done}</p>
      <ItemTable label={label} groups={groups} actionLabel="Give" details={(i) => <>{details?.(i)}<FoundAt cid={cid} item={i} /></>}
        action={(i) => <button type="button" className="btn" aria-label={`Give ${i.name}`} onClick={() => { setDone(''); setGiving(i); }}>Give</button>} />
      {giving && <GiveSheet key={giving.id} cid={cid} item={giving} from={from} reason={reason} onClose={() => setGiving(null)} onDone={setDone} />}
    </>
  );
}

/** "Inn › Cellar" for a place inside another. */
function placePath(l: Location, all: Location[]) {
  const names = [l.name];
  for (let p = all.find((x) => x.id === l.parent_id); p && names.length < 20; p = all.find((x) => x.id === p!.parent_id)) names.unshift(p.name);
  return names.join(' › ');
}

/** The pop-up: a character's inventory, a location, or (for an item lying at a location) back to the Vault. */
function GiveSheet({ cid, item, from, reason, onClose, onDone }: {
  cid: number; item: Item; from: 'vault' | Location; reason: string; onClose: () => void; onDone: (text: string) => void;
}) {
  const containers = useQuery<ContainerTree[]>(`/api/campaigns/${cid}/containers`);
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`);
  const locations = useQuery<Location[]>(`/api/campaigns/${cid}/locations`);
  const [to, setTo] = useState('');
  const [place, setPlace] = useState('');
  const [claimable, setClaimable] = useState(false);
  const m = useMutation();
  const group = useId();
  const error = containers.error ?? players.error ?? locations.error;
  const ready = containers.data && players.data && locations.data;

  const options = (players.data ?? []).flatMap((p) => {
    const inv = containers.data?.find((c) => c.type === 'inventory' && c.owner_creature_id === p.id);
    return inv ? [{ id: inv.id, label: p.name }] : [];
  });
  const vault = from === 'vault' ? undefined : containers.data?.find((c) => c.type === 'vault');
  if (vault) options.push({ id: vault.id, label: 'Back to the Vault' });
  const all = locations.data ?? [];
  const places = all.filter((l) => from === 'vault' || l.id !== from.id)
    .map((l) => ({ id: l.id, label: placePath(l, all) })).sort((a, b) => a.label.localeCompare(b.label));

  const give = async () => {
    const atPlace = to === 'location';
    const target = atPlace ? places.find((p) => p.id === Number(place)) : options.find((o) => o.id === Number(to));
    if (!target) return;
    const r = await m.run(() => post(`/api/items/${item.id}/move`, {
      [atPlace ? 'to_location_id' : 'to_container_id']: target.id, quantity: item.quantity, reason, claimable: atPlace && claimable,
    }));
    if (!r) return;
    onDone(atPlace ? `${item.name} is now at ${target.label}.` : target.id === vault?.id ? `${item.name} is back in the Vault.` : `${item.name} given to ${target.label}.`);
    onClose();
  };
  const radio = (value: string, text: string) => (
    <label key={value} className="flex min-h-[44px] items-center gap-2">
      <input type="radio" name={group} value={value} checked={to === value} onChange={() => setTo(value)} /> {text}
    </label>
  );
  return (
    <BottomSheet open onClose={onClose} title={`Give ${item.quantity > 1 ? `${item.quantity}× ` : ''}${item.name}`}
      footer={<>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={m.busy || !to || (to === 'location' && !place)} onClick={() => void give()}>Give</button>
      </>}>
      {error ? <ErrorText>{error}</ErrorText> : !ready ? <Loading /> : (
        <fieldset>
          <legend className="font-semibold">Who does it go to?</legend>
          {options.map((o) => radio(String(o.id), o.label))}
          {places.length > 0 && radio('location', 'A location')}
          {to === 'location' && (<>
            <select aria-label="Location" className="field mt-1" value={place} onChange={(e) => setPlace(e.target.value)}>
              <option value="">Choose a location…</option>
              {places.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
            <label className="mt-1 flex min-h-[44px] items-center gap-2">
              <input type="checkbox" checked={claimable} onChange={(e) => setClaimable(e.target.checked)} /> Players there can claim it as loot
            </label>
          </>)}
          {!options.length && !places.length && <p className="text-ink-soft">No characters or locations in this campaign yet.</p>}
        </fieldset>
      )}
      <ErrorText>{m.error}</ErrorText>
    </BottomSheet>
  );
}
