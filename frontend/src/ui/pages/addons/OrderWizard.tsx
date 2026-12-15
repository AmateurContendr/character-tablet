import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { post, useMutation, useQuery } from '@/api/client';
import type { Player } from '@/api/types';
import { ErrorText } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';
import { PageHeader } from '@/ui/components/PageHeader';
import { COMMISSION, days, money, type CommissionMenu, type MenuOption, type MenuStep, type Quote } from './api';
import { fits, groups, QuoteBox } from './parts';

type Picks = Record<string, string[]>;
export type Draft = { picks: Picks; note: string; forPlayer: string; reached: number };
const EMPTY: Draft = { picks: {}, note: '', forPlayer: '', reached: 1 };

/** "Step 3: Pick enchantment" → "Pick enchantment" (the progress bar numbers the steps itself). */
export const stepLabel = (s: MenuStep) => s.title.replace(/^step\s*\d+\s*[:.)-]\s*/i, '');

/** The order being filled in, kept in this browser tab so it survives moving between the order pages. */
export function useOrderDraft(cid: number, pid: number | null) {
  const key = `ct:commission-draft:${cid}:${pid ?? 'dm'}`;
  const [value, setValue] = useState<Draft>(() => {
    try { return { ...EMPTY, ...(JSON.parse(sessionStorage.getItem(key) ?? 'null') as Draft | null) }; } catch { return EMPTY; }
  });
  const update = useCallback((fn: (d: Draft) => Draft) => setValue((d) => {
    const next = fn(d);
    try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* storage may be unavailable */ }
    return next;
  }), [key]);
  const clear = useCallback(() => update(() => EMPTY), [update]);
  return { value, update, clear };
}
export type OrderDraft = ReturnType<typeof useOrderDraft>;

/** The running total, from the server (it checks the order against the menu). */
function useQuote(base: string, picks: Picks, enabled: boolean) {
  const key = JSON.stringify(picks);
  const [got, setGot] = useState<{ key: string; quote: Quote | null; error: string }>({ key: '', quote: null, error: '' });
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const t = setTimeout(() => {
      post<Quote>(`${base}/addons/${COMMISSION}/quote`, { picks: JSON.parse(key) as Picks })
        .then((q) => { if (alive) setGot({ key, quote: q, error: '' }); })
        .catch((e: Error) => { if (alive) setGot({ key, quote: null, error: e.message }); });
    }, 120);
    return () => { alive = false; clearTimeout(t); };
  }, [key, base, enabled]);
  return enabled && got.key === key ? got : { quote: null, error: '' };
}

/** The numbered progress bar across the top of the order form. Earlier steps (and any already reached) are links. */
function Progress({ labels, current, reached, to }: { labels: string[]; current: number; reached: number; to: (n: number) => string }) {
  return (
    <nav aria-label="Order progress" className="card mb-4 p-3">
      <ol className="flex items-start">
        {labels.map((label, i) => {
          const n = i + 1;
          const state = n === current ? 'current' : n < current || n <= reached ? 'done' : 'todo';
          const dot = (
            <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 text-lg font-bold ${
              state === 'current' ? 'border-accent bg-accent text-accent-ink' : state === 'done' ? 'border-accent bg-card text-accent' : 'border-rule bg-card text-ink-soft'}`}>
              {state === 'done' && n < current ? <Icon name="check" size={20} /> : n}
            </span>
          );
          const text = <span className={`mt-1 hidden text-center text-sm leading-tight md:block ${state === 'current' ? 'font-bold' : 'text-ink-soft'}`}>{label}</span>;
          return (
            <li key={n} className="relative flex flex-1 flex-col items-center" aria-current={state === 'current' ? 'step' : undefined}>
              {i > 0 && <span aria-hidden className={`absolute right-1/2 top-[1.3rem] h-0.5 w-full -translate-y-1/2 ${n <= Math.max(current, reached) ? 'bg-accent' : 'bg-rule'}`} />}
              {state !== 'todo' && n !== current ? (
                <Link to={to(n)} className="relative z-10 flex flex-col items-center" aria-label={`Step ${n}: ${label}`}>{dot}{text}</Link>
              ) : (
                <span className="relative z-10 flex flex-col items-center" aria-label={`Step ${n}: ${label}${state === 'current' ? ' (current)' : ''}`}>{dot}{text}</span>
              )}
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-center font-semibold md:hidden">Step {current} of {labels.length}: {labels[current - 1]}</p>
    </nav>
  );
}

/**
 * The order form: one page per menu step, then a last page to review and submit. Each page is its own address
 * (…/order/1, …/order/2…), so the browser's back button and the progress bar both go back a step.
 */
export function OrderWizard({ cid, pid, base, home, menu, title, draft }: {
  cid: number; pid: number | null; base: string; home: string; menu: CommissionMenu; title: string; draft: OrderDraft;
}) {
  const dm = !pid;
  const n = Number(useParams().step) || 1;
  const nav = useNavigate();
  const total = menu.steps.length + 1;
  const { picks, note, forPlayer, reached } = draft.value;
  const baseStep = menu.steps[0]!;
  const chosenBase = baseStep.options.find((o) => o.id === picks[baseStep.key]?.[0]);
  const tags = useMemo(() => new Set(chosenBase?.tags ?? []), [chosenBase]);
  const { quote, error: quoteError } = useQuote(base, picks, !!chosenBase);
  const to = (k: number) => `${home}/order/${k}`;
  const labels = [...menu.steps.map(stepLabel), 'Submit'];
  // Set once the order is sent: the draft is cleared while the page moves to Orders, so don't bounce to step 1.
  const [done, setDone] = useState(false);
  if (done) return null;

  // Only pages already reached can be opened directly; nothing past step 1 without a base item.
  const limit = chosenBase ? Math.max(reached, 1) : 1;
  if (n < 1 || n > total || n > limit) return <Navigate to={to(Math.min(limit, total))} replace />;

  const go = (k: number) => {
    draft.update((d) => ({ ...d, reached: Math.max(d.reached, k) }));
    nav(to(k));
    window.scrollTo(0, 0);
  };
  const choose = (step: MenuStep, ids: string[]) => draft.update((d) => {
    const next = { ...d.picks, [step.key]: ids };
    if (step === baseStep && !dm) {
      // A different base item can rule out upgrades chosen earlier: drop the ones that no longer fit.
      const t = new Set(baseStep.options.find((o) => o.id === ids[0])?.tags ?? []);
      for (const s of menu.steps.slice(1)) next[s.key] = (next[s.key] ?? []).filter((oid) => { const o = s.options.find((x) => x.id === oid); return !!o && fits(o, t); });
    }
    return { ...d, picks: next };
  });

  return (
    <div>
      <PageHeader title={`${title}: order form`} actions={<Link className="btn" to={home}>Back to {dm ? 'the menu' : 'the shop'}</Link>} />
      <Progress labels={labels} current={n} reached={Math.max(reached, n)} to={to} />
      {n <= menu.steps.length ? (
        <StepPage key={n} step={menu.steps[n - 1]!} index={n - 1} menu={menu} dm={dm} chosen={picks[menu.steps[n - 1]!.key] ?? []}
          baseName={chosenBase?.name} tags={tags} onChoose={(ids) => choose(menu.steps[n - 1]!, ids)} />
      ) : (
        <SubmitPage cid={cid} base={base} dm={dm} quote={quote} quoteError={quoteError} draft={draft}
          onSent={(msg) => { setDone(true); draft.clear(); nav(`${home}/orders`, { state: { sent: msg } }); }} note={note} forPlayer={forPlayer} />
      )}
      {n <= menu.steps.length && (
        <div className="sticky bottom-0 z-10 mt-4 flex flex-wrap items-center gap-2 border-t border-rule bg-paper/95 py-3 backdrop-blur">
          <p className="mr-auto font-semibold" aria-live="polite">
            {quote ? <>Running total: {money(quote.total_cost, quote.currency)} · {days(quote.total_days)}</> : chosenBase ? 'Adding up…' : 'Choose a base item to start.'}
          </p>
          {n > 1 && <button type="button" className="btn" onClick={() => go(n - 1)}><Icon name="back" size={18} /> Back</button>}
          <button type="button" className="btn btn-primary" disabled={!chosenBase} onClick={() => go(n + 1)}>
            {n === menu.steps.length ? 'Review order' : 'Next'}
          </button>
        </div>
      )}
      {quoteError && n <= menu.steps.length && <ErrorText>{quoteError}</ErrorText>}
    </div>
  );
}

function StepPage({ step, index, menu, dm, chosen, baseName, tags, onChoose }: {
  step: MenuStep; index: number; menu: CommissionMenu; dm: boolean; chosen: string[]; baseName?: string; tags: Set<string>;
  onChoose: (ids: string[]) => void;
}) {
  const [q, setQ] = useState('');
  const multi = step.max > 1;
  const query = q.trim().toLowerCase();
  const visible = step.options.filter((o) => (index === 0 || dm || fits(o, tags))
    && (!query || `${o.name} ${o.group} ${o.effect} ${o.properties}`.toLowerCase().includes(query)));
  const hidden = index > 0 && !dm ? step.options.filter((o) => !fits(o, tags)).length : 0;
  const toggle = (id: string) => {
    if (!multi) return onChoose([id]);
    onChoose(chosen.includes(id) ? chosen.filter((x) => x !== id) : chosen.length < step.max ? [...chosen, id] : chosen);
  };
  return (
    <section className="card p-3 md:p-4" aria-labelledby="step-title">
      <h2 id="step-title" className="font-display text-xl font-semibold">{stepLabel(step)}{step.required ? '' : ' (optional)'}</h2>
      {step.description && <p className="text-ink-soft">{step.description}</p>}
      {index > 0 && baseName && <p className="mt-1 text-sm">For your <strong>{baseName}</strong>.{hidden ? ` ${hidden} options that don’t fit it are hidden.` : ''}</p>}
      {multi && <p className="text-sm">Choose up to {step.max}.</p>}
      {step.options.length > 10 && (
        <div className="mt-3">
          <label className="label" htmlFor={`find-${step.key}`}>Search this step</label>
          <input id={`find-${step.key}`} type="search" className="field w-full" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      )}
      <fieldset className="mt-3">
        <legend className="sr-only">{stepLabel(step)}</legend>
        {!step.required && !multi && (
          <OptionCard name={`step-${step.key}`} checked={chosen.length === 0} onChange={() => onChoose([])} title="None" sub="Skip this step" />
        )}
        {groups(visible).map(([g, opts]) => (
          <div key={g || 'all'} className="mt-3">
            {g && <h3 className="mb-1 font-display font-semibold">{g}</h3>}
            <div className="grid gap-2 md:grid-cols-2">
              {opts.map((o) => (
                <OptionCard key={o.id} name={`step-${step.key}`} multi={multi} checked={chosen.includes(o.id)} onChange={() => toggle(o.id)}
                  title={`${o.name}${o.attunement ? ' (attunement)' : ''}`} option={o} currency={menu.currency}
                  warning={dm && index > 0 && !fits(o, tags) ? `Exception: ${o.restriction || 'doesn’t fit this item'}` : undefined} />
              ))}
            </div>
          </div>
        ))}
        {!visible.length && <p className="mt-3 text-ink-soft">Nothing matches.</p>}
      </fieldset>
    </section>
  );
}

function OptionCard({ name, multi, checked, onChange, title, sub, option, currency, warning }: {
  name: string; multi?: boolean; checked: boolean; onChange: () => void; title: string; sub?: string; option?: MenuOption; currency?: string; warning?: string;
}) {
  const facts = option ? [money(option.cost, currency ?? ''), option.days ? days(option.days) : '', option.rarity, option.details, option.properties].filter(Boolean).join(' · ') : sub;
  return (
    <label className={`flex min-h-[44px] cursor-pointer gap-3 rounded-lg border-2 p-3 ${checked ? 'border-accent bg-paper-2' : 'border-rule'}`}>
      <input type={multi ? 'checkbox' : 'radio'} name={name} checked={checked} onChange={onChange} className="mt-1 h-5 w-5 shrink-0" />
      <span className="min-w-0">
        <span className="block font-semibold">{title}</span>
        {facts && <span className="block text-sm text-ink-soft">{facts}</span>}
        {option?.effect && <span className="mt-1 block text-sm">{option.effect}</span>}
        {option?.restriction && !warning && <span className="mt-1 block text-sm text-ink-soft">Restriction: {option.restriction}</span>}
        {warning && <span className="mt-1 block text-sm font-semibold text-warn">{warning}</span>}
      </span>
    </label>
  );
}

function SubmitPage({ cid, base, dm, quote, quoteError, draft, note, forPlayer, onSent }: {
  cid: number; base: string; dm: boolean; quote: Quote | null; quoteError: string; draft: OrderDraft; note: string; forPlayer: string;
  onSent: (msg: string) => void;
}) {
  const { run, busy, error } = useMutation();
  const players = useQuery<Player[]>(dm ? `/api/campaigns/${cid}/players` : null).data ?? [];
  const submit = () => run(async () => {
    const picks = draft.value.picks;
    await post(`${base}/commissions`, dm ? { picks, note, for_player_id: forPlayer ? Number(forPlayer) : null } : { picks, note });
    onSent(dm ? 'Order placed and approved. Name it below to deliver it.' : 'Order sent to the DM for approval.');
  });
  return (
    <section className="card space-y-3 p-3 md:p-4" aria-labelledby="submit-title">
      <h2 id="submit-title" className="font-display text-xl font-semibold">Review and submit</h2>
      {quote ? <QuoteBox quote={quote} /> : <p role="status">Adding up…</p>}
      {dm && (
        <div>
          <label className="label" htmlFor="co-for">For</label>
          <select id="co-for" className="field w-full" value={forPlayer} onChange={(e) => draft.update((d) => ({ ...d, forPlayer: e.target.value }))}>
            <option value="">The party (party inventory)</option>
            {players.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      )}
      <div>
        <label className="label" htmlFor="co-note">Notes for the {dm ? 'record' : 'DM'} (choices made “at commission”, look, engraving…)</label>
        <textarea id="co-note" className="field w-full" rows={3} maxLength={2000} value={note} onChange={(e) => draft.update((d) => ({ ...d, note: e.target.value }))} />
      </div>
      <ErrorText>{quoteError || error}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={busy || !quote} onClick={() => void submit()}>
          {dm ? 'Place order (approved)' : 'Submit order to the DM'}
        </button>
        <button type="button" className="btn btn-danger" disabled={busy}
          onClick={() => { if (confirm('Clear this order and start again?')) { draft.clear(); } }}>Start over</button>
      </div>
    </section>
  );
}
