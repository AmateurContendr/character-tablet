import { useState, type ReactNode } from 'react';
import { post, put, useMutation } from '@/api/client';
import type { CombatCard, Economy, Move, MoveCost } from '@/api/types';
import { ErrorText, signed } from '@/ui/components/common';

const FULL = 2;

/** Action: a circle, full when unused, half-filled when half spent on a Multiattack attack, empty when spent. */
export function ActionIcon({ halves, size = 22 }: { halves: number; size?: number }) {
  const on = halves > 0;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className={on ? 'text-accent' : 'text-ink-soft'}>
      <circle cx="12" cy="12" r="9" fill={halves >= FULL ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2.5" />
      {halves === 1 && <path d="M12 3 A9 9 0 0 0 12 21 Z" fill="currentColor" />}
    </svg>
  );
}

/** Bonus Action: a triangle, filled when unused. */
export function BonusIcon({ on, size = 22 }: { on: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className={on ? 'text-accent' : 'text-ink-soft'}>
      <path d="M12 3 L21.5 20 H2.5 Z" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
    </svg>
  );
}

/** Reaction: an exclamation point, solid when unused, outlined when used. */
export function ReactionIcon({ on, size = 22 }: { on: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className={on ? 'text-accent' : 'text-ink-soft'}>
      <path d="M9.5 2.5 H14.5 L13.5 15 H10.5 Z" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="12" cy="19.5" r="2.3" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

const actionState = (h: number) => (h >= FULL ? 'unused' : h === 1 ? 'half spent' : 'spent');

/** This turn's action(s), Bonus Action and Reaction. With onToggle (the DM), each one is a button that restores or
 * removes it. */
export function ResourcePips({ economy, onToggle, size = 22, name }: {
  economy: Economy; size?: number; name?: string;
  onToggle?: (kind: MoveCost, slot: number, available: boolean) => void;
}) {
  const who = name ? ` for ${name}` : '';
  const items = [
    ...economy.actions.map((h, i) => ({
      key: `a${i}`, kind: 'action' as const, slot: i, full: h >= FULL, icon: <ActionIcon halves={h} size={size} />,
      label: `${economy.actions.length > 1 ? `Action ${i + 1}` : 'Action'}${i > 0 && economy.hasted ? ' (Haste)' : ''}: ${actionState(h)}`,
    })),
    { key: 'b', kind: 'bonus' as const, slot: 0, full: economy.bonus, icon: <BonusIcon on={economy.bonus} size={size} />, label: `Bonus Action: ${economy.bonus ? 'unused' : 'used'}` },
    { key: 'r', kind: 'reaction' as const, slot: 0, full: economy.reaction, icon: <ReactionIcon on={economy.reaction} size={size} />, label: `Reaction: ${economy.reaction ? 'unused' : 'used'}` },
  ];
  if (!onToggle) {
    return (
      <span className="inline-flex items-center gap-1" role="img" aria-label={items.map((x) => x.label).join(', ') + who}>
        {items.map((x) => <span key={x.key}>{x.icon}</span>)}
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {items.map((x) => (
        <button key={x.key} type="button" className="btn btn-ghost min-w-[44px] px-1"
          aria-label={`${x.label}${who}. ${x.full ? 'Remove it' : 'Restore it'}`} title={`${x.label}. Tap to ${x.full ? 'remove' : 'restore'}.`}
          onClick={() => onToggle(x.kind, x.slot, !x.full)}>
          {x.icon}
        </button>
      ))}
    </span>
  );
}

const HEADINGS: Record<MoveCost, { title: string; icon: (on: boolean) => ReactNode }> = {
  action: { title: 'Actions', icon: (on) => <ActionIcon halves={on ? FULL : 0} size={20} /> },
  bonus: { title: 'Bonus Actions', icon: (on) => <BonusIcon on={on} size={20} /> },
  reaction: { title: 'Reactions', icon: (on) => <ReactionIcon on={on} size={20} /> },
};

function available(e: Economy, m: Pick<Move, 'cost' | 'multiattack'>): boolean {
  if (m.cost === 'bonus') return e.bonus;
  if (m.cost === 'reaction') return e.reaction;
  return m.multiattack ? e.actions.some((h) => h > 0) : e.actions.includes(FULL);
}

/**
 * One combatant's combat panel: modifiers, saves, ability checks and Speed, then what they can do with their action,
 * Bonus Action and Reaction. `base` is where moves go: the DM's /api/participants/{id}, or the player's
 * /api/campaigns/{cid}/as-player/{pid}/encounters/{eid}.
 */
export function CombatPanel({ card, base, dm = false }: { card: CombatCard; base: string; dm?: boolean }) {
  const { run, busy, error } = useMutation();
  const e = card.economy;
  // A player acts on their own turn (Reactions any time); the DM can record a move at any time.
  const mayAct = (cost: MoveCost) => card.running && (dm || cost === 'reaction' || card.is_current);
  const use = (m: Move) => run(() => post(`${base}/use`, { move_id: m.id }));
  const toggle = (kind: MoveCost, slot: number, avail: boolean) => run(() => put(`${base}/economy`, { kind, slot, available: avail }));
  const you = !dm;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="font-display text-xl font-semibold">{card.name}</h3>
        {card.is_current && <span className="chip border-accent font-semibold text-accent">{you ? 'Your turn' : 'Their turn'}</span>}
        <span className="text-sm text-ink-soft">{card.side === 'friendly' ? 'Friendly' : 'Enemy'} · HP {card.hp.current}/{card.hp.max}{card.hp.temp ? ` (+${card.hp.temp} temp)` : ''}</span>
        {card.conditions.length > 0 && <span className="text-sm text-warn">{card.conditions.join(' · ')}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2" aria-label="This turn">
        <ResourcePips economy={e} name={card.name} onToggle={dm ? toggle : undefined} />
        {e.hasted && <span className="chip">Hasted{e.haste_turns != null ? ` · ${e.haste_turns} ${e.haste_turns === 1 ? 'turn' : 'turns'} left` : ''}</span>}
      </div>
      {dm && <p className="text-sm text-ink-soft">Tap a symbol to restore or remove it.</p>}
      {!card.running && <p className="text-sm text-ink-soft">The encounter isn’t running: start it to spend actions.</p>}
      {card.running && you && !card.is_current && <p className="text-sm text-ink-soft">Actions and Bonus Actions are for your turn; a Reaction can be taken any time.</p>}
      <ErrorText>{error}</ErrorText>

      <Numbers card={card} />

      {(['action', 'bonus', 'reaction'] as const).map((cost) => {
        const list = card.moves.filter((m) => m.cost === cost);
        const groups = [...new Set(list.map((m) => m.group))];
        const on = cost === 'action' ? e.actions.some((h) => h > 0) : cost === 'bonus' ? e.bonus : e.reaction;
        return (
          <section key={cost} aria-labelledby={`moves-${cost}-${card.participant_id}`} className="rounded-lg border border-rule p-2">
            <h4 id={`moves-${cost}-${card.participant_id}`} className="flex items-center gap-2 font-display text-lg font-semibold">
              {HEADINGS[cost].icon(on)}{HEADINGS[cost].title}
            </h4>
            {cost === 'action' && card.multiattack && (
              <p className="mt-1 text-sm text-ink-soft"><strong className="text-ink">Multiattack.</strong> {card.multiattack} Each Multiattack attack spends half an action.</p>
            )}
            {cost === 'bonus' && <PotionMoves card={card} base={base} canDrink={mayAct('bonus') && e.bonus} busy={busy} />}
            {groups.map((g) => (
              <div key={g} className="mt-2">
                <h5 className="text-sm font-semibold uppercase tracking-wide text-ink-soft">{g}</h5>
                <ul className="mt-1 grid gap-1 sm:grid-cols-2">
                  {list.filter((m) => m.group === g).map((m) => (
                    <MoveRow key={m.id} m={m} disabled={busy || !mayAct(cost) || !available(e, m)} onUse={() => use(m)} />
                  ))}
                </ul>
              </div>
            ))}
          </section>
        );
      })}
      {dm && <HasteControl card={card} base={base} />}
    </div>
  );
}

function MoveRow({ m, disabled, onUse }: { m: Move; disabled: boolean; onUse: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-lg border border-rule">
      <div className="flex items-stretch">
        <button type="button" className="btn btn-ghost min-h-[44px] flex-1 justify-start rounded-r-none text-left" disabled={disabled} onClick={onUse}
          aria-label={`${m.name}${m.multiattack ? ' (Multiattack)' : ''}${m.detail ? `: ${m.detail}` : ''}`}>
          <span className="flex flex-col">
            <span className="font-semibold">{m.group === 'Spells' ? 'Cast ' : ''}{m.name}</span>
            {m.multiattack && <span className="text-xs font-semibold uppercase tracking-wide text-accent">Multiattack</span>}
            {m.detail && <span className="text-sm font-normal text-ink-soft">{m.detail}</span>}
          </span>
        </button>
        {m.desc && (
          <button type="button" className="btn btn-ghost min-w-[44px] rounded-l-none px-2" aria-expanded={open}
            aria-label={`Rules for ${m.name}`} onClick={() => setOpen(!open)}>ⓘ</button>
        )}
      </div>
      {open && <p className="whitespace-pre-line border-t border-rule p-2 text-sm">{m.desc}</p>}
    </li>
  );
}

function PotionMoves({ card, base, canDrink, busy }: { card: CombatCard; base: string; canDrink: boolean; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const { run, error } = useMutation();
  const count = card.potions.reduce((n, p) => n + p.quantity, 0);
  return (
    <div className="mt-2">
      <h5 className="text-sm font-semibold uppercase tracking-wide text-ink-soft">Potions</h5>
      <button type="button" className="btn btn-ghost mt-1 w-full justify-start rounded-lg border border-rule text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="flex flex-col">
          <span className="font-semibold">Drink a potion</span>
          <span className="text-sm font-normal text-ink-soft">{count ? `${count} in inventory` : 'No potions in inventory'}</span>
        </span>
      </button>
      {open && (
        <div className="mt-1 rounded-lg border border-rule p-2">
          <p className="text-sm text-ink-soft">{card.rules.using_a_potion}</p>
          {card.potions.length ? (
            <ul className="mt-2 space-y-1" aria-label="Potions">
              {card.potions.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-2">
                  <span className="flex-1"><strong>{p.name}</strong>{p.quantity > 1 && <span className="text-ink-soft"> ×{p.quantity}</span>}</span>
                  <button type="button" className="btn btn-primary" disabled={busy || !canDrink} aria-label={`Drink ${p.name}`}
                    onClick={() => run(() => post(`${base}/drink`, { item_id: p.id }))}>Drink</button>
                  {p.description && <p className="w-full text-sm text-ink-soft">{p.description}</p>}
                </li>
              ))}
            </ul>
          ) : <p className="mt-1 text-sm">Nothing to drink: potions in the inventory (or a bag in it) show here.</p>}
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </div>
  );
}

function HasteControl({ card, base }: { card: CombatCard; base: string }) {
  const { run, busy, error } = useMutation();
  const [turns, setTurns] = useState(String(card.rules.haste_turns));
  const [forever, setForever] = useState(false);
  const e = card.economy;
  return (
    <section className="rounded-lg border border-rule p-2" aria-label={`Haste for ${card.name}`}>
      <h4 className="font-display text-lg font-semibold">Haste</h4>
      <p className="text-sm text-ink-soft">An extra action each turn. {card.rules.haste_limit}</p>
      {e.hasted ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span>{e.haste_turns == null ? 'Until removed' : `${e.haste_turns} ${e.haste_turns === 1 ? 'turn' : 'turns'} left`}</span>
          <button className="btn" disabled={busy} onClick={() => run(() => put(`${base}/haste`, { on: false }))}>Remove Haste</button>
        </div>
      ) : (
        <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(ev) => { ev.preventDefault(); void run(() => put(`${base}/haste`, { on: true, turns: forever ? null : Math.max(1, Number(turns) || 1) })); }}>
          <div>
            <label className="label" htmlFor={`haste-${card.participant_id}`}>Turns</label>
            <input id={`haste-${card.participant_id}`} className="field mt-1 w-20" inputMode="numeric" value={turns} disabled={forever}
              onChange={(ev) => setTurns(ev.target.value.replace(/\D/g, ''))} />
          </div>
          <label className="chip min-h-[44px]"><input type="checkbox" checked={forever} onChange={(ev) => setForever(ev.target.checked)} /> Until removed</label>
          <button className="btn btn-primary" disabled={busy}>Haste</button>
        </form>
      )}
      <ErrorText>{error}</ErrorText>
    </section>
  );
}

/** Ability modifiers with saves, Speed and the other key numbers, and every ability check. */
function Numbers({ card }: { card: CombatCard }) {
  const s = card.stats;
  const saves = new Map(s.saves.map((x) => [x.key, x]));
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-2 gap-1 text-center sm:grid-cols-4">
        {([['Speed', `${s.speed} ft`], ['AC', s.armor_class], ['Initiative', signed(s.initiative_bonus)], ['Proficiency', signed(s.proficiency_bonus)]] as const).map(([k, v]) => (
          <div key={k} className="rounded-lg border border-rule p-1"><dt className="text-xs uppercase text-ink-soft">{k}</dt><dd className="text-lg font-bold">{v}</dd></div>
        ))}
      </dl>
      <table className="w-full text-sm">
        <caption className="mb-1 text-left font-semibold">Ability modifiers and saving throws</caption>
        <thead><tr><th scope="col" className="text-left font-normal text-ink-soft">Ability</th><th scope="col" className="text-right font-normal text-ink-soft">Modifier</th><th scope="col" className="text-right font-normal text-ink-soft">Save</th></tr></thead>
        <tbody className="divide-y divide-rule">
          {s.abilities.map((a) => {
            const sv = saves.get(a.key);
            return <tr key={a.key}>
              <th scope="row" className="py-1 text-left font-semibold">{a.abbr}</th>
              <td className="py-1 text-right font-bold" title={`Score ${a.score}`}>{signed(a.modifier)}</td>
              <td className={`py-1 text-right ${sv?.proficient ? 'font-bold text-accent' : ''}`}>{signed(sv?.bonus)}{sv?.proficient && <span className="sr-only"> (proficient)</span>}</td>
            </tr>;
          })}
        </tbody>
      </table>
      {(s.spell_save_dc != null || s.spell_attack_bonus != null) && (
        <p className="text-sm">Spell attack {signed(s.spell_attack_bonus)} · Spell save DC {s.spell_save_dc}</p>
      )}
      <details open>
        <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">Ability checks</summary>
        <ul className="divide-y divide-rule text-sm" aria-label="Ability checks">
          {s.skills.map((k) => (
            <li key={k.key} className="flex justify-between gap-1 py-0.5"><span>{k.name} <span className="hidden text-ink-soft sm:inline">({k.ability})</span></span><strong>{signed(k.bonus)}</strong></li>
          ))}
        </ul>
      </details>
    </div>
  );
}
