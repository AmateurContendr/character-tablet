import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { del, patch, post, useMutation, useQuery } from '@/api/client';
import type { Currency } from '@/api/types';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { addonBase, CURRENCY } from './api';

type Row = { abbreviation: string; name: string; amount: string; whole: number; leftover_cp: string };

/**
 * The Currency add-on: which coins the campaign uses, custom currencies with an exchange rate, and a converter.
 * The DM manages; players see the currencies in use and the converter. Every number comes from the server.
 */
export default function CurrencyPage() {
  const params = useParams();
  const cid = Number(params.cid);
  const pid = params.pid ? Number(params.pid) : null;
  const dm = !pid;
  const base = `${addonBase(cid, pid)}/addons/${CURRENCY}`;
  const { data, error } = useQuery<{ currencies: Currency[] }>(base);
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  const list = data.currencies;
  return (
    <div className="space-y-4">
      <PageHeader title="Currency" subtitle={dm ? 'Coins in use, your own currencies, and a converter' : 'The currencies in this campaign'} />
      <Converter base={base} currencies={list.filter((c) => c.active)} />
      {dm ? <DmCurrencies cid={cid} list={list} /> : (
        <Section title="Currencies">
          <ul className="space-y-1">
            {list.map((c) => <li key={c.id}><strong>{c.name}</strong> ({c.abbreviation}) <span className="text-ink-soft">= {c.in_gp} gp</span></li>)}
          </ul>
        </Section>
      )}
    </div>
  );
}

function Converter({ base, currencies }: { base: string; currencies: Currency[] }) {
  const [amount, setAmount] = useState('1');
  const [from, setFrom] = useState('');
  const abbr = from || currencies.find((c) => c.abbreviation === 'gp')?.abbreviation || currencies[0]?.abbreviation || '';
  const ok = amount !== '' && Number(amount) >= 0 && abbr;
  const rows = useQuery<{ rows: Row[] }>(ok ? `${base}/convert?amount=${encodeURIComponent(amount)}&from_abbr=${encodeURIComponent(abbr)}` : null);
  return (
    <Section title="Converter">
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-28">
          <label className="label" htmlFor="conv-amount">Amount</label>
          <input id="conv-amount" className="field mt-1" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} />
        </div>
        <div className="min-w-[10rem]">
          <label className="label" htmlFor="conv-from">Of</label>
          <select id="conv-from" className="field mt-1" value={abbr} onChange={(e) => setFrom(e.target.value)}>
            {currencies.map((c) => <option key={c.id} value={c.abbreviation}>{c.name} ({c.abbreviation})</option>)}
          </select>
        </div>
      </div>
      <ErrorText>{rows.error}</ErrorText>
      {rows.data && (
        <table className="mt-3 w-full text-left text-sm">
          <thead><tr><th className="py-1">Is worth</th><th>Exactly</th><th>In whole coins</th></tr></thead>
          <tbody>
            {rows.data.rows.map((r) => (
              <tr key={r.abbreviation} className="border-t border-rule">
                <td className="py-1.5">{r.name}</td>
                <td>{r.amount} {r.abbreviation}</td>
                <td>{r.whole} {r.abbreviation}{r.leftover_cp !== '0' ? ` + ${r.leftover_cp} cp` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

function DmCurrencies({ cid, list }: { cid: number; list: Currency[] }) {
  const m = useMutation();
  const standard = list.filter((c) => c.standard);
  const custom = list.filter((c) => !c.standard);
  const blank = { name: '', abbreviation: '', rate: '', rate_coin: 'gp', convertible: true };
  const [d, setD] = useState(blank);
  return (
    <>
      <Section title="Coins in use">
        <p className="mb-2 text-sm text-ink-soft">
          Ticked coins show in purses and money forms. Unticked coins smaller than every ticked one still keep small change,
          shown as decimals (0.5 gp). Rates come from the SRD “Standard Exchange Rates” table.
        </p>
        <div className="flex flex-wrap gap-2">
          {standard.map((c) => (
            <label key={c.id} className="chip min-h-[44px] cursor-pointer">
              <input type="checkbox" checked={c.active} disabled={m.busy}
                onChange={(e) => void m.run(() => patch(`/api/currencies/${c.id}`, { active: e.target.checked }))} />
              {c.name} ({c.abbreviation})
            </label>
          ))}
        </div>
      </Section>
      <Section title="Your currencies">
        {custom.length ? (
          <table className="w-full text-left text-sm">
            <thead><tr><th className="py-1">Name</th><th>Abbr.</th><th>Worth</th><th>Changeable</th><th /></tr></thead>
            <tbody>
              {custom.map((c) => (
                <tr key={c.id} className="border-t border-rule">
                  <td className="py-1.5">{c.name} <span className="tag-custom">User-created</span></td>
                  <td>{c.abbreviation}</td>
                  <td>{c.in_gp} gp</td>
                  <td>{c.convertible ? 'Yes' : 'No'}</td>
                  <td className="text-right">
                    <button className="btn btn-ghost text-sm" disabled={m.busy}
                      onClick={() => { if (confirm(`Delete ${c.name}? Coins of it that anyone holds go too.`)) void m.run(() => del(`/api/currencies/${c.id}`)); }}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="text-ink-soft">None yet.</p>}
        <form className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-6 md:items-end" onSubmit={(e) => {
          e.preventDefault();
          void m.run(() => post(`/api/campaigns/${cid}/currencies`, { ...d, rate: Number(d.rate) })).then((r) => r && setD(blank));
        }}>
          <div><label className="label" htmlFor="cur-name">Name</label><input id="cur-name" className="field mt-1" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></div>
          <div><label className="label" htmlFor="cur-abbr">Abbreviation</label><input id="cur-abbr" className="field mt-1" value={d.abbreviation} onChange={(e) => setD({ ...d, abbreviation: e.target.value.replace(/[^A-Za-z0-9]/g, '') })} /></div>
          <div><label className="label" htmlFor="cur-rate">One is worth</label><input id="cur-rate" className="field mt-1" inputMode="decimal" value={d.rate} onChange={(e) => setD({ ...d, rate: e.target.value.replace(/[^0-9.]/g, '') })} /></div>
          <div>
            <label className="label" htmlFor="cur-coin">of</label>
            <select id="cur-coin" className="field mt-1" value={d.rate_coin} onChange={(e) => setD({ ...d, rate_coin: e.target.value })}>
              {list.filter((c) => c.convertible).map((c) => <option key={c.id} value={c.abbreviation}>{c.name} ({c.abbreviation})</option>)}
            </select>
          </div>
          <label className="flex min-h-[44px] items-center gap-2"><input type="checkbox" checked={d.convertible} onChange={(e) => setD({ ...d, convertible: e.target.checked })} /> Changeable into other coins</label>
          <button className="btn btn-primary" disabled={m.busy || !d.name || !d.abbreviation || !Number(d.rate)}>Add currency</button>
        </form>
      </Section>
      <ErrorText>{m.error}</ErrorText>
    </>
  );
}
