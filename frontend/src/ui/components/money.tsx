import { useMemo, useState } from 'react';
import { post, useMutation, useQuery } from '@/api/client';
import type { ContainerTree, Currency, Item, Npc, Player } from '@/api/types';
import { ErrorText } from './common';

export type Holder = { ref: string; label: string; inventoryId?: number | null };

export function useHolders(cid: number, { npcs = false, world = true } = {}): Holder[] {
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`).data;
  const npcList = useQuery<Npc[]>(npcs ? `/api/campaigns/${cid}/npcs` : null).data;
  const camp = useQuery<{ party_fund?: ContainerTree }>(`/api/campaigns/${cid}`).data;
  return useMemo(() => {
    const out: Holder[] = [];
    if (camp?.party_fund) out.push({ ref: `container:${camp.party_fund.id}`, label: 'Party fund', inventoryId: camp.party_fund.id });
    players?.forEach((p) => out.push({ ref: `creature:${p.id}`, label: p.name, inventoryId: p.inventory_container_id }));
    if (npcs) npcList?.forEach((n) => out.push({ ref: `creature:${n.id}`, label: `${n.name} (NPC)`, inventoryId: n.inventory_container_id }));
    if (world) out.push({ ref: 'world', label: 'Outside the party (reward / shop)' });
    return out;
  }, [players, npcList, camp, npcs, world]);
}

export function useCurrencies(cid: number) {
  return useQuery<Currency[]>(`/api/campaigns/${cid}/currencies`).data ?? [];
}

function HolderSelect({ id, label, holders, value, onChange }: { id: string; label: string; holders: Holder[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="min-w-[10rem] flex-1">
      <label className="label" htmlFor={id}>{label}</label>
      <select id={id} className="field mt-1" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose…</option>
        {holders.map((h) => <option key={h.ref} value={h.ref}>{h.label}</option>)}
      </select>
    </div>
  );
}

/** The coins to offer in a form, most valuable first: the ones the campaign uses (electrum, say, only comes with a
 *  content pack), plus any that already has a value there. */
export const coinsInUse = (currencies: Currency[], has: (abbreviation: string) => boolean = () => false) =>
  currencies.filter((c) => c.active !== false || has(c.abbreviation)).sort((a, b) => b.value_in_copper - a.value_in_copper);

export function CoinInputs({ idBase, currencies, value, onChange }: { idBase: string; currencies: Currency[]; value: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {coinsInUse(currencies).map((c) => (
        <div key={c.id} className="w-20">
          <label className="label" htmlFor={`${idBase}-${c.abbreviation}`} title={c.name}>{c.abbreviation}</label>
          <input id={`${idBase}-${c.abbreviation}`} className="field mt-0.5" inputMode="decimal" value={value[c.abbreviation] ?? ''}
            onChange={(e) => onChange({ ...value, [c.abbreviation]: e.target.value.replace(/[^0-9.]/g, '') })} />
        </div>
      ))}
    </div>
  );
}

export const toAmounts = (v: Record<string, string>) => Object.fromEntries(Object.entries(v).filter(([, n]) => Number(n) > 0).map(([k, n]) => [k, Number(n)]));

export function TransferForm({ cid, defaultFrom = '', defaultTo = '', title = 'Move money' }: { cid: number; defaultFrom?: string; defaultTo?: string; title?: string }) {
  const holders = useHolders(cid, { npcs: true });
  const currencies = useCurrencies(cid);
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  const [coins, setCoins] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [done, setDone] = useState('');
  const { run, busy, error } = useMutation();
  const amounts = toAmounts(coins);
  return (
    <form className="space-y-2" aria-label={title} onSubmit={(e) => {
      e.preventDefault();
      void run(() => post(`/api/campaigns/${cid}/money/transfer`, { from_ref: from, to_ref: to, amounts, reason })).then((r) => {
        if (r) { setCoins({}); setReason(''); setDone('Done. Logged in the ledger.'); }
      });
    }}>
      <div className="flex flex-wrap gap-2">
        <HolderSelect id={`tf-from-${title}`} label="From" holders={holders} value={from} onChange={setFrom} />
        <HolderSelect id={`tf-to-${title}`} label="To" holders={holders} value={to} onChange={setTo} />
      </div>
      <CoinInputs idBase={`tf-${title}`} currencies={currencies} value={coins} onChange={setCoins} />
      <div>
        <label className="label" htmlFor={`tf-reason-${title}`}>Reason</label>
        <input id={`tf-reason-${title}`} className="field mt-1" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Bounty for the wolves" />
      </div>
      <button className="btn btn-primary" disabled={busy || !from || !to || !Object.keys(amounts).length}>Transfer</button>
      <p className="text-sm text-ink-soft">If the payer lacks the exact coins, change is made from their other coins.</p>
      {done && <p role="status" className="text-sm text-good">{done}</p>}
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

export function SplitForm({ cid }: { cid: number }) {
  const holders = useHolders(cid);
  const currencies = useCurrencies(cid);
  const players = holders.filter((h) => h.ref.startsWith('creature:'));
  const [from, setFrom] = useState('world');
  const [to, setTo] = useState<string[]>([]);
  const [coins, setCoins] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState('');
  const { run, busy, error } = useMutation();
  const amounts = toAmounts(coins);
  const recipients = to.length ? to : players.map((p) => p.ref);
  return (
    <form className="space-y-2" aria-label="Award and split" onSubmit={(e) => {
      e.preventDefault();
      void run(() => post<{ coins_each: Record<string, number>; remainder_cp: number }>(`/api/campaigns/${cid}/money/split`, { from_ref: from, to_refs: recipients, amounts, reason }))
        .then((r) => { if (r) { setMsg(`Each got ${Object.entries(r.coins_each).map(([k, v]) => `${v} ${k}`).join(', ') || 'nothing'}${r.remainder_cp ? ` (${r.remainder_cp} cp left over)` : ''}.`); setCoins({}); } });
    }}>
      <HolderSelect id="split-from" label="Paid from" holders={holders.filter((h) => !h.ref.startsWith('creature:'))} value={from} onChange={setFrom} />
      <fieldset>
        <legend className="label">Split evenly between (none ticked = whole party)</legend>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {players.map((p) => (
            <label key={p.ref} className="chip min-h-[44px] cursor-pointer">
              <input type="checkbox" checked={to.includes(p.ref)} onChange={(e) => setTo(e.target.checked ? [...to, p.ref] : to.filter((x) => x !== p.ref))} />
              {p.label}
            </label>
          ))}
        </div>
      </fieldset>
      <CoinInputs idBase="split" currencies={currencies.filter((c) => c.convertible)} value={coins} onChange={setCoins} />
      <div>
        <label className="label" htmlFor="split-reason">Reason</label>
        <input id="split-reason" className="field mt-1" value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      <button className="btn btn-primary" disabled={busy || !Object.keys(amounts).length}>Award</button>
      {msg && <p role="status" className="text-sm text-good">{msg}</p>}
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

function flatten(c: ContainerTree | undefined): Item[] {
  if (!c) return [];
  return [...c.items, ...c.containers.flatMap(flatten)];
}

function TradeSide({ side, holders, currencies, state, setState }: {
  side: 'a' | 'b'; holders: Holder[]; currencies: Currency[];
  state: { holder: string; coins: Record<string, string>; items: Record<number, number> };
  setState: (s: { holder: string; coins: Record<string, string>; items: Record<number, number> }) => void;
}) {
  const h = holders.find((x) => x.ref === state.holder);
  const tree = useQuery<ContainerTree>(h?.inventoryId ? `/api/containers/${h.inventoryId}` : null).data;
  const items = flatten(tree);
  return (
    <fieldset className="flex-1 rounded-lg border border-rule p-2">
      <legend className="px-1 font-semibold">{side === 'a' ? 'First party gives' : 'Second party gives'}</legend>
      <HolderSelect id={`trade-${side}`} label="Who" holders={holders.filter((x) => x.ref !== 'world')} value={state.holder}
        onChange={(v) => setState({ holder: v, coins: {}, items: {} })} />
      <div className="mt-2"><CoinInputs idBase={`trade-${side}`} currencies={currencies} value={state.coins} onChange={(coins) => setState({ ...state, coins })} /></div>
      {items.length > 0 && (
        <ul className="mt-2 space-y-1">
          {items.map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-2 text-sm">
              <label htmlFor={`ti-${side}-${i.id}`}>{i.name} <span className="text-ink-soft">(have {i.quantity})</span></label>
              <input id={`ti-${side}-${i.id}`} className="field w-16" inputMode="numeric" value={state.items[i.id] ?? ''}
                onChange={(e) => {
                  const n = Math.min(i.quantity, Number(e.target.value.replace(/[^0-9]/g, '')) || 0);
                  const next = { ...state.items };
                  if (n) next[i.id] = n; else delete next[i.id];
                  setState({ ...state, items: next });
                }} />
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}

export function TradeForm({ cid }: { cid: number }) {
  const holders = useHolders(cid, { npcs: true, world: false });
  const currencies = useCurrencies(cid);
  const empty = { holder: '', coins: {} as Record<string, string>, items: {} as Record<number, number> };
  const [a, setA] = useState(empty);
  const [b, setB] = useState(empty);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState('');
  const { run, busy, error } = useMutation();
  const side = (s: typeof a) => ({
    holder: s.holder,
    coins: toAmounts(s.coins),
    items: Object.entries(s.items).map(([id, q]) => [Number(id), q]),
    receive_container_id: holders.find((h) => h.ref === s.holder)?.inventoryId ?? null,
  });
  const body = () => ({ a: side(a), b: side(b), reason });
  return (
    <form className="space-y-2" aria-label="Settle a trade" onSubmit={(e) => {
      e.preventDefault();
      void run(() => post(`/api/campaigns/${cid}/money/trade`, body())).then((r) => { if (r) { setMsg('Trade settled and logged.'); setA({ ...empty, holder: a.holder }); setB({ ...empty, holder: b.holder }); } });
    }}>
      <div className="flex flex-col gap-2 md:flex-row">
        <TradeSide side="a" holders={holders} currencies={currencies} state={a} setState={setA} />
        <TradeSide side="b" holders={holders} currencies={currencies} state={b} setState={setB} />
      </div>
      <div>
        <label className="label" htmlFor="trade-reason">Reason</label>
        <input id="trade-reason" className="field mt-1" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Bought a lantern" />
      </div>
      <button className="btn btn-primary" disabled={busy || !a.holder || !b.holder || a.holder === b.holder}>Settle trade</button>
      {msg && <p role="status" className="text-sm text-good">{msg}</p>}
      <ErrorText>{error}</ErrorText>
    </form>
  );
}
