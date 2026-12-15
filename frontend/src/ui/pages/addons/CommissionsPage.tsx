import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, del, post, useMutation, useQuery } from '@/api/client';
import type { Player } from '@/api/types';
import { ErrorText, FileButton, Loading, Section } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';
import { PageHeader } from '@/ui/components/PageHeader';
import { MenuEditor } from './MenuEditor';
import {
  addonBase, COMMISSION, days, money,
  type Commission, type CommissionMenu, type CommissionView, type MenuOption, type MenuStep, type Quote,
} from './api';

type Picks = Record<string, string[]>;

const STATUS: Record<Commission['status'], string> = {
  pending: 'Waiting for the DM', approved: 'Approved: name it', rejected: 'Turned down', cancelled: 'Cancelled', completed: 'Delivered',
};

/**
 * Item commissions. Players build an order from the commission menu (step by step, with the running total from the
 * server) and send it to the DM. The DM approves (optionally charging the character's coins) or turns it down, and
 * can order items directly. An approved order is named and becomes an item in the character's inventory (or the
 * party's, for a DM order with no character).
 */
export default function CommissionsPage() {
  const params = useParams();
  const cid = Number(params.cid);
  const pid = params.pid ? Number(params.pid) : null;
  const dm = !pid;
  const base = addonBase(cid, pid);
  const { data, error } = useQuery<CommissionView>(`${base}/addons/${COMMISSION}`, { pollMs: 20000 });
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  const { menu, commissions } = data;
  const pending = commissions.filter((c) => c.status === 'pending');
  const toName = commissions.filter((c) => c.status === 'approved');
  const done = commissions.filter((c) => !['pending', 'approved'].includes(c.status));

  return (
    <div className="space-y-4">
      <PageHeader title={data.title} subtitle={dm ? 'Approve requests, order items, and keep the menu up to date.' : 'Order a custom item. The DM approves every request.'} />
      {dm && <MenuSetup cid={cid} menu={menu} builtin={data.builtin_menu} />}
      {!menu && !dm && <Section title="Not open yet"><p>The DM hasn’t uploaded a commission menu yet.</p></Section>}
      {menu && menu.rules.length > 0 && (
        <Section title="Rules">
          <ol className="list-decimal space-y-1 pl-6">{menu.rules.map((r, i) => <li key={i}>{r}</li>)}</ol>
        </Section>
      )}
      {dm && pending.length > 0 && (
        <Section title={`Requests waiting for you (${pending.length})`}>
          <ul className="space-y-3">{pending.map((c) => <li key={c.id}><CommissionCard c={c} cid={cid} base={base} dm /></li>)}</ul>
        </Section>
      )}
      {toName.length > 0 && (
        <Section title={dm ? 'Approved, not yet named' : 'Ready to name'}>
          <ul className="space-y-3">{toName.map((c) => <li key={c.id}><CommissionCard c={c} cid={cid} base={base} dm={dm} /></li>)}</ul>
        </Section>
      )}
      {menu && <OrderForm cid={cid} base={base} menu={menu} dm={dm} />}
      {!dm && pending.length > 0 && (
        <Section title="Waiting for the DM">
          <ul className="space-y-3">{pending.map((c) => <li key={c.id}><CommissionCard c={c} cid={cid} base={base} dm={false} /></li>)}</ul>
        </Section>
      )}
      {done.length > 0 && (
        <Section title="History">
          <ul className="space-y-3">{done.map((c) => <li key={c.id}><CommissionCard c={c} cid={cid} base={base} dm={dm} /></li>)}</ul>
        </Section>
      )}
    </div>
  );
}

function MenuSetup({ cid, menu, builtin }: { cid: number; menu: CommissionMenu | null; builtin: boolean }) {
  const { run, busy, error } = useMutation();
  const url = `/api/campaigns/${cid}/addons/${COMMISSION}/menu`;
  const upload = (f: File) => run(() => {
    const fd = new FormData();
    fd.append('file', f);
    return api(url, { method: 'PUT', body: fd });
  });
  const count = menu?.steps.reduce((n, s) => n + s.options.length, 0) ?? 0;
  return (
    <Section title="Commission menu" actions={
      <>
        <FileButton label="Upload a commission menu" accept=".json,application/json" disabled={busy} onFile={upload}>
          <Icon name="upload" size={18} /> {menu ? 'Replace menu' : 'Upload menu'}
        </FileButton>
        {!builtin && <button type="button" className="btn" disabled={busy}
          onClick={() => { if (confirm('Go back to the built-in Spell Forge menu? Your changes to the menu are lost; orders already made are kept.')) void run(() => post(`${url}/builtin`)); }}>Use the built-in menu</button>}
        {menu && <a className="btn" href={`${url}/download`} download><Icon name="download" size={18} /> Download</a>}
        {menu && <button type="button" className="btn btn-danger" disabled={busy}
          onClick={() => { if (confirm('Remove the commission menu? Orders already made are kept.')) void run(() => del(url)); }}>Remove</button>}
      </>
    }>
      {menu
        ? <p><strong>{menu.title || 'Untitled menu'}</strong>{builtin ? ' (built in)' : ''}: {menu.steps.length} steps, {count} options, prices in {menu.currency}.</p>
        : (
          <div className="space-y-2">
            <p>Upload a commission menu file (<code>commission-menu/1</code> JSON), start a blank menu and add the options here, or go back to the built-in menu.</p>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(() => post(`${url}/blank`))}>Start a blank menu</button>
          </div>
        )}
      <ErrorText>{error}</ErrorText>
      {menu && (
        <details className="mt-3">
          <summary className="btn inline-flex cursor-pointer"><Icon name="edit" size={18} /> Edit the menu: add, change or remove options</summary>
          <div className="mt-3"><MenuEditor cid={cid} menu={menu} /></div>
        </details>
      )}
    </Section>
  );
}

function fits(o: MenuOption, tags: Set<string>) {
  if (o.requires_any.length && !o.requires_any.some((t) => tags.has(t))) return false;
  return !o.excludes.some((t) => tags.has(t));
}

function groups(options: MenuOption[]) {
  const out = new Map<string, MenuOption[]>();
  for (const o of options) out.set(o.group, [...(out.get(o.group) ?? []), o]);
  return [...out.entries()];
}

function OrderForm({ cid, base, menu, dm }: { cid: number; base: string; menu: CommissionMenu; dm: boolean }) {
  const [picks, setPicks] = useState<Picks>({});
  const [note, setNote] = useState('');
  const [forPlayer, setForPlayer] = useState('');
  const [quoted, setQuoted] = useState<{ key: string; quote: Quote | null; error: string }>({ key: '', quote: null, error: '' });
  const { run, busy, error } = useMutation();
  const [sent, setSent] = useState('');
  const players = useQuery<Player[]>(dm ? `/api/campaigns/${cid}/players` : null).data ?? [];
  const baseStep = menu.steps[0]!;
  const chosenBase = baseStep.options.find((o) => o.id === picks[baseStep.key]?.[0]);
  const tags = useMemo(() => new Set(chosenBase?.tags ?? []), [chosenBase]);
  const key = JSON.stringify(picks);
  // The total comes from the server (it checks the order against the menu); shown only for the current choices.
  const current = chosenBase && quoted.key === key ? quoted : null;
  const quote = current?.quote ?? null;
  const quoteError = current?.error ?? '';

  useEffect(() => {
    if (!chosenBase) return;
    let alive = true;
    const t = setTimeout(() => {
      post<Quote>(`${base}/addons/${COMMISSION}/quote`, { picks: JSON.parse(key) as Picks })
        .then((q) => { if (alive) setQuoted({ key, quote: q, error: '' }); })
        .catch((e: Error) => { if (alive) setQuoted({ key, quote: null, error: e.message }); });
    }, 150);
    return () => { alive = false; clearTimeout(t); };
  }, [key, base, chosenBase]);

  const choose = (step: MenuStep, id: string) => {
    setSent('');
    setPicks((p) => {
      const next = { ...p, [step.key]: id ? [id] : [] };
      if (step === baseStep) {
        // A new base item can rule out earlier upgrades: drop the ones that don't fit (players only).
        const t = new Set(baseStep.options.find((o) => o.id === id)?.tags ?? []);
        for (const s of menu.steps.slice(1)) {
          next[s.key] = (next[s.key] ?? []).filter((oid) => dm || fits(s.options.find((o) => o.id === oid)!, t));
        }
      }
      return next;
    });
  };

  const submit = () => run(async () => {
    const body = dm ? { picks, note, for_player_id: forPlayer ? Number(forPlayer) : null } : { picks, note };
    await post(`${base}/commissions`, body);
    setPicks({}); setNote('');
    setSent(dm ? 'Commission added. Name it below to deliver it.' : 'Sent to the DM for approval.');
  });

  return (
    <Section title={dm ? 'Order an item' : 'New commission'}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {dm && (
          <div>
            <label className="label" htmlFor="co-for">For</label>
            <select id="co-for" className="field w-full" value={forPlayer} onChange={(e) => setForPlayer(e.target.value)}>
              <option value="">The party (party inventory)</option>
              {players.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        )}
        {menu.steps.map((step, i) => {
          const chosen = step.options.find((o) => o.id === picks[step.key]?.[0]);
          const disabledStep = i > 0 && !chosenBase;
          return (
            <fieldset key={step.key} className="rounded-lg border border-rule p-3" disabled={disabledStep}>
              <legend className="px-1 font-display font-semibold">{step.title}{step.required ? '' : ' (optional)'}</legend>
              {step.description && <p className="mb-2 text-sm text-ink-soft">{step.description}</p>}
              <label className="sr-only" htmlFor={`co-${step.key}`}>{step.title}</label>
              <select id={`co-${step.key}`} className="field w-full" value={chosen?.id ?? ''} onChange={(e) => choose(step, e.target.value)}>
                <option value="">{i === 0 ? 'Choose…' : disabledStep ? 'Choose a base item first' : 'None'}</option>
                {groups(step.options).map(([g, opts]) => {
                  const list = opts.map((o) => {
                    const ok = i === 0 || !chosenBase || fits(o, tags);
                    if (!ok && !dm) return null;
                    return (
                      <option key={o.id} value={o.id}>
                        {o.name}{o.attunement ? ' (attunement)' : ''} · {money(o.cost, menu.currency)}{o.days ? ` · ${days(o.days)}` : ''}{o.rarity ? ` · ${o.rarity}` : ''}{ok ? '' : ' · doesn’t fit'}
                      </option>
                    );
                  });
                  return g ? <optgroup key={g} label={g}>{list}</optgroup> : list;
                })}
              </select>
              {chosen && <OptionDetail o={chosen} />}
            </fieldset>
          );
        })}
        <div>
          <label className="label" htmlFor="co-note">Notes for the {dm ? 'record' : 'DM'} (choices “at commission”, look, engraving…)</label>
          <textarea id="co-note" className="field w-full" rows={3} value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
        </div>
        {quote && <QuoteBox quote={quote} />}
        <ErrorText>{quoteError || error}</ErrorText>
        {sent && <p role="status" className="font-semibold text-good">{sent}</p>}
        <button type="submit" className="btn btn-primary" disabled={busy || !quote}>
          {dm ? 'Add commission (approved)' : 'Send to the DM'}
        </button>
      </form>
    </Section>
  );
}

function OptionDetail({ o }: { o: MenuOption }) {
  const bits = [o.details, o.properties].filter(Boolean).join(' · ');
  return (
    <div className="mt-2 space-y-1 text-sm">
      {bits && <p>{bits}</p>}
      {o.effect && <p><strong>Effect:</strong> {o.effect}</p>}
      {o.restriction && <p className="text-ink-soft"><strong>Restriction:</strong> {o.restriction}</p>}
    </div>
  );
}

function QuoteBox({ quote }: { quote: Quote }) {
  return (
    <div className="rounded-lg bg-paper-2 p-3" aria-live="polite">
      <Lines lines={quote.lines} currency={quote.currency} />
      <p className="mt-2 text-lg font-bold">
        Total: {money(quote.total_cost, quote.currency)} · {days(quote.total_days)}
        {quote.rarity && <span className="chip ml-2 align-middle">{quote.rarity}</span>}
        {quote.requires_attunement && <span className="chip ml-2 align-middle">Requires attunement</span>}
      </p>
      {quote.warnings.map((w) => <p key={w} className="font-semibold text-warn">Exception: {w}</p>)}
    </div>
  );
}

function Lines({ lines, currency }: { lines: Commission['lines']; currency: string }) {
  return (
    <table className="w-full text-left text-sm">
      <thead><tr><th scope="col" className="py-1 pr-2">Step</th><th scope="col" className="py-1 pr-2">Choice</th><th scope="col" className="py-1 pr-2 text-right">Cost</th><th scope="col" className="py-1 text-right">Days</th></tr></thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.step + l.option_id} className="border-t border-rule align-top">
            <td className="py-1 pr-2">{l.step_title}</td>
            <td className="py-1 pr-2">{l.name}{l.effect ? <span className="block text-ink-soft">{l.effect}</span> : null}</td>
            <td className="py-1 pr-2 text-right whitespace-nowrap">{money(l.cost, currency)}</td>
            <td className="py-1 text-right">{l.days}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CommissionCard({ c, cid, base, dm }: { c: Commission; cid: number; base: string; dm: boolean }) {
  const { run, busy, error } = useMutation();
  const [charge, setCharge] = useState(true);
  const [dmNote, setDmNote] = useState('');
  const [name, setName] = useState('');
  const warnings = c.lines.flatMap((l) => l.warnings ?? []);
  const holder = c.for_player_id ? c.for_player : 'the party';
  return (
    <article className="card space-y-2 p-3">
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="font-display font-semibold">{c.item_name || c.lines[0]?.name || 'Commission'}</h3>
        <span className="chip">{STATUS[c.status]}</span>
        {dm && <span className="text-sm text-ink-soft">For {c.for_player} · asked by {c.requested_by}</span>}
      </header>
      <Lines lines={c.lines} currency={c.currency} />
      <p className="font-bold">
        Total: {money(c.total_cost, c.currency)} · {days(c.total_days)}
        {c.rarity && <span className="chip ml-2">{c.rarity}</span>}
        {c.requires_attunement && <span className="chip ml-2">Requires attunement</span>}
        {c.charged && <span className="chip ml-2">Paid</span>}
      </p>
      {c.note && <p><strong>Notes:</strong> {c.note}</p>}
      {c.dm_note && <p><strong>DM:</strong> {c.dm_note}</p>}
      {dm && warnings.map((w) => <p key={w} className="font-semibold text-warn">Exception: {w}</p>)}

      {dm && c.status === 'pending' && (
        <div className="space-y-2 border-t border-rule pt-2">
          {c.for_player_id && c.total_cp > 0 && (
            <label className="flex min-h-[44px] items-center gap-2">
              <input type="checkbox" className="h-5 w-5" checked={charge} onChange={(e) => setCharge(e.target.checked)} />
              Charge {money(c.total_cost, c.currency)} to {c.for_player}’s coins
            </label>
          )}
          <label className="label" htmlFor={`dmnote-${c.id}`}>Note to the player (optional)</label>
          <input id={`dmnote-${c.id}`} className="field w-full" value={dmNote} maxLength={2000} onChange={(e) => setDmNote(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" disabled={busy}
              onClick={() => void run(() => post(`/api/campaigns/${cid}/commissions/${c.id}/approve`, { charge, dm_note: dmNote }))}>
              <Icon name="check" size={18} /> Approve
            </button>
            <button type="button" className="btn btn-danger" disabled={busy}
              onClick={() => void run(() => post(`/api/campaigns/${cid}/commissions/${c.id}/reject`, { dm_note: dmNote }))}>Turn down</button>
          </div>
        </div>
      )}
      {!dm && c.status === 'pending' && (
        <button type="button" className="btn" disabled={busy} onClick={() => void run(() => post(`${base}/commissions/${c.id}/cancel`))}>Cancel request</button>
      )}
      {c.status === 'approved' && (dm || c.for_player_id) && (
        <form className="flex flex-wrap items-end gap-2 border-t border-rule pt-2" onSubmit={(e) => {
          e.preventDefault();
          void run(() => post(`${base}/commissions/${c.id}/complete`, { name }));
        }}>
          <div className="min-w-0 flex-1">
            <label className="label" htmlFor={`name-${c.id}`}>Name the item</label>
            <input id={`name-${c.id}`} className="field w-full" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>Add to {dm ? `${holder}’s` : 'my'} inventory</button>
        </form>
      )}
      {c.status === 'completed' && (
        <p className="text-sm">Added to {dm ? `${holder}’s` : 'your'} inventory{dm ? '' : <> (<Link to={`/c/${cid}/p/${c.for_player_id}/inventory`}>open</Link>)</>}.</p>
      )}
      {dm && ['rejected', 'cancelled', 'completed'].includes(c.status) && (
        <button type="button" className="btn btn-ghost text-sm" disabled={busy}
          onClick={() => { if (confirm('Delete this record? An item already delivered stays in the inventory.')) void run(() => del(`/api/campaigns/${cid}/commissions/${c.id}`)); }}>
          <Icon name="trash" size={16} /> Delete record
        </button>
      )}
      <ErrorText>{error}</ErrorText>
    </article>
  );
}
