import { Fragment, useId, useState } from 'react';
import { post, useMutation, useQuery } from '@/api/client';
import type { ContainerTree, Currency, Item, Location, Player } from '@/api/types';
import { BottomSheet } from './BottomSheet';
import { ErrorText, ItemName, Loading, formatCoins } from './common';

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

/** DM table of items: name, type, weight, GP value and a Give button that asks where the item goes. */
export function ItemTable({ cid, label, groups, from, reason }: {
  cid: number; label: string; groups: ItemGroup[]; from: 'vault' | Location; reason: string;
}) {
  const [giving, setGiving] = useState<Item | null>(null);
  const [done, setDone] = useState('');
  const each = (i: Item) => i.quantity > 1 && <span className="block text-xs text-ink-soft">each</span>;
  return (
    <>
      <p role="status" className={done ? 'mb-2 text-sm font-semibold text-good' : 'sr-only'}>{done}</p>
      {groups.some((g) => g.items.length || g.heading) && (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm" aria-label={label}>
            <thead className="text-xs font-semibold text-ink-soft">
              <tr className="border-b border-rule">
                <th scope="col" className="py-2 pr-2 text-left">Name</th>
                <th scope="col" className="px-1 text-center md:px-2">Type</th>
                <th scope="col" className="px-1 text-center md:px-2">Weight</th>
                <th scope="col" className="px-1 text-center md:px-2">GP value</th>
                <th scope="col"><span className="sr-only">Give</span></th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <Fragment key={g.key}>
                  {g.heading && <tr className="border-b border-rule bg-paper-2/60"><th scope="rowgroup" colSpan={5} className="px-2 py-2 text-left font-semibold">{g.heading}</th></tr>}
                  {g.items.map((i) => (
                    <tr key={i.id} className="border-b border-rule">
                      <th scope="row" className="py-1 pr-2 text-left font-normal"><ItemName i={i} /></th>
                      <td className="px-1 text-center capitalize md:px-2">{i.type || '—'}</td>
                      <td className="px-1 text-center tabular-nums md:px-2">{i.weight ? `${i.weight} lb` : '—'}{i.weight > 0 && each(i)}</td>
                      <td className="px-1 text-center tabular-nums md:px-2">{gp(i.value_cp)}{i.value_cp > 0 && each(i)}</td>
                      <td className="py-1 pl-1 text-right"><button type="button" className="btn" aria-label={`Give ${i.name}`} onClick={() => { setDone(''); setGiving(i); }}>Give</button></td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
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
      [atPlace ? 'to_location_id' : 'to_container_id']: target.id, quantity: item.quantity, reason,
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
          {to === 'location' && (
            <select aria-label="Location" className="field mt-1" value={place} onChange={(e) => setPlace(e.target.value)}>
              <option value="">Choose a location…</option>
              {places.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          )}
          {!options.length && !places.length && <p className="text-ink-soft">No characters or locations in this campaign yet.</p>}
        </fieldset>
      )}
      <ErrorText>{m.error}</ErrorText>
    </BottomSheet>
  );
}
