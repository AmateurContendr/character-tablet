import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useQuery } from '@/api/client';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';
import { PageHeader } from '@/ui/components/PageHeader';
import { addonBase, COMMISSION, days, money, type CommissionMenu, type CommissionView, type MenuStep } from './api';
import { CommissionCard, groups, MenuSetup } from './parts';
import { OrderWizard, stepLabel, useOrderDraft } from './OrderWizard';

export type CommissionTab = 'options' | 'orders' | 'edit' | 'order';

/**
 * Item commissions, laid out like a shop's order desk:
 *   Options (home)   the compendium of everything on the menu, by step, searchable.
 *   Orders           the player's own orders, or for the DM every order with those awaiting approval first.
 *   Edit options     (DM) the menu file and the option editor.
 *   Order form       one page per step with a numbered progress bar; the last page reviews and submits.
 */
export default function CommissionsPage({ tab }: { tab: CommissionTab }) {
  const params = useParams();
  const cid = Number(params.cid);
  const pid = params.pid ? Number(params.pid) : null;
  const dm = !pid;
  const base = addonBase(cid, pid);
  const home = pid ? `/c/${cid}/p/${pid}/addons/${COMMISSION}` : `/c/${cid}/dm/addons/${COMMISSION}`;
  const { data, error } = useQuery<CommissionView>(`${base}/addons/${COMMISSION}`, { pollMs: 20000 });
  const draft = useOrderDraft(cid, pid);
  const sent = (useLocation().state as { sent?: string } | null)?.sent;
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  const { menu, commissions } = data;
  const pending = commissions.filter((c) => c.status === 'pending');
  const history = dm ? commissions.filter((c) => c.status !== 'pending') : commissions;

  if (tab === 'order') {
    if (!menu) return <Section title="Not open yet"><p>There is no commission menu yet.</p></Section>;
    return <OrderWizard cid={cid} pid={pid} base={base} home={home} menu={menu} title={data.title} draft={draft} />;
  }

  const tabs: { id: CommissionTab; label: string; to: string; badge?: number }[] = [
    { id: 'options', label: 'Options', to: home },
    { id: 'orders', label: dm ? 'Orders' : 'My orders', to: `${home}/orders`, badge: dm ? pending.length : commissions.filter((c) => c.status === 'approved').length },
    ...(dm ? [{ id: 'edit' as const, label: 'Edit options', to: `${home}/edit` }] : []),
  ];
  const started = Object.values(draft.value.picks).some((v) => v.length);

  return (
    <div className="space-y-4">
      <PageHeader title={data.title}
        subtitle={dm ? 'Browse the menu, approve orders, and keep the options up to date.' : 'Order a custom item. The DM approves every order.'}
        actions={menu ? (
          <Link className="btn btn-primary" to={`${home}/order/1`}><Icon name="hammer" size={18} /> {started ? 'Continue your order' : dm ? 'Place an order' : 'Start an order'}</Link>
        ) : undefined} />
      <nav aria-label="Item commissions" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
        {tabs.map((t) => (
          <Link key={t.id} to={t.to} aria-current={tab === t.id ? 'page' : undefined} className={`btn shrink-0 ${tab === t.id ? 'btn-primary' : ''}`}>
            {t.label}{t.badge ? <span className="chip ml-1">{t.badge}</span> : null}
          </Link>
        ))}
      </nav>
      {sent && <p role="status" className="font-semibold text-good">{sent}</p>}

      {tab === 'options' && (menu ? <OptionsCompendium menu={menu} /> : (
        <Section title="Not open yet">
          <p>{dm ? 'There is no commission menu. Set one up on the Edit options tab.' : 'The DM hasn’t set up the commission menu yet.'}</p>
        </Section>
      ))}

      {tab === 'orders' && (
        <>
          {dm && (
            <Section title={`Awaiting approval (${pending.length})`}>
              {pending.length ? <ul className="space-y-3">{pending.map((c) => <li key={c.id}><CommissionCard c={c} cid={cid} base={base} dm /></li>)}</ul>
                : <p className="text-ink-soft">No orders are waiting for you.</p>}
            </Section>
          )}
          <Section title={dm ? 'Order history: all orders' : 'Order history'}>
            {history.length
              ? <ul className="space-y-3">{history.map((c) => <li key={c.id}><CommissionCard c={c} cid={cid} base={base} dm={dm} /></li>)}</ul>
              : <p className="text-ink-soft">No orders yet.</p>}
          </Section>
        </>
      )}

      {tab === 'edit' && dm && <MenuSetup cid={cid} menu={menu} builtin={data.builtin_menu} />}
    </div>
  );
}

/** Every option on the menu, step by step, with a search. Read-only. */
function OptionsCompendium({ menu }: { menu: CommissionMenu }) {
  const [stepKey, setStepKey] = useState(menu.steps[0]?.key ?? '');
  const [q, setQ] = useState('');
  const step = menu.steps.find((s) => s.key === stepKey) ?? menu.steps[0];
  if (!step) return null;
  const query = q.trim().toLowerCase();
  const match = (s: MenuStep) => s.options.filter((o) => !query || `${o.name} ${o.group} ${o.effect} ${o.properties} ${o.details}`.toLowerCase().includes(query));
  const shown = match(step);
  return (
    <div className="space-y-3">
      {menu.rules.length > 0 && (
        <Section title="Rules">
          <ol className="list-decimal space-y-1 pl-6">{menu.rules.map((r, i) => <li key={i}>{r}</li>)}</ol>
        </Section>
      )}
      <Section title="Compendium of options">
        <div className="mb-3 flex flex-wrap gap-1" role="group" aria-label="Step">
          {menu.steps.map((s, i) => (
            <button key={s.key} type="button" aria-pressed={s.key === step.key} onClick={() => setStepKey(s.key)}
              className={`btn ${s.key === step.key ? 'btn-primary' : ''}`}>
              {i + 1}. {stepLabel(s)} <span className="text-sm font-normal">({match(s).length})</span>
            </button>
          ))}
        </div>
        <label className="label" htmlFor="co-search">Search the menu</label>
        <input id="co-search" type="search" className="field mb-3 w-full" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, effect or property" />
        {step.description && <p className="mb-2 text-ink-soft">{step.description}</p>}
        {groups(shown).map(([g, opts]) => (
          <div key={g || 'all'} className="mb-4">
            {g && <h3 className="mb-1 font-display font-semibold">{g}</h3>}
            <ul className="grid gap-2 md:grid-cols-2">
              {opts.map((o) => (
                <li key={o.id} className="rounded-lg border border-rule p-3">
                  <p className="font-semibold">{o.name}{o.attunement ? ' (requires attunement)' : ''}</p>
                  <p className="text-sm text-ink-soft">
                    {[money(o.cost, menu.currency), o.days ? days(o.days) : '', o.rarity, o.details, o.properties].filter(Boolean).join(' · ')}
                  </p>
                  {o.effect && <p className="mt-1 text-sm">{o.effect}</p>}
                  {o.restriction && <p className="mt-1 text-sm text-ink-soft"><strong>Restriction:</strong> {o.restriction}</p>}
                </li>
              ))}
            </ul>
          </div>
        ))}
        {!shown.length && <p className="text-ink-soft">Nothing matches.</p>}
      </Section>
    </div>
  );
}
