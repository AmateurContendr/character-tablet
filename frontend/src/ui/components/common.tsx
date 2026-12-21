import { useId, useRef, useState, type ReactNode } from 'react';
import type { Coins, ContainerTree, Creature, Currency, Item, Transaction } from '@/api/types';

export const signed = (n: number | null | undefined) => (n == null ? '—' : n >= 0 ? `+${n}` : `${n}`);
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function Section({ title, actions, children, className = '' }: { title: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <section className={`card p-3 md:p-4 ${className}`} aria-labelledby={id}>
      <div className="heading-rule mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="font-display text-lg font-semibold">{title}</h2>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export function ErrorText({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return <p role="alert" className="mt-2 text-sm font-semibold text-bad">{children}</p>;
}

export function Loading({ what = 'Loading' }: { what?: string }) {
  return <p className="p-4 text-ink-soft" role="status">{what}…</p>;
}

/** Coins the campaign doesn't use (a gold-only campaign's silver and copper change) are shown as decimals of the
 *  smallest coin it uses: 2 gp, 5 sp and 5 cp read "2.55 gp" (owner's choice, 2026-12-16). */
function foldUnused(coins: Coins, currencies: Currency[]): Coins {
  const used = currencies.filter((c) => c.standard && c.active !== false).sort((a, b) => a.value_in_copper - b.value_in_copper);
  const unit = used[0];
  if (!unit) return coins;
  const out: Coins = {};
  let extraCp = 0;
  for (const [a, n] of Object.entries(coins)) {
    const c = currencies.find((x) => x.abbreviation === a);
    if (c && c.standard && c.active === false && c.value_in_copper < unit.value_in_copper) extraCp += n * c.value_in_copper;
    else out[a] = n;
  }
  if (extraCp) out[unit.abbreviation] = Math.round(((out[unit.abbreviation] ?? 0) + extraCp / unit.value_in_copper) * 10000) / 10000;
  return out;
}

export function formatCoins(coins: Coins | undefined, currencies?: Currency[]) {
  const shown = currencies ? foldUnused(coins ?? {}, currencies) : (coins ?? {});
  const entries = Object.entries(shown).filter(([, n]) => n);
  if (!entries.length) return 'No coins';
  const order = (a: string) => -(currencies?.find((c) => c.abbreviation === a)?.value_in_copper ?? 0);
  return entries.sort(([a], [b]) => order(a) - order(b)).map(([a, n]) => `${n} ${a}`).join(', ');
}

export function formatCp(cp: number) {
  if (!cp) return '—';
  if (cp % 100 === 0) return `${cp / 100} gp`;
  if (cp % 10 === 0) return `${cp / 10} sp`;
  return `${cp} cp`;
}

export function HpBar({ c, compact }: { c: Pick<Creature, 'current_hp' | 'max_hp' | 'temp_hp'>; compact?: boolean }) {
  const pct = Math.max(0, Math.min(100, (c.current_hp / Math.max(1, c.max_hp)) * 100));
  const color = pct > 50 ? 'bg-good' : pct > 20 ? 'bg-warn' : 'bg-bad';
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className={compact ? 'font-semibold' : 'text-xl font-bold'}>
          {c.current_hp}<span className="text-ink-soft"> / {c.max_hp}</span>
        </span>
        {c.temp_hp > 0 && <span className="chip">+{c.temp_hp} temp</span>}
      </div>
      <div className="mt-1 h-2 w-full overflow-hidden rounded bg-paper-2" role="meter" aria-label="Hit points"
        aria-valuemin={0} aria-valuemax={c.max_hp} aria-valuenow={c.current_hp}>
        <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function Stat({ label, value, title }: { label: string; value: ReactNode; title?: string }) {
  return (
    <div className="rounded-lg border border-rule bg-paper-2/60 px-2 py-1 text-center" title={title}>
      <div className="text-[0.7rem] font-bold uppercase tracking-wide text-ink-soft">{label}</div>
      <div className="text-lg font-bold leading-tight">{value}</div>
    </div>
  );
}

export function KeyStats({ c }: { c: Creature }) {
  return (
    <div className="grid grid-cols-4 gap-1.5">
      <Stat label="AC" value={c.armor_class} />
      <Stat label="Pass. Perc." value={c.derived.passive_perception} title="Passive Wisdom (Perception), computed" />
      <Stat label="Spell DC" value={c.derived.spell_save_dc ?? '—'} title="Computed: 8 + proficiency + ability modifier" />
      <Stat label="Init" value={signed(c.derived.initiative_bonus)} />
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: { id: T; label: string }[]; value: T; onChange: (t: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="no-print -mx-1 mb-3 flex gap-1 overflow-x-auto px-1 pb-1">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} className={`btn shrink-0 ${value === t.id ? 'btn-primary' : ''}`} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function TextArea({ label, value, onSave, rows = 4 }: { label: string; value: string; onSave: (v: string) => void; rows?: number }) {
  const [draft, setDraft] = useState<string | null>(null);
  const id = useId();
  const v = draft ?? value;
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      <textarea id={id} className="field mt-1" rows={rows} value={v} onChange={(e) => setDraft(e.target.value)} />
      {draft !== null && draft !== value && (
        <div className="mt-1 flex gap-2">
          <button className="btn btn-primary" onClick={() => { onSave(draft); setDraft(null); }}>Save</button>
          <button className="btn" onClick={() => setDraft(null)}>Cancel</button>
        </div>
      )}
    </div>
  );
}

export function TransactionList({ items, empty = 'No transactions yet.' }: { items: Transaction[] | undefined; empty?: string }) {
  if (!items?.length) return <p className="text-ink-soft">{empty}</p>;
  return (
    <ul className="divide-y divide-rule">
      {items.map((t) => (
        <li key={t.id} className="py-1.5 text-sm">
          <div className="flex flex-wrap justify-between gap-x-3">
            <span className="font-semibold">
              {t.kind === 'coin' ? `${t.amount} ${t.currency_abbr}` : `${t.amount}× ${t.item_name}`}
            </span>
            <time className="text-ink-soft" dateTime={t.timestamp}>{new Date(t.timestamp).toLocaleString()}</time>
          </div>
          <div className="text-ink-soft">{t.from_label || 'World'} → {t.to_label || 'World'}{t.reason ? ` · ${t.reason}` : ''}</div>
        </li>
      ))}
    </ul>
  );
}

/** An item's name; tapping it shows where it comes from. An item with no known source gets no "User-created" note
 * (owner's choice), so there is nothing to open. */
export function ItemName({ i }: { i: Item }) {
  const name = (
    <>
      {i.quantity > 1 && <strong>{i.quantity}× </strong>}{i.name}
      {i.source_label && <span className="chip ml-1 text-xs">{i.source_label}</span>}
      {i.rarity && <span className="ml-1 text-ink-soft">· {i.rarity}</span>}
      {i.requires_attunement && <span className="ml-1 text-ink-soft">· attunement</span>}
    </>
  );
  if (i.source === 'custom' && !i.source_label) return <div className="min-h-[44px] min-w-0 flex-1 py-2">{name}</div>;
  return (
    <details className="min-w-0 flex-1">
      <summary className="min-h-[44px] cursor-pointer py-2">{name}</summary>
      <dl className="mb-1 ml-3 grid grid-cols-[auto_1fr] gap-x-2 text-xs text-ink-soft">
        {i.source !== 'custom' && <><dt className="font-semibold">Origin</dt><dd>{i.source === 'app' ? 'App-made' : 'SRD 5.2.1'}</dd></>}
        {i.source_label && <><dt className="font-semibold">{i.source_is_reference ? 'Reference source' : 'Source'}</dt><dd>{i.source_label}</dd></>}
      </dl>
    </details>
  );
}

export function ContainerView({ c, currencies, depth = 0, onItem }: { c: ContainerTree; currencies?: Currency[]; depth?: number; onItem?: (item: Item) => ReactNode }) {
  return (
    <div className={depth ? 'mt-2 border-l-2 border-rule pl-3' : ''}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-semibold">{c.name} <span className="text-sm text-ink-soft">({c.type.replace('_', ' ')})</span></span>
        <span className="text-sm text-ink-soft">{c.total_weight} lb · {formatCoins(c.coins, currencies)}</span>
      </div>
      {c.items.length > 0 && (
        <ul className="mt-1 space-y-1">
          {c.items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <ItemName i={i} />
              <span className="flex items-center gap-2 text-ink-soft">{formatCp(i.value_cp)}{i.shared && <span className="chip">Shared</span>}{onItem?.(i)}</span>
            </li>
          ))}
        </ul>
      )}
      {c.containers.map((k) => <ContainerView key={k.id} c={k} currencies={currencies} depth={depth + 1} onItem={onItem} />)}
    </div>
  );
}

/** A button that opens a file picker for a .json file, parses it, and hands the data on. Bad JSON is reported. */
/** A button that picks one file (the input itself is labelled for screen readers and tests). */
export function FileButton({ label, accept, onFile, disabled, className = 'btn', children }: {
  label: string; accept: string; onFile: (file: File) => unknown; disabled?: boolean; className?: string; children?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => input.current?.click()}>{children ?? label}</button>
      <input ref={input} type="file" accept={accept} className="sr-only" tabIndex={-1} aria-label={label}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void onFile(f); }} />
    </>
  );
}

export function JsonFileButton({ label, onData, disabled, className = 'btn' }: {
  label: string; onData: (data: unknown, fileName: string) => void | Promise<void>; disabled?: boolean; className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => input.current?.click()}>{label}</button>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        className="sr-only"
        tabIndex={-1}
        aria-label={label}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setError('');
          let data: unknown;
          try { data = JSON.parse(await file.text()); } catch { setError(`${file.name} isn’t valid JSON.`); return; }
          await onData(data, file.name);
        }}
      />
      {error && <p role="alert" className="text-sm font-semibold text-bad">{error}</p>}
    </>
  );
}
