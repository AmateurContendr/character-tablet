import { useState } from 'react';
import { Link } from 'react-router-dom';
import { del, post, put, useMutation } from '@/api/client';
import { ErrorText, Section } from '@/ui/components/common';
import { PackPicker } from '@/ui/components/PackPicker';
import { Icon } from '@/ui/components/Icon';
import { MenuEditor } from './MenuEditor';
import { COMMISSION, days, money, type Commission, type CommissionMenu, type MenuOption, type Quote } from './api';

/** Pieces shared by the item commissions pages: the menu setup, order cards, totals and option checks. */

export const STATUS: Record<Commission['status'], string> = {
  pending: 'Waiting for the DM', approved: 'Approved: name it', rejected: 'Turned down', cancelled: 'Cancelled', completed: 'Delivered',
};

export function MenuSetup({ cid, menu, builtin }: { cid: number; menu: CommissionMenu | null; builtin: boolean }) {
  const { run, busy, error } = useMutation();
  const url = `/api/campaigns/${cid}/addons/${COMMISSION}/menu`;
  const [choosing, setChoosing] = useState(false);
  const fromPack = (pack: string, index: number) =>
    run(() => put(`${url}/from-pack`, { pack, index })).then((r) => { if (r) setChoosing(false); });
  const count = menu?.steps.reduce((n, s) => n + s.options.length, 0) ?? 0;
  return (
    <Section title="Commission menu" actions={
      <>
        <button type="button" className="btn" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
          <Icon name="upload" size={18} /> {menu ? 'Replace from a content pack' : 'Menu from a content pack'}
        </button>
        {!builtin && <button type="button" className="btn" disabled={busy}
          onClick={() => { if (confirm('Go back to the built-in Spell Forge menu? Your changes to the menu are lost; orders already made are kept.')) void run(() => post(`${url}/builtin`)); }}>Use the built-in menu</button>}
        {menu && <a className="btn" href={`${url}/download`} download><Icon name="download" size={18} /> Download</a>}
        {menu && <button type="button" className="btn btn-danger" disabled={busy}
          onClick={() => { if (confirm('Remove the commission menu? Orders already made are kept.')) void run(() => del(url)); }}>Remove</button>}
      </>
    }>
      {choosing && (
        <div className="mb-3 rounded-lg border border-rule p-3">
          <h3 className="mb-2 font-display font-semibold">Commission menus in your content packs</h3>
          <PackPicker kind="commission_menus" busy={busy} onPick={fromPack} />
        </div>
      )}
      {menu
        ? <p><strong>{menu.title || 'Untitled menu'}</strong>{builtin ? ' (built in)' : ''}: {menu.steps.length} steps, {count} options, prices in {menu.currency}.</p>
        : (
          <div className="space-y-2">
            <p>Take a commission menu from a content pack, start a blank menu and add the options here, or go back to the built-in menu.</p>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(() => post(`${url}/blank`))}>Start a blank menu</button>
          </div>
        )}
      <ErrorText>{error}</ErrorText>
      {menu && <div className="mt-3"><MenuEditor cid={cid} menu={menu} /></div>}
    </Section>
  );
}

export function fits(o: MenuOption, tags: Set<string>) {
  if (o.requires_any.length && !o.requires_any.some((t) => tags.has(t))) return false;
  return !o.excludes.some((t) => tags.has(t));
}

export function groups(options: MenuOption[]) {
  const out = new Map<string, MenuOption[]>();
  for (const o of options) out.set(o.group, [...(out.get(o.group) ?? []), o]);
  return [...out.entries()];
}

export function QuoteBox({ quote }: { quote: Quote }) {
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

export function Lines({ lines, currency }: { lines: Commission['lines']; currency: string }) {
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

export function CommissionCard({ c, cid, base, dm }: { c: Commission; cid: number; base: string; dm: boolean }) {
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
