import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { del, invalidate, patch, post, put, useMutation, useQuery } from '@/api/client';
import type { Coins, Currency } from '@/api/types';
import { ErrorText, formatCoins, Loading, Section, Tabs } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';
import { PageHeader } from '@/ui/components/PageHeader';
import { coinsInUse } from '@/ui/components/money';
import { addonBase, SHOP } from './api';
import { Barter, PriceInput, type Price, type Picks, type SendOptions } from './Barter';

/**
 * The Shop add-on. A shop has stock (items with quantities and prices), coins on hand, optional staff (NPCs), an
 * optional location, and an optional buy list (what it buys from players, and for how much).
 *   DM:      the list of shops and requests awaiting approval; each shop has tabs Stock, Buys, Trades, Details.
 *   Players: the shops the DM shows them; each has Stock (ask to buy), Buys (ask to sell) and My requests.
 * Prices and totals come from the server (price labels); the page only displays them.
 */

type Named = { id: number; name: string };
type StockItem = {
  id: number; name: string; type: string; quantity: number; rarity: string; description: string; requires_attunement: boolean;
  price_cp: number; price: string; user_created: boolean; srd_key: string | null;
};
type BuyEntry = { id: string; name: string; srd_key: string | null; price_cp: number; price: string; note: string; user_created: boolean };
type TradeStatus = 'pending' | 'completed' | 'rejected' | 'cancelled';
type TradeLine = { side: 'buy' | 'sell'; item_id: number; name: string; quantity: number; unit_price_cp: number | null; unit_price: string; line_total: string };
type Trade = {
  id: number; shop_id: number; player_id: number | null; player: string; requested_by_player: boolean; lines: TradeLine[];
  net_cp: number | null; total: string; short_cp: number; short: string; cap_to_shop: boolean; settled: string; paid: boolean;
  status: TradeStatus; note: string; dm_note: string; created_at: string | null;
  live?: { can_afford: boolean; short: string; wallet: string; shop_can_pay: boolean; shop_short: string; unpriced: number };
};
type ShopSummary = {
  id: number; name: string; description: string; location_id: number | null; location: string | null;
  employees: Named[]; coins: Coins | null; show_coins: boolean; stock_count: number; buy_list_count: number;
  visible_to_players?: boolean; dm_notes?: string; employee_ids?: number[];
  generator?: { shop_type: string; wealth: string; location_type: string; max_rarity: string | null; mix_packs: boolean; culture?: string | null } | null;
};
type Shop = ShopSummary & { stock: StockItem[]; buy_list: BuyEntry[]; trades: Trade[] };
type PlayerShop = Shop & { my_items: Sellable[]; wallet: string };
type Sellable = { id: number; name: string; type: string; quantity: number; offer_cp: number | null; offer: string };
type Choices = { locations: Named[]; npcs: Named[]; players: Named[]; currencies: Currency[] };
type DmView = { title: string; shops: ShopSummary[]; pending: Trade[]; choices: Choices };
type PlayerView = { title: string; shops: ShopSummary[]; trades: Trade[] };

const STATUS: Record<TradeStatus, string> = { pending: 'Waiting for the DM', completed: 'Done', rejected: 'Turned down', cancelled: 'Cancelled' };

export default function ShopsPage() {
  const params = useParams();
  const cid = Number(params.cid);
  const pid = params.pid ? Number(params.pid) : null;
  const sid = params.sid ? Number(params.sid) : null;
  const home = pid ? `/c/${cid}/p/${pid}/addons/${SHOP}` : `/c/${cid}/dm/addons/${SHOP}`;
  if (pid) return sid ? <PlayerShopPage cid={cid} pid={pid} sid={sid} home={home} /> : <PlayerShops cid={cid} pid={pid} home={home} />;
  return sid ? <DmShopPage cid={cid} sid={sid} home={home} /> : <DmShops cid={cid} home={home} />;
}

// ---- Shared pieces --------------------------------------------------------------------------------------------

function ShopCard({ s, to, dm }: { s: ShopSummary; to: string; dm: boolean }) {
  return (
    <li>
      <Link to={to} className="card block p-3 no-underline hover:border-accent">
        <p className="flex flex-wrap items-center gap-2 font-display text-lg font-semibold">
          <Icon name="store" size={20} /> {s.name}
          {dm && <span className="chip text-xs">{s.visible_to_players ? 'Players see it' : 'Hidden from players'}</span>}
        </p>
        {s.location && <p className="text-sm text-ink-soft"><Icon name="pin" size={14} /> {s.location}</p>}
        <p className="text-sm text-ink-soft">
          {s.stock_count} {s.stock_count === 1 ? 'item' : 'items'} in stock
          {s.buy_list_count ? ` · buys ${s.buy_list_count} ${s.buy_list_count === 1 ? 'kind' : 'kinds'} of item` : ''}
          {s.employees.length ? ` · ${s.employees.map((e) => e.name).join(', ')}` : ''}
        </p>
      </Link>
    </li>
  );
}

const okPrice = (p: Price) => !Number.isNaN(p.amount) && p.amount >= 0;

function TradeSummary({ t }: { t: Trade }) {
  const buys = t.lines.filter((l) => l.side === 'buy');
  const sells = t.lines.filter((l) => l.side === 'sell');
  const list = (ls: TradeLine[]) => ls.map((l) => `${l.quantity} × ${l.name} (${l.unit_price ? `${l.unit_price} each` : 'no price yet'})`).join(', ');
  return (
    <>
      <p className="font-semibold">{t.player}{t.total ? `: ${t.total}` : ''}</p>
      {buys.length > 0 && <p className="text-sm"><strong>Buys:</strong> {list(buys)}</p>}
      {sells.length > 0 && <p className="text-sm"><strong>Sells:</strong> {list(sells)}</p>}
      <p className="text-sm text-ink-soft">
        {[
          t.status === 'completed' ? (t.paid ? `Coins moved: ${t.settled}` : 'No coins moved') : '',
          t.cap_to_shop ? 'accepts what the merchant has' : '',
          t.created_at ? new Date(t.created_at).toLocaleDateString() : '',
        ].filter(Boolean).join(' · ')}
      </p>
      {t.note && <p className="text-sm"><strong>Note:</strong> {t.note}</p>}
      {t.dm_note && <p className="text-sm"><strong>DM:</strong> {t.dm_note}</p>}
    </>
  );
}

function LibrarySearch({ id, label, onPick, busy }: { id: string; label: string; onPick: (key: string, name: string) => void; busy: boolean }) {
  const [q, setQ] = useState('');
  const hits = useQuery<{ key: string; name: string; user_created: boolean }[]>(q.trim().length > 1 ? `/api/compendium/items?q=${encodeURIComponent(q.trim())}` : null).data ?? [];
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} type="search" className="field mt-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. rope, potion, dagger" />
      <ul className="mt-2 flex flex-wrap gap-1.5">
        {hits.slice(0, 12).map((s) => (
          <li key={s.key}>
            <button type="button" className="chip min-h-[44px]" disabled={busy} onClick={() => { onPick(s.key, s.name); setQ(''); }}>
              + {s.name}{s.user_created ? ' (User-created)' : ''}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---- DM: list of shops ----------------------------------------------------------------------------------------

function DmShops({ cid, home }: { cid: number; home: string }) {
  const { data, error } = useQuery<DmView>(`/api/campaigns/${cid}/addons/${SHOP}`, { pollMs: 20000 });
  const m = useMutation();
  const [name, setName] = useState('');
  const [loc, setLoc] = useState('');
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  const names = Object.fromEntries(data.shops.map((s) => [s.id, s.name]));
  return (
    <div className="space-y-4">
      <PageHeader title={data.title} subtitle="Shop inventories, prices, coins on hand and what each shop buys." />
      {data.pending.length > 0 && (
        <Section title={`Orders awaiting you (${data.pending.length})`}>
          <ul className="space-y-2">
            {data.pending.map((t) => (
              <li key={t.id} className="rounded-lg border border-rule p-3">
                <TradeSummary t={t} />
                <Link className="btn mt-2" to={`${home}/${t.shop_id}?tab=orders`}>Answer at {names[t.shop_id] ?? 'the shop'}</Link>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title="Shops">
        {data.shops.length
          ? <ul className="grid gap-2 md:grid-cols-2">{data.shops.map((s) => <ShopCard key={s.id} s={s} to={`${home}/${s.id}`} dm />)}</ul>
          : <p className="text-ink-soft">No shops yet. Make one below.</p>}
      </Section>
      <Section title="New shop">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
          e.preventDefault();
          void m.run(() => post<Shop>(`/api/campaigns/${cid}/shops`, { name: name.trim(), location_id: loc ? Number(loc) : null }))
            .then((r) => { if (r) { setName(''); setLoc(''); } });
        }}>
          <div className="min-w-[12rem] flex-1">
            <label className="label" htmlFor="shop-name">Shop name</label>
            <input id="shop-name" className="field mt-1" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="min-w-[10rem]">
            <label className="label" htmlFor="shop-loc">Location (optional)</label>
            <select id="shop-loc" className="field mt-1" value={loc} onChange={(e) => setLoc(e.target.value)}>
              <option value="">None</option>
              {data.choices.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>
          <button className="btn btn-primary" disabled={!name.trim() || m.busy}><Icon name="plus" size={18} /> Create shop</button>
        </form>
        <ErrorText>{m.error}</ErrorText>
      </Section>
    </div>
  );
}

// ---- DM: one shop ---------------------------------------------------------------------------------------------

type DmTab = 'stock' | 'buys' | 'trade' | 'orders' | 'details';

function DmShopPage({ cid, sid, home }: { cid: number; sid: number; home: string }) {
  const url = `/api/campaigns/${cid}/shops/${sid}`;
  const { data: shop, error } = useQuery<Shop>(url, { pollMs: 20000 });
  const choices = useQuery<DmView>(`/api/campaigns/${cid}/addons/${SHOP}`).data?.choices;
  const [search] = useSearchParams();
  const [tab, setTab] = useState<DmTab>((search.get('tab') as DmTab | null) ?? 'stock');
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!shop || !choices) return <Loading />;
  const pending = shop.trades.filter((t) => t.status === 'pending').length;
  return (
    <div className="space-y-3">
      <Link to={home} className="btn btn-ghost -ml-2 text-sm"><Icon name="back" size={16} /> All shops</Link>
      <PageHeader title={shop.name}
        subtitle={[shop.location, shop.employees.map((e) => e.name).join(', ')].filter(Boolean).join(' · ') || undefined}
        actions={<span className="chip">{shop.visible_to_players ? 'Players see it' : 'Hidden from players'}</span>} />
      <Tabs label="Shop" value={tab} onChange={setTab} tabs={[
        { id: 'stock', label: `Stock (${shop.stock_count})` },
        { id: 'buys', label: `Buys (${shop.buy_list.length})` },
        { id: 'trade', label: 'Trade' },
        { id: 'orders', label: pending ? `Orders (${pending} waiting)` : 'Orders' },
        { id: 'details', label: 'Details' },
      ]} />
      {tab === 'stock' && <DmStock cid={cid} url={url} shop={shop} choices={choices} />}
      {tab === 'buys' && <DmBuys url={url} shop={shop} choices={choices} />}
      {tab === 'trade' && <DmTrade cid={cid} shop={shop} choices={choices} />}
      {tab === 'orders' && <DmOrders cid={cid} shop={shop} choices={choices} />}
      {tab === 'details' && <DmDetails url={url} shop={shop} choices={choices} home={home} />}
    </div>
  );
}

function CoinsOnHand({ url, shop, currencies }: { url: string; shop: Shop; currencies: Currency[] }) {
  const m = useMutation();
  const [edit, setEdit] = useState<Record<string, string> | null>(null);
  const sorted = coinsInUse(currencies, (a) => !!shop.coins?.[a]);
  return (
    <Section title="Coins on hand" actions={edit ? undefined : (
      <button type="button" className="btn" onClick={() => setEdit(Object.fromEntries(sorted.map((c) => [c.abbreviation, String(shop.coins?.[c.abbreviation] ?? 0)])))}>
        <Icon name="edit" size={18} /> Set coins
      </button>
    )}>
      {!edit ? <p className="text-lg font-semibold">{formatCoins(shop.coins ?? {}, currencies)}</p> : (
        <form onSubmit={(e) => {
          e.preventDefault();
          const coins = Object.fromEntries(Object.entries(edit).map(([a, n]) => [a, Number(n) || 0]));
          void m.run(() => put(`${url}/coins`, { coins })).then((r) => { if (r) setEdit(null); });
        }}>
          <div className="flex flex-wrap gap-1.5">
            {sorted.map((c) => (
              <div key={c.id} className="w-20">
                <label className="label" htmlFor={`shop-coin-${c.abbreviation}`} title={c.name}>{c.abbreviation}</label>
                <input id={`shop-coin-${c.abbreviation}`} className="field mt-0.5" inputMode="numeric" value={edit[c.abbreviation] ?? ''}
                  onChange={(e) => setEdit({ ...edit, [c.abbreviation]: e.target.value.replace(/[^0-9]/g, '') })} />
              </div>
            ))}
          </div>
          <div className="mt-2 flex gap-2">
            <button className="btn btn-primary" disabled={m.busy}>Save coins</button>
            <button type="button" className="btn" onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </form>
      )}
      <p className="mt-1 text-xs text-ink-soft">{shop.show_coins ? 'Players can see this.' : 'Only you see this (change it on Details).'}</p>
      <ErrorText>{m.error}</ErrorText>
    </Section>
  );
}

function StockRow({ url, item, choices }: { url: string; item: StockItem; choices: Choices }) {
  const m = useMutation();
  const [mode, setMode] = useState<'' | 'edit'>('');
  const [qty, setQty] = useState(String(item.quantity));
  const [price, setPrice] = useState<Price>({ amount: item.price_cp, currency: 'cp' });
  return (
    <li className="rounded-lg border border-rule p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold">{item.name}{item.user_created ? <span className="chip ml-2 text-xs">User-created</span> : null}</p>
          <p className="text-sm text-ink-soft">{[`${item.quantity} in stock`, `${item.price} each`, item.rarity, item.type].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="flex flex-wrap gap-1">
          <button type="button" className="btn" aria-pressed={mode === 'edit'} onClick={() => setMode(mode === 'edit' ? '' : 'edit')}><Icon name="edit" size={16} /> Edit</button>
          <button type="button" className="btn btn-ghost" aria-label={`Remove ${item.name} from stock`} disabled={m.busy}
            onClick={() => { if (confirm(`Remove ${item.name} from the shop's stock?`)) void m.run(() => del(`${url}/stock/${item.id}`)); }}>
            <Icon name="trash" size={16} />
          </button>
        </div>
      </div>
      {mode === 'edit' && (
        <form className="mt-2 flex flex-wrap items-end gap-2 border-t border-rule pt-2" onSubmit={(e) => {
          e.preventDefault();
          void m.run(() => patch(`${url}/stock/${item.id}`, { quantity: Number(qty), price })).then((r) => { if (r) setMode(''); });
        }}>
          <div className="w-24">
            <label className="label" htmlFor={`q-${item.id}`}>Quantity</label>
            <input id={`q-${item.id}`} className="field mt-0.5" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^0-9]/g, ''))} />
          </div>
          <PriceInput idBase={`p-${item.id}`} currencies={choices.currencies} value={price} onChange={setPrice} label="Price each" />
          <button className="btn btn-primary" disabled={m.busy || !Number(qty) || !okPrice(price)}>Save</button>
        </form>
      )}
      <ErrorText>{m.error}</ErrorText>
    </li>
  );
}

type GenOptions = {
  shop_types: { id: string; name: string; rarity: string }[]; wealth: { id: string; name: string; cash_gp: number[]; stock_gp: number[] }[];
  location_types: { id: string; name: string }[]; rarities: string[]; cultures: { id: string; name: string; description: string }[];
};
type GenLine = { key: string; name: string; group: string; quantity: number; unit_value_cp: number; price: string; library_price: string; rarity: string; user_created: boolean };
type Generated = { lines: GenLine[]; coins: Coins; max_rarity: string; stock_value: string; target_value: string; culture: string | null };

/** Generate a stock list from the shop tables (shop type, wealth, location type, rarity access), look it over, then
 * keep it: it is added to (or replaces) the stock, and can set the coins on hand. */
function Generator({ cid, url, shop, currencies }: { cid: number; url: string; shop: Shop; currencies: Currency[] }) {
  const opts = useQuery<GenOptions>(`/api/campaigns/${cid}/addons/${SHOP}/generator`).data;
  const g0 = shop.generator;
  const [shopType, setShopType] = useState(g0?.shop_type ?? 'general');
  const [wealth, setWealth] = useState(g0?.wealth ?? 'modest');
  const [locType, setLocType] = useState(g0?.location_type ?? 'town');
  const [rarity, setRarity] = useState(g0?.max_rarity ?? '');
  const [mixPacks, setMixPacks] = useState(g0?.mix_packs ?? false);
  const [culture, setCulture] = useState(g0?.culture ?? '');
  const [usedCulture, setUsedCulture] = useState<string | null>(null);
  const [result, setResult] = useState<Generated | null>(null);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [replace, setReplace] = useState(shop.stock.length === 0);
  const [setTill, setSetTill] = useState(true);
  const m = useMutation();
  if (!opts) return <Loading />;
  const gen = () => void m.run(() => post<Generated>(`${url}/generate`, {
    shop_type: shopType, wealth, location_type: locType, max_rarity: rarity || null, mix_packs: mixPacks, culture: culture || null,
  })).then((r) => { if (r) { setResult(r); setUsedCulture(culture || null); setQty(Object.fromEntries(r.lines.map((l) => [l.key, l.quantity]))); } });
  const kept = result?.lines.filter((l) => (qty[l.key] ?? 0) > 0) ?? [];
  const select = (id: string, label: string, value: string, set: (v: string) => void, options: { id: string; name: string }[]) => (
    <div className="min-w-[10rem] flex-1">
      <label className="label" htmlFor={id}>{label}</label>
      <select id={id} className="field mt-1" value={value} onChange={(e) => set(e.target.value)}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </div>
  );
  const typeRarity = opts.shop_types.find((t) => t.id === shopType)?.rarity;
  return (
    <Section title="Generate inventory">
      <div className="flex flex-wrap items-end gap-2">
        {select('gen-type', 'Shop type', shopType, setShopType, opts.shop_types)}
        {select('gen-loc', 'Location type', locType, setLocType, opts.location_types)}
        {select('gen-wealth', 'Shop wealth', wealth, setWealth, opts.wealth)}
        {select('gen-rarity', 'Rarity access', rarity, setRarity, [
          { id: '', name: `Auto (${typeRarity === 'None' ? 'no magic' : `~${typeRarity}`})` },
          ...opts.rarities.map((r) => ({ id: r, name: r === 'None' ? 'No magic items' : `Up to ${r}` })),
        ])}
        {select('gen-culture', 'Culture (optional)', culture, setCulture, [{ id: '', name: 'None' }, ...opts.cultures])}
      </div>
      {culture && <p className="mt-1 text-sm text-ink-soft">{opts.cultures.find((c) => c.id === culture)?.description} It changes what is stocked and the prices.</p>}
      {(() => {
        const w = opts.wealth.find((x) => x.id === wealth);
        return w ? <p className="mt-1 text-sm text-ink-soft">{w.name}: stock worth {w.stock_gp[0]}–{w.stock_gp[1]} gp, {w.cash_gp[0]}–{w.cash_gp[1]} gp on hand, before the location scales them.</p> : null;
      })()}
      <label className="mt-2 flex min-h-[44px] items-center gap-2">
        <input type="checkbox" className="h-5 w-5" checked={mixPacks} onChange={(e) => setMixPacks(e.target.checked)} /> Mix in my content-pack items
      </label>
      <p className="text-xs text-ink-soft">Wealth sets the coins on hand and the stock’s gold value; the location type scales them and moves rarity access a step. The shop tables are original to this app; every item is from the SRD 5.2.1 Library and priced from it.</p>
      <button type="button" className="btn btn-primary mt-2" disabled={m.busy} onClick={gen}><Icon name="star" size={18} /> {result ? 'Generate again' : 'Generate'}</button>
      <ErrorText>{m.error}</ErrorText>
      {result && (
        <div className="mt-3 space-y-2 border-t border-rule pt-3">
          <p className="font-semibold">{result.culture ? `${result.culture} · ` : ''}Stock worth {result.stock_value} · coins on hand {formatCoins(result.coins, currencies)} · rarity up to {result.max_rarity === 'None' ? 'no magic' : result.max_rarity}</p>
          <ul className="space-y-1">
            {result.lines.map((l) => (
              <li key={l.key} className="flex flex-wrap items-center gap-2 rounded-lg border border-rule px-2 py-1">
                <span className="min-w-0 flex-1">
                  <span className="font-semibold">{l.name}</span>{l.user_created ? <span className="chip ml-2 text-xs">User-created</span> : null}
                  <span className="block text-xs text-ink-soft">{[`${l.price} each`, l.library_price ? `Library ${l.library_price}` : '', l.rarity, l.group].filter(Boolean).join(' · ')}</span>
                </span>
                <label className="sr-only" htmlFor={`gq-${l.key}`}>Quantity of {l.name}</label>
                <input id={`gq-${l.key}`} className="field w-20" inputMode="numeric" value={String(qty[l.key] ?? 0)}
                  onChange={(e) => setQty({ ...qty, [l.key]: Number(e.target.value.replace(/[^0-9]/g, '')) || 0 })} />
                <button type="button" className="btn btn-ghost" aria-label={`Leave out ${l.name}`} onClick={() => setQty({ ...qty, [l.key]: 0 })}><Icon name="close" size={16} /></button>
              </li>
            ))}
          </ul>
          <label className="flex min-h-[44px] items-center gap-2">
            <input type="checkbox" className="h-5 w-5" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Replace the current stock (otherwise add to it)
          </label>
          <label className="flex min-h-[44px] items-center gap-2">
            <input type="checkbox" className="h-5 w-5" checked={setTill} onChange={(e) => setSetTill(e.target.checked)} /> Set the coins on hand to {formatCoins(result.coins, currencies)}
          </label>
          <button type="button" className="btn btn-primary" disabled={m.busy || !kept.length}
            onClick={() => void m.run(() => post(`${url}/stock/bulk`, {
              lines: kept.map((l) => ({ key: l.key, quantity: qty[l.key] })), replace, coins: setTill ? result.coins : null, culture: usedCulture,
            })).then((r) => { if (r) setResult(null); })}>
            <Icon name="check" size={18} /> Stock the shop ({kept.length} {kept.length === 1 ? 'line' : 'lines'})
          </button>
        </div>
      )}
    </Section>
  );
}

function DmStock({ cid, url, shop, choices }: { cid: number; url: string; shop: Shop; choices: Choices }) {
  const m = useMutation();
  const [picked, setPicked] = useState<{ key: string; name: string } | null>(null);
  const [qty, setQty] = useState('1');
  const [usePrice, setUsePrice] = useState(false);
  const [price, setPrice] = useState<Price>({ amount: 1, currency: 'gp' });
  const [own, setOwn] = useState('');
  const [ownPrice, setOwnPrice] = useState<Price>({ amount: 1, currency: 'gp' });
  const [ownQty, setOwnQty] = useState('1');
  return (
    <div className="space-y-3">
      <Section title="Stock">
        {shop.stock.length
          ? <ul className="space-y-2">{shop.stock.map((i) => <StockRow key={`${i.id}-${i.quantity}-${i.price_cp}`} url={url} item={i} choices={choices} />)}</ul>
          : <p className="text-ink-soft">Nothing in stock. Add items below.</p>}
      </Section>
      <CoinsOnHand url={url} shop={shop} currencies={choices.currencies} />
      <Generator cid={cid} url={url} shop={shop} currencies={choices.currencies} />
      <div className="grid gap-3 lg:grid-cols-2">
        <Section title="Add from the Library">
          {!picked ? <LibrarySearch id="stock-srd" label="Search SRD and content-pack items" busy={m.busy} onPick={(key, name) => setPicked({ key, name })} /> : (
            <form className="space-y-2" onSubmit={(e) => {
              e.preventDefault();
              void m.run(() => post(`${url}/stock`, { srd_key: picked.key, quantity: Number(qty), price: usePrice ? price : null }))
                .then((r) => { if (r) { setPicked(null); setQty('1'); setUsePrice(false); } });
            }}>
              <p className="font-semibold">{picked.name}</p>
              <div className="w-24">
                <label className="label" htmlFor="stock-qty">Quantity</label>
                <input id="stock-qty" className="field mt-0.5" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^0-9]/g, ''))} />
              </div>
              <label className="flex min-h-[44px] items-center gap-2">
                <input type="checkbox" className="h-5 w-5" checked={usePrice} onChange={(e) => setUsePrice(e.target.checked)} /> Set my own price (otherwise the Library cost)
              </label>
              {usePrice && <PriceInput idBase="stock-price" currencies={choices.currencies} value={price} onChange={setPrice} label="Price each" />}
              <div className="flex gap-2">
                <button className="btn btn-primary" disabled={m.busy || !Number(qty) || (usePrice && !okPrice(price))}>Add to stock</button>
                <button type="button" className="btn" onClick={() => setPicked(null)}>Cancel</button>
              </div>
            </form>
          )}
        </Section>
        <Section title="Add your own item">
          <form className="space-y-2" onSubmit={(e) => {
            e.preventDefault();
            void m.run(() => post(`${url}/stock`, { name: own.trim(), quantity: Number(ownQty), price: ownPrice }))
              .then((r) => { if (r) { setOwn(''); setOwnQty('1'); } });
          }}>
            <div>
              <label className="label" htmlFor="stock-own">Name</label>
              <input id="stock-own" className="field mt-1" maxLength={200} value={own} onChange={(e) => setOwn(e.target.value)} />
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="w-24">
                <label className="label" htmlFor="stock-own-qty">Quantity</label>
                <input id="stock-own-qty" className="field mt-0.5" inputMode="numeric" value={ownQty} onChange={(e) => setOwnQty(e.target.value.replace(/[^0-9]/g, ''))} />
              </div>
              <PriceInput idBase="stock-own-price" currencies={choices.currencies} value={ownPrice} onChange={setOwnPrice} label="Price each" />
            </div>
            <button className="btn btn-primary" disabled={m.busy || !own.trim() || !Number(ownQty) || !okPrice(ownPrice)}>Add to stock</button>
            <p className="text-xs text-ink-soft">Items you write yourself are labelled User-created.</p>
          </form>
        </Section>
      </div>
      <ErrorText>{m.error}</ErrorText>
    </div>
  );
}

function BuyRow({ url, e, currencies }: { url: string; e: BuyEntry; currencies: Currency[] }) {
  const m = useMutation();
  const [edit, setEdit] = useState(false);
  const [price, setPrice] = useState<Price>({ amount: e.price_cp, currency: 'cp' });
  const [note, setNote] = useState(e.note);
  return (
    <li className="rounded-lg border border-rule p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{e.name}{e.user_created ? <span className="chip ml-2 text-xs">User-created</span> : null}</p>
          <p className="text-sm text-ink-soft">Pays {e.price} each{e.note ? ` · ${e.note}` : ''}</p>
        </div>
        <div className="flex gap-1">
          <button type="button" className="btn" aria-pressed={edit} onClick={() => setEdit(!edit)}><Icon name="edit" size={16} /> Edit</button>
          <button type="button" className="btn btn-ghost" aria-label={`Remove ${e.name} from the buy list`} disabled={m.busy}
            onClick={() => void m.run(() => del(`${url}/buy-list/${e.id}`))}><Icon name="trash" size={16} /></button>
        </div>
      </div>
      {edit && (
        <form className="mt-2 flex flex-wrap items-end gap-2 border-t border-rule pt-2" onSubmit={(ev) => {
          ev.preventDefault();
          void m.run(() => patch(`${url}/buy-list/${e.id}`, { price, note })).then((r) => { if (r) setEdit(false); });
        }}>
          <PriceInput idBase={`b-${e.id}`} currencies={currencies} value={price} onChange={setPrice} label="Pays each" />
          <div className="min-w-[10rem] flex-1">
            <label className="label" htmlFor={`bn-${e.id}`}>Note</label>
            <input id={`bn-${e.id}`} className="field mt-0.5" maxLength={500} value={note} onChange={(ev) => setNote(ev.target.value)} />
          </div>
          <button className="btn btn-primary" disabled={m.busy || !okPrice(price)}>Save</button>
        </form>
      )}
      <ErrorText>{m.error}</ErrorText>
    </li>
  );
}

function DmBuys({ url, shop, choices }: { url: string; shop: Shop; choices: Choices }) {
  const m = useMutation();
  const [picked, setPicked] = useState<{ key: string | null; name: string } | null>(null);
  const [typed, setTyped] = useState('');
  const [price, setPrice] = useState<Price>({ amount: 1, currency: 'gp' });
  const [note, setNote] = useState('');
  return (
    <div className="space-y-3">
      <Section title="What this shop buys">
        {shop.buy_list.length
          ? <ul className="space-y-2">{shop.buy_list.map((e) => <BuyRow key={`${e.id}-${e.price_cp}-${e.note}`} url={url} e={e} currencies={choices.currencies} />)}</ul>
          : <p className="text-ink-soft">The buy list is empty: the shop names no prices. On the Trade tab you can still buy from a character at a price you choose.</p>}
      </Section>
      <Section title="Add to the buy list">
        {!picked ? (
          <div className="grid gap-3 lg:grid-cols-2">
            <LibrarySearch id="buy-srd" label="Search the Library" busy={m.busy} onPick={(key, name) => setPicked({ key, name })} />
            <form onSubmit={(e) => { e.preventDefault(); if (typed.trim()) setPicked({ key: null, name: typed.trim() }); }}>
              <label className="label" htmlFor="buy-own">Or type a name (User-created)</label>
              <div className="mt-1 flex gap-2">
                <input id="buy-own" className="field" maxLength={200} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="e.g. Wolf pelt" />
                <button className="btn" disabled={!typed.trim()}>Next</button>
              </div>
            </form>
          </div>
        ) : (
          <form className="space-y-2" onSubmit={(e) => {
            e.preventDefault();
            void m.run(() => post(`${url}/buy-list`, { srd_key: picked.key, name: picked.name, price, note }))
              .then((r) => { if (r) { setPicked(null); setTyped(''); setNote(''); } });
          }}>
            <p className="font-semibold">{picked.name}</p>
            <PriceInput idBase="buy-price" currencies={choices.currencies} value={price} onChange={setPrice} label="Pays each" />
            <div>
              <label className="label" htmlFor="buy-note">Note (optional)</label>
              <input id="buy-note" className="field mt-1" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. only undamaged" />
            </div>
            <div className="flex gap-2">
              <button className="btn btn-primary" disabled={m.busy || !okPrice(price)}>Add</button>
              <button type="button" className="btn" onClick={() => setPicked(null)}>Cancel</button>
            </div>
          </form>
        )}
        <ErrorText>{m.error}</ErrorText>
      </Section>
    </div>
  );
}

function PendingCard({ cid, t, currencies }: { cid: number; t: Trade; currencies: Currency[] }) {
  const m = useMutation();
  const live = t.live;
  const broke = !!live && !live.can_afford;
  const [settle, setSettle] = useState(!broke);
  const [note, setNote] = useState('');
  const [prices, setPrices] = useState<Record<number, Price>>({});
  const unpriced = t.lines.filter((l) => l.side === 'sell' && l.unit_price_cp == null);
  const pricesOk = unpriced.every((l) => prices[l.item_id] && okPrice(prices[l.item_id]!));
  return (
    <li className={`card space-y-2 p-3 ${broke ? 'border-2 border-bad' : ''}`}>
      {broke && (
        <p className="rounded-md bg-bad px-2 py-1 text-lg font-extrabold uppercase tracking-wide text-white">
          Not enough money: {t.player} is short {live.short} (has {live.wallet})
        </p>
      )}
      {live && !live.shop_can_pay && (
        <p className="rounded-md bg-paper-2 px-2 py-1 font-bold">
          The shop is short {live.shop_short}.{t.cap_to_shop ? ' The player accepts whatever it has on hand.' : ''}
        </p>
      )}
      <TradeSummary t={t} />
      {unpriced.map((l) => (
        <PriceInput key={l.item_id} idBase={`ap-${t.id}-${l.item_id}`} currencies={currencies} label={`Price each: ${l.name}`}
          value={prices[l.item_id] ?? { amount: NaN, currency: 'gp' }} onChange={(p) => setPrices({ ...prices, [l.item_id]: p })} />
      ))}
      <label className="flex min-h-[44px] items-center gap-2">
        <input type="checkbox" className="h-5 w-5" checked={settle} onChange={(e) => setSettle(e.target.checked)} />
        Move the coins{broke ? ' (untick to let it through as an exception)' : ''}
      </label>
      <label className="label" htmlFor={`an-${t.id}`}>Note to the player (optional)</label>
      <input id={`an-${t.id}`} className="field" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={m.busy || !pricesOk}
          onClick={() => void m.run(() => post(`/api/campaigns/${cid}/shop-trades/${t.id}/approve`, { settle, dm_note: note, prices }))}>
          <Icon name="check" size={18} /> Approve
        </button>
        <button type="button" className="btn btn-danger" disabled={m.busy}
          onClick={() => void m.run(() => post(`/api/campaigns/${cid}/shop-trades/${t.id}/reject`, { dm_note: note }))}>Turn down</button>
      </div>
      <ErrorText>{m.error}</ErrorText>
    </li>
  );
}

function DmOrders({ cid, shop, choices }: { cid: number; shop: Shop; choices: Choices }) {
  const m = useMutation();
  const pending = shop.trades.filter((t) => t.status === 'pending');
  const done = shop.trades.filter((t) => t.status !== 'pending');
  return (
    <div className="space-y-3">
      <Section title={`Orders awaiting you (${pending.length})`}>
        {pending.length ? <ul className="space-y-2">{pending.map((t) => <PendingCard key={t.id} cid={cid} t={t} currencies={choices.currencies} />)}</ul>
          : <p className="text-ink-soft">No orders are waiting.</p>}
      </Section>
      <Section title="Trade history">
        {done.length ? (
          <ul className="space-y-2">
            {done.map((t) => (
              <li key={t.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-rule p-3">
                <div><TradeSummary t={t} /><span className="chip mt-1 text-xs">{STATUS[t.status]}</span></div>
                <button type="button" className="btn btn-ghost" aria-label="Delete this record" disabled={m.busy}
                  onClick={() => void m.run(() => del(`/api/campaigns/${cid}/shop-trades/${t.id}`))}><Icon name="trash" size={16} /></button>
              </li>
            ))}
          </ul>
        ) : <p className="text-ink-soft">No trades yet. Use the Trade tab to trade with a character.</p>}
        <ErrorText>{m.error}</ErrorText>
      </Section>
    </div>
  );
}

const goodsOf = (stock: StockItem[]) => stock.map((i) => ({
  id: i.id, name: i.name, quantity: i.quantity, price: `${i.price} each`, detail: [i.rarity, i.requires_attunement ? 'attunement' : ''].filter(Boolean).join(', '),
}));

/** The DM's barter screen: pick the character (or the party fund), then trade; it goes through at once. */
function DmTrade({ cid, shop, choices }: { cid: number; shop: Shop; choices: Choices }) {
  const [who, setWho] = useState('');
  const playerId = who === 'party' ? null : who ? Number(who) : undefined;
  const own = useQuery<Sellable[]>(who ? `/api/campaigns/${cid}/shops/${shop.id}/sellable${who === 'party' ? '' : `?player_id=${who}`}` : null).data ?? [];
  const label = who === 'party' ? 'Party fund' : choices.players.find((p) => String(p.id) === who)?.name ?? '';
  return (
    <div className="space-y-3">
      <div className="max-w-xs">
        <label className="label" htmlFor="trade-who">Trade with</label>
        <select id="trade-who" className="field mt-1" value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">Choose a character…</option>
          {choices.players.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="party">Party fund</option>
        </select>
      </div>
      {playerId !== undefined && (
        <Barter key={who} dm quoteUrl={`/api/campaigns/${cid}/shops/${shop.id}/quote`} quoteExtra={{ player_id: playerId }}
          goods={goodsOf(shop.stock)} own={own} ownLabel={`${label}’s items`} currencies={choices.currencies}
          onSend={(p: Picks, o: SendOptions) => post(`/api/campaigns/${cid}/shops/${shop.id}/trades`, {
            ...p, player_id: playerId, settle: o.settle, take_what_shop_has: o.take_what_shop_has, prices: o.prices,
          }).then(() => invalidate())} />
      )}
    </div>
  );
}

function DmDetails({ url, shop, choices, home }: { url: string; shop: Shop; choices: Choices; home: string }) {
  const m = useMutation();
  const navigate = useNavigate();
  const [name, setName] = useState(shop.name);
  const [description, setDescription] = useState(shop.description);
  const [dmNotes, setDmNotes] = useState(shop.dm_notes ?? '');
  const [loc, setLoc] = useState(shop.location_id ? String(shop.location_id) : '');
  const [staff, setStaff] = useState<number[]>(shop.employee_ids ?? []);
  const [visible, setVisible] = useState(!!shop.visible_to_players);
  const [showCoins, setShowCoins] = useState(shop.show_coins);
  const npcName = Object.fromEntries(choices.npcs.map((n) => [n.id, n.name]));
  return (
    <Section title="Details">
      <form className="space-y-3" onSubmit={(e) => {
        e.preventDefault();
        void m.run(() => patch(url, {
          name: name.trim(), description, dm_notes: dmNotes, employee_ids: staff, visible_to_players: visible, show_coins: showCoins,
          ...(loc ? { location_id: Number(loc) } : { clear_location: true }),
        }));
      }}>
        <div>
          <label className="label" htmlFor="sd-name">Shop name</label>
          <input id="sd-name" className="field mt-1" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="sd-loc">Location (optional)</label>
          <select id="sd-loc" className="field mt-1" value={loc} onChange={(e) => setLoc(e.target.value)}>
            <option value="">None</option>
            {choices.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="sd-staff">Employees (optional, from your NPCs)</label>
          <ul className="my-1 flex flex-wrap gap-1.5">
            {staff.map((id) => (
              <li key={id}>
                <button type="button" className="chip min-h-[44px]" aria-label={`Remove ${npcName[id] ?? 'NPC'}`} onClick={() => setStaff(staff.filter((x) => x !== id))}>
                  {npcName[id] ?? 'NPC'} <Icon name="close" size={14} />
                </button>
              </li>
            ))}
          </ul>
          <select id="sd-staff" className="field" value="" onChange={(e) => { const id = Number(e.target.value); if (id && !staff.includes(id)) setStaff([...staff, id]); }}>
            <option value="">Add an employee…</option>
            {choices.npcs.filter((n) => !staff.includes(n.id)).map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="sd-desc">Description (players see this)</label>
          <textarea id="sd-desc" className="field mt-1" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="sd-notes">DM notes (only you)</label>
          <textarea id="sd-notes" className="field mt-1" rows={3} value={dmNotes} onChange={(e) => setDmNotes(e.target.value)} />
        </div>
        <label className="flex min-h-[44px] items-center gap-2">
          <input type="checkbox" className="h-5 w-5" checked={visible} onChange={(e) => setVisible(e.target.checked)} /> Players can see this shop
        </label>
        <label className="flex min-h-[44px] items-center gap-2">
          <input type="checkbox" className="h-5 w-5" checked={showCoins} onChange={(e) => setShowCoins(e.target.checked)} /> Players can see its coins on hand
        </label>
        <p className="text-xs text-ink-soft">Players see the location only once it is revealed, and only employees they have met.</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary" disabled={m.busy || !name.trim()}>Save details</button>
          <button type="button" className="btn btn-danger" disabled={m.busy} onClick={() => {
            if (confirm(`Delete ${shop.name}? Its stock, coins and trade records are removed.`)) {
              void m.run(async () => { await del(url); return true; }).then((ok) => { if (ok) navigate(home); });
            }
          }}><Icon name="trash" size={18} /> Delete shop</button>
        </div>
        <ErrorText>{m.error}</ErrorText>
      </form>
    </Section>
  );
}

// ---- Players --------------------------------------------------------------------------------------------------

function PlayerShops({ cid, pid, home }: { cid: number; pid: number; home: string }) {
  const { data, error } = useQuery<PlayerView>(`${addonBase(cid, pid)}/addons/${SHOP}`, { pollMs: 20000 });
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  const names = Object.fromEntries(data.shops.map((s) => [s.id, s.name]));
  return (
    <div className="space-y-4">
      <PageHeader title={data.title} subtitle="Trade with a merchant: pick what to buy and sell, then send the order. The DM approves every trade." />
      <Section title="Shops">
        {data.shops.length
          ? <ul className="grid gap-2 md:grid-cols-2">{data.shops.map((s) => <ShopCard key={s.id} s={s} to={`${home}/${s.id}`} dm={false} />)}</ul>
          : <p className="text-ink-soft">No shops are open to you yet.</p>}
      </Section>
      {data.trades.length > 0 && (
        <Section title="My orders">
          <ul className="space-y-2">
            {data.trades.map((t) => (
              <li key={t.id} className="rounded-lg border border-rule p-3">
                <TradeSummary t={t} />
                <p className="text-sm"><span className="chip">{STATUS[t.status]}</span> at {names[t.shop_id] ?? 'a shop'}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

type PlayerTab = 'trade' | 'buys' | 'mine';

function PlayerShopPage({ cid, pid, sid, home }: { cid: number; pid: number; sid: number; home: string }) {
  const base = addonBase(cid, pid);
  const { data: shop, error } = useQuery<PlayerShop>(`${base}/shops/${sid}`, { pollMs: 20000 });
  const [tab, setTab] = useState<PlayerTab>('trade');
  const m = useMutation();
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!shop) return <Loading />;
  const pending = shop.trades.filter((t) => t.status === 'pending').length;
  return (
    <div className="space-y-3">
      <Link to={home} className="btn btn-ghost -ml-2 text-sm"><Icon name="back" size={16} /> All shops</Link>
      <PageHeader title={shop.name} subtitle={[shop.location, shop.employees.map((e) => e.name).join(', ')].filter(Boolean).join(' · ') || undefined} />
      {shop.description && <p className="whitespace-pre-line">{shop.description}</p>}
      {shop.coins && <p className="text-sm text-ink-soft">The merchant’s coins: {formatCoins(shop.coins)}</p>}
      <Tabs label="Shop" value={tab} onChange={setTab} tabs={[
        { id: 'trade', label: 'Trade' },
        { id: 'buys', label: 'What it buys' },
        { id: 'mine', label: pending ? `My orders (${pending})` : 'My orders' },
      ]} />
      {tab === 'trade' && (
        <Barter dm={false} quoteUrl={`${base}/shops/${sid}/quote`} goods={goodsOf(shop.stock)} own={shop.my_items} ownLabel="Your items" currencies={[]}
          onSend={(p: Picks, o: SendOptions) => post(`${base}/shops/${sid}/requests`, { ...p, note: o.note, take_what_shop_has: o.take_what_shop_has }).then(() => invalidate())} />
      )}
      {tab === 'buys' && (
        <Section title="What this shop buys">
          {shop.buy_list.length ? (
            <ul className="space-y-1">{shop.buy_list.map((e) => <li key={e.id}><strong>{e.name}</strong>: {e.price} each{e.note ? ` (${e.note})` : ''}</li>)}</ul>
          ) : <p className="text-ink-soft">The shop hasn’t named prices. You can still offer things; the DM sets the price.</p>}
        </Section>
      )}
      {tab === 'mine' && (
        <Section title="My orders">
          {shop.trades.length ? (
            <ul className="space-y-2">
              {shop.trades.map((t) => (
                <li key={t.id} className="rounded-lg border border-rule p-3">
                  <TradeSummary t={t} />
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="chip">{STATUS[t.status]}</span>
                    {t.status === 'pending' && t.requested_by_player && (
                      <button type="button" className="btn" disabled={m.busy} onClick={() => void m.run(() => post(`${base}/shop-trades/${t.id}/cancel`))}>Cancel order</button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="text-ink-soft">No orders yet.</p>}
          <ErrorText>{m.error}</ErrorText>
        </Section>
      )}
    </div>
  );
}
