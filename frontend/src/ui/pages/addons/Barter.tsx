import { useEffect, useState } from 'react';
import { post } from '@/api/client';
import type { Currency } from '@/api/types';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { ErrorText } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';
import { coinsInUse } from '@/ui/components/money';

/**
 * The barter screen. Four lists: the merchant's goods, then Buy and Sell in the middle, then the character's items.
 * Tapping a merchant item moves one into Buy; tapping one in Buy puts it back. The same for the character's items
 * and Sell. The running total at the top comes from the server's quote (negative: the character pays).
 * "Confirm trade" opens a confirmation before anything is sent.
 *   Player: the order goes to the DM (even one they can't afford: the DM sees it flagged).
 *   DM:     the trade goes through at once, with the DM's options (prices for unlisted items, coins or not).
 * Give it a new React key to empty the columns (the DM switching characters).
 * Desktop: the four lists side by side. Phone: Buy and Sell on top, the two inventories under them.
 */

export type BarterGood = { id: number; name: string; quantity: number; price: string; detail?: string };
export type BarterOwn = { id: number; name: string; quantity: number; offer: string; offer_cp: number | null };
export type Quote = {
  lines: { side: 'buy' | 'sell'; item_id: number; unit_price_cp: number | null }[];
  buy_total: string; sell_total: string; net_cp: number | null; total_cp: number; total: string; unpriced: number;
  wallet: string; can_afford: boolean; short: string; shop_can_pay: boolean; shop_short: string; shop_has: string;
};
export type Picks = { buy: { item_id: number; quantity: number }[]; sell: { item_id: number; quantity: number }[] };
export type Price = { amount: number; currency: string };
export type SendOptions = { note: string; take_what_shop_has: boolean; settle: boolean; prices: Record<number, Price> };

type Counts = Record<number, number>;
const toList = (c: Counts) => Object.entries(c).filter(([, n]) => n > 0).map(([id, n]) => ({ item_id: Number(id), quantity: n }));

export function Barter({ quoteUrl, quoteExtra, goods, own, ownLabel, dm, currencies, onSend }: {
  quoteUrl: string;
  quoteExtra?: Record<string, unknown>;
  goods: BarterGood[];
  own: BarterOwn[];
  ownLabel: string;
  dm: boolean;
  currencies: Currency[];
  onSend: (p: Picks, o: SendOptions) => Promise<unknown>;
}) {
  const [buy, setBuy] = useState<Counts>({});
  const [sell, setSell] = useState<Counts>({});
  const [quoted, setQuoted] = useState<{ body: string; quote?: Quote; error?: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState('');
  const [takeWhatShopHas, setTakeWhatShopHas] = useState(false);
  const [settle, setSettle] = useState(true);
  const [prices, setPrices] = useState<Record<number, Price>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');

  const picks: Picks = { buy: toList(buy), sell: toList(sell) };
  const empty = !picks.buy.length && !picks.sell.length;
  const body = JSON.stringify({ ...quoteExtra, ...picks });
  useEffect(() => {
    if (empty) return;
    let alive = true;
    post<Quote>(quoteUrl, JSON.parse(body))
      .then((q) => { if (alive) setQuoted({ body, quote: q }); })
      .catch((e: Error) => { if (alive) setQuoted({ body, error: e.message }); });
    return () => { alive = false; };
  }, [quoteUrl, body, empty]);
  // The quote for exactly what is in the columns now (an older one is kept while the new one loads).
  const quote = empty ? null : quoted?.quote ?? null;
  const quoteError = !empty && quoted?.body === body ? quoted.error ?? '' : '';

  const add = (set: typeof setBuy, id: number, max: number) => set((c) => ({ ...c, [id]: Math.min(max, (c[id] ?? 0) + 1) }));
  const back = (set: typeof setBuy, id: number) => set((c) => ({ ...c, [id]: Math.max(0, (c[id] ?? 0) - 1) }));
  const unpricedSells = own.filter((i) => (sell[i.id] ?? 0) > 0 && i.offer_cp == null);
  const pricesOk = !dm || unpricedSells.every((i) => prices[i.id] && !Number.isNaN(prices[i.id]!.amount));

  const send = async () => {
    setBusy(true); setError('');
    try {
      await onSend(picks, { note, take_what_shop_has: takeWhatShopHas, settle, prices });
      setBuy({}); setSell({}); setPrices({}); setNote(''); setTakeWhatShopHas(false); setSettle(true);
      setConfirming(false);
      setSent(dm ? 'Trade done.' : 'Order sent to the DM.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const total = quote?.total ?? '0';
  const positive = (quote?.total_cp ?? 0) > 0;
  const negative = (quote?.total_cp ?? 0) < 0;
  const who = dm ? 'They' : 'You';

  return (
    <div className="space-y-3">
      {/* The running total, pinned at the top while the lists scroll. */}
      <div className="sticky top-0 z-10 rounded-xl border-2 border-accent bg-card p-3 shadow-sm" aria-live="polite">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-ink-soft">Total</p>
            <p className={`font-display text-3xl font-bold ${negative ? 'text-bad' : positive ? 'text-good' : 'text-ink'}`} data-testid="barter-total">{total}</p>
            <p className="text-sm text-ink-soft">
              {negative ? `${who} pay ${total.replace(/^−/, '')}` : positive ? `${who} receive ${total.replace(/^\+/, '')}` : 'Even trade'}
              {quote?.unpriced ? ` · plus ${quote.unpriced} ${quote.unpriced === 1 ? 'item' : 'items'} the DM will price` : ''}
              {quote ? ` · ${dm ? 'their' : 'your'} coins: ${quote.wallet}` : ''}
            </p>
          </div>
          <button type="button" className="btn btn-primary" disabled={empty || busy || !!quoteError} onClick={() => { setSent(''); setConfirming(true); }}>
            <Icon name="check" size={18} /> Confirm trade
          </button>
        </div>
        {quote && !quote.can_afford && (
          <p role="alert" className="mt-2 rounded-md bg-bad px-2 py-1 font-bold text-white">
            Not enough money: {dm ? 'they are' : 'you are'} short {quote.short}.{dm ? '' : ' You can still send the order; the DM decides.'}
          </p>
        )}
        {quote && !quote.shop_can_pay && (
          <p role="alert" className="mt-2 rounded-md bg-paper-2 px-2 py-1 font-semibold">
            The merchant can’t pay it all: short {quote.shop_short} (has {quote.shop_has}).
          </p>
        )}
        {quoteError && <ErrorText>{quoteError}</ErrorText>}
        {sent && <p role="status" className="mt-2 font-semibold text-good">{sent}</p>}
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Column title="Merchant’s goods" className="order-3 lg:order-1">
          {goods.map((g) => {
            const left = g.quantity - (buy[g.id] ?? 0);
            return left > 0 ? (
              <ItemButton key={g.id} name={g.name} qty={left} price={g.price} detail={g.detail} label={`Buy ${g.name}`} onClick={() => add(setBuy, g.id, g.quantity)} />
            ) : null;
          })}
          {!goods.some((g) => g.quantity - (buy[g.id] ?? 0) > 0) && <Empty>{goods.length ? 'All in your Buy column.' : 'Nothing for sale.'}</Empty>}
        </Column>
        <Column title={`Buy${quote ? ` · ${quote.buy_total || '0'}` : ''}`} className="order-1 lg:order-2" accent>
          {goods.filter((g) => buy[g.id]).map((g) => (
            <ItemButton key={g.id} name={g.name} qty={buy[g.id]!} price={g.price} label={`Put back ${g.name}`} back onClick={() => back(setBuy, g.id)} />
          ))}
          {!picks.buy.length && <Empty>Tap the merchant’s goods to buy.</Empty>}
        </Column>
        <Column title={`Sell${quote ? ` · ${quote.sell_total || '0'}` : ''}`} className="order-2 lg:order-3" accent>
          {own.filter((i) => sell[i.id]).map((i) => (
            <div key={i.id}>
              <ItemButton name={i.name} qty={sell[i.id]!} price={i.offer || 'DM prices it'} label={`Put back ${i.name}`} back onClick={() => back(setSell, i.id)} />
              {dm && i.offer_cp == null && (
                <PriceInput idBase={`sp-${i.id}`} currencies={currencies} label="Price each" value={prices[i.id] ?? { amount: NaN, currency: 'gp' }}
                  onChange={(p) => setPrices({ ...prices, [i.id]: p })} />
              )}
            </div>
          ))}
          {!picks.sell.length && <Empty>Tap {dm ? 'their' : 'your'} items to sell.</Empty>}
        </Column>
        <Column title={ownLabel} className="order-4">
          {own.map((i) => {
            const left = i.quantity - (sell[i.id] ?? 0);
            return left > 0 ? (
              <ItemButton key={i.id} name={i.name} qty={left} price={i.offer ? `Sells for ${i.offer}` : 'Not on the buy list'} label={`Sell ${i.name}`}
                onClick={() => add(setSell, i.id, i.quantity)} />
            ) : null;
          })}
          {!own.some((i) => i.quantity - (sell[i.id] ?? 0) > 0) && <Empty>{own.length ? 'All in the Sell column.' : 'No items.'}</Empty>}
        </Column>
      </div>

      <BottomSheet open={confirming} onClose={() => setConfirming(false)} title={dm ? 'Make this trade?' : 'Send this order to the DM?'}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn" onClick={() => setConfirming(false)}>Go back</button>
            <button type="button" className="btn btn-primary" disabled={busy || !pricesOk} onClick={() => void send()}>
              {dm ? 'Yes, make the trade' : 'Yes, send the order'}
            </button>
          </div>
        }>
        <div className="space-y-2">
          <Summary goods={goods} own={own} buy={buy} sell={sell} />
          <p className="text-lg font-bold">Total: {total}</p>
          {quote && !quote.can_afford && (
            <p className="rounded-md bg-bad px-2 py-1 font-bold text-white">
              {dm ? `They are short ${quote.short}. Untick “Move the coins” to make an exception.` : `You are short ${quote.short}. The DM will see that and decide.`}
            </p>
          )}
          {quote && !quote.shop_can_pay && (
            <label className="flex min-h-[44px] items-center gap-2 font-semibold">
              <input type="checkbox" className="h-5 w-5" checked={takeWhatShopHas} onChange={(e) => setTakeWhatShopHas(e.target.checked)} />
              Accept what the merchant has ({quote.shop_has}) instead of the full {quote.total.replace(/^\+/, '')}
            </label>
          )}
          {dm ? (
            <label className="flex min-h-[44px] items-center gap-2">
              <input type="checkbox" className="h-5 w-5" checked={settle} onChange={(e) => setSettle(e.target.checked)} /> Move the coins
            </label>
          ) : (
            <>
              <label className="label" htmlFor="barter-note">Note to the DM (optional)</label>
              <input id="barter-note" className="field" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
            </>
          )}
          {dm && !pricesOk && <p className="text-sm text-bad">Give a price for each item the buy list doesn’t name.</p>}
          <ErrorText>{error}</ErrorText>
        </div>
      </BottomSheet>
    </div>
  );
}

function Summary({ goods, own, buy, sell }: { goods: BarterGood[]; own: BarterOwn[]; buy: Counts; sell: Counts }) {
  const b = goods.filter((g) => buy[g.id]);
  const s = own.filter((i) => sell[i.id]);
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <div>
        <p className="font-semibold">Buying</p>
        <ul className="text-sm">{b.length ? b.map((g) => <li key={g.id}>{buy[g.id]} × {g.name} ({g.price} each)</li>) : <li className="text-ink-soft">Nothing</li>}</ul>
      </div>
      <div>
        <p className="font-semibold">Selling</p>
        <ul className="text-sm">{s.length ? s.map((i) => <li key={i.id}>{sell[i.id]} × {i.name} ({i.offer || 'DM prices it'})</li>) : <li className="text-ink-soft">Nothing</li>}</ul>
      </div>
    </div>
  );
}

function Column({ title, children, className = '', accent }: { title: string; children: React.ReactNode; className?: string; accent?: boolean }) {
  return (
    <section aria-label={title.split(' · ')[0]} className={`flex min-w-0 flex-col rounded-xl border p-2 ${accent ? 'border-accent bg-paper-2' : 'border-rule bg-card'} ${className}`}>
      <h3 className="mb-1 break-words px-1 font-display font-semibold">{title}</h3>
      <div className="flex max-h-[28rem] flex-col gap-1 overflow-y-auto">{children}</div>
    </section>
  );
}

function ItemButton({ name, qty, price, detail, label, back, onClick }: {
  name: string; qty: number; price: string; detail?: string; label: string; back?: boolean; onClick: () => void;
}) {
  return (
    <button type="button" aria-label={`${label} (${qty})`} onClick={onClick}
      className={`flex min-h-[44px] w-full items-start justify-between gap-2 rounded-lg border px-2 py-1.5 text-left hover:border-accent focus-visible:border-accent ${back ? 'border-accent bg-card' : 'border-rule bg-paper'}`}>
      <span className="min-w-0">
        <span className="block break-words font-semibold">{name}</span>
        <span className="block text-xs text-ink-soft">{price}{detail ? ` · ${detail}` : ''}</span>
      </span>
      <span className="chip shrink-0">×{qty}</span>
    </button>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-1 py-2 text-sm text-ink-soft">{children}</p>;
}

export function PriceInput({ idBase, currencies, value, onChange, label = 'Price' }: {
  idBase: string; currencies: Currency[]; value: Price; onChange: (p: Price) => void; label?: string;
}) {
  return (
    <div className="flex items-end gap-1">
      <div className="w-24">
        <label className="label" htmlFor={`${idBase}-amt`}>{label}</label>
        <input id={`${idBase}-amt`} className="field mt-0.5" inputMode="decimal" value={Number.isNaN(value.amount) ? '' : String(value.amount)}
          onChange={(e) => onChange({ ...value, amount: e.target.value === '' ? NaN : Number(e.target.value.replace(/[^0-9.]/g, '')) })} />
      </div>
      <select aria-label={`${label} currency`} className="field w-auto" value={value.currency} onChange={(e) => onChange({ ...value, currency: e.target.value })}>
        {coinsInUse(currencies, (a) => a === value.currency).map((c) => <option key={c.id} value={c.abbreviation}>{c.abbreviation}</option>)}
      </select>
    </div>
  );
}
