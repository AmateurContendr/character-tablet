import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, post, put, useMutation, useQuery } from '@/api/client';
import type { ContainerTree, CreatureRow, DifficultyPreview, Encounter, EncounterRosterIn, Location, Npc, Player, Side } from '@/api/types';
import { ContainerView, ErrorText, Loading, Section } from '@/ui/components/common';
import { useCurrencies } from '@/ui/components/money';
import { useMenuAddons } from '@/ui/pages/addons/api';
import { EncounterLootDrop } from '@/ui/pages/addons/EncounterLootDrop';
import { LOOT } from '@/ui/pages/addons/loot';
import { CompendiumCreaturePicker, DifficultyMeter } from '@/ui/components/encounters';
import { PageHeader } from '@/ui/components/PageHeader';
import { useRole } from '@/ui/role';

interface Planned { key: string; name: string; count: number; cr: string; xp: number | null }
interface SideState { ids: number[]; plan: Planned[] }
interface LootLine { srd_key?: string; name: string; quantity: number }
interface Draft { name: string; locationId: number | null; friendly: SideState; enemy: SideState; loot: LootLine[]; coins: Record<string, string>; lootDropId?: number | null }

const emptySide: SideState = { ids: [], plan: [] };

function roster(d: Draft): EncounterRosterIn {
  const side = (s: SideState) => ({ creature_ids: s.ids, statblocks: s.plan.map((p) => ({ statblock_key: p.key, count: p.count })) });
  return { friendly: side(d.friendly), enemy: side(d.enemy) };
}

function fromEncounter(e: Encounter): Draft {
  const side = (s: Side): SideState => ({
    ids: e.participants.filter((p) => p.side === s).map((p) => p.creature_id),
    plan: e.plan.filter((p) => p.side === s).map((p) => ({ key: p.statblock_key, name: p.name, count: p.count, cr: p.cr, xp: p.xp })),
  });
  return { name: e.name, locationId: e.location_id, friendly: side('friendly'), enemy: side('enemy'), loot: [], coins: {} };
}

/** Create Encounter (and Edit): page 1 is the players' side, page 2 the enemy side, difficulty, name and location. */
export default function DmEncounterBuilderPage() {
  const { cid } = useRole();
  const { eid } = useParams();
  const editing = eid ? Number(eid) : null;
  const players = useQuery<Player[]>(cid ? `/api/campaigns/${cid}/players` : null);
  const existing = useQuery<Encounter>(editing ? `/api/encounters/${editing}` : null);
  if (!cid) return null;
  const title = editing ? 'Edit encounter' : 'Create Encounter';
  // Start from the encounter being edited, or (new) with the whole party on the players' side.
  const initial: Draft | null = editing
    ? existing.data ? fromEncounter(existing.data) : null
    : players.data ? { name: '', locationId: null, friendly: { ids: players.data.map((p) => p.id), plan: [] }, enemy: emptySide, loot: [], coins: {} } : null;
  if (!initial) return <div className="space-y-3"><PageHeader title={title} /><ErrorText>{existing.error ?? players.error}</ErrorText><Loading /></div>;
  return <Builder cid={cid} editing={editing} title={title} initial={initial} existingLoot={existing.data?.loot ?? null} linkedDrops={existing.data?.loot_drops ?? []} />;
}

function Builder({ cid, editing, title, initial, existingLoot, linkedDrops }: {
  cid: number; editing: number | null; title: string; initial: Draft; existingLoot: ContainerTree | null; linkedDrops: { id: number; name: string }[];
}) {
  const lootDrops = useMenuAddons(cid, null, true).some((a) => a.key === LOOT);
  const [params, setParams] = useSearchParams();
  const step = params.get('step') === 'enemies' ? 'enemies' : 'players';
  const nav = useNavigate();
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`);
  const npcs = useQuery<Npc[]>(`/api/campaigns/${cid}/npcs`);
  const locations = useQuery<Location[]>(`/api/campaigns/${cid}/locations`).data ?? [];
  const [draft, setDraft] = useState<Draft>(initial);
  const [preview, setPreview] = useState<DifficultyPreview | null>(null);
  const save = useMutation();
  const nameId = useId();
  const locId = useId();
  const top = useRef<HTMLDivElement>(null);

  // The difficulty is worked out by the back end (SRD 5.2.1 rules) whenever the sides change.
  const rosterKey = JSON.stringify(roster(draft));
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      api<DifficultyPreview>(`/api/campaigns/${cid}/encounter-difficulty`, { method: 'POST', json: JSON.parse(rosterKey) })
        .then((d) => alive && setPreview(d)).catch(() => alive && setPreview(null));
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [cid, rosterKey]);

  useEffect(() => { top.current?.scrollIntoView?.({ block: 'start' }); }, [step]);

  const setSide = (s: Side, fn: (x: SideState) => SideState) => setDraft({ ...draft, [s]: fn(draft[s]) });
  const other = (s: Side) => new Set(draft[s === 'friendly' ? 'enemy' : 'friendly'].ids);
  const toggle = (s: Side, id: number, on: boolean) =>
    setSide(s, (x) => ({ ...x, ids: on ? [...x.ids, id] : x.ids.filter((i) => i !== id) }));
  const addPlanned = (s: Side, c: CreatureRow) => setSide(s, (x) => {
    const have = x.plan.find((p) => p.key === c.key);
    return {
      ...x,
      plan: have ? x.plan.map((p) => (p.key === c.key ? { ...p, count: Math.min(50, p.count + 1) } : p))
        : [...x.plan, { key: c.key, name: c.name, count: 1, cr: c.cr, xp: c.xp }],
    };
  });
  const setCount = (s: Side, key: string, n: number) =>
    setSide(s, (x) => ({ ...x, plan: n <= 0 ? x.plan.filter((p) => p.key !== key) : x.plan.map((p) => (p.key === key ? { ...p, count: Math.min(50, n) } : p)) }));

  const submit = async () => {
    const coins = Object.fromEntries(Object.entries(draft.coins).filter(([, n]) => Number(n) > 0).map(([k, n]) => [k, Number(n)]));
    const loot = draft.loot.length || Object.keys(coins).length ? { items: draft.loot, coins } : undefined;
    const body = { name: draft.name.trim(), location_id: draft.locationId, roster: roster(draft), loot, loot_drop_id: draft.lootDropId ?? null };
    const enc = await save.run(() => (editing ? put<Encounter>(`/api/encounters/${editing}`, body) : post<Encounter>(`/api/campaigns/${cid}/encounters`, body)));
    if (enc) nav(`/c/${cid}/dm/combat`);
  };

  const pcs = players.data ?? [];
  const allNpcs = npcs.data ?? [];
  const stepper = (
    <ol className="flex flex-wrap gap-2 text-sm" aria-label="Steps">
      {(['players', 'enemies'] as const).map((s, i) => (
        <li key={s} aria-current={step === s ? 'step' : undefined}
          className={`chip ${step === s ? 'border-accent bg-accent text-accent-ink' : ''}`}>{i + 1}. {s === 'players' ? 'Players’ side' : 'Enemy side'}</li>
      ))}
    </ol>
  );

  return (
    <div className="space-y-3" ref={top}>
      <PageHeader title={title} subtitle={step === 'players' ? 'Who fights on the players’ side' : 'Who they face, how hard it is, and where'}
        actions={<Link className="btn" to={`/c/${cid}/dm/combat`}>Cancel</Link>} />
      {stepper}
      {step === 'players' ? (
        <>
          <Section title="Player characters">
            {!players.data ? <Loading /> : !pcs.length ? <p className="text-ink-soft">This campaign has no player characters yet.</p> : (
              <div className="flex flex-wrap gap-1.5">
                {pcs.filter((p) => !other('friendly').has(p.id)).map((p) => (
                  <label key={p.id} className="chip min-h-[44px] cursor-pointer">
                    <input type="checkbox" checked={draft.friendly.ids.includes(p.id)} onChange={(e) => toggle('friendly', p.id, e.target.checked)} />
                    {p.name} <span className="text-ink-soft">· {p.class_name} {p.level}</span>
                  </label>
                ))}
              </div>
            )}
          </Section>
          <Section title="Allies">
            <p className="mb-2 text-sm text-ink-soft">Creatures fighting alongside the party: NPCs from this campaign, or creatures from the Library.</p>
            <NpcChecklist npcs={allNpcs.filter((n) => !other('friendly').has(n.id))} chosen={draft.friendly.ids} onToggle={(id, on) => toggle('friendly', id, on)} label="Campaign NPCs" />
            <PlannedList side="friendly" plan={draft.friendly.plan} onCount={(k, n) => setCount('friendly', k, n)} />
            <details className="mt-2">
              <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">Add creatures from the Library</summary>
              <CompendiumCreaturePicker label="Search the Library" onAdd={(c) => addPlanned('friendly', c)} />
            </details>
          </Section>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn btn-primary" onClick={() => setParams({ step: 'enemies' })}>Next: Enemy side ▶</button>
          </div>
        </>
      ) : (
        <>
          <Section title="Enemies">
            <PlannedList side="enemy" plan={draft.enemy.plan} onCount={(k, n) => setCount('enemy', k, n)} />
            {draft.enemy.ids.length > 0 && (
              <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Campaign NPCs on the enemy side">
                {draft.enemy.ids.map((id) => {
                  const n = allNpcs.find((x) => x.id === id) ?? pcs.find((x) => x.id === id);
                  return <li key={id} className="chip">{n?.name ?? `#${id}`}{preview?.creature_xp[id] != null ? ` · ${preview.creature_xp[id]?.toLocaleString()} XP` : ''}</li>;
                })}
              </ul>
            )}
            {!draft.enemy.plan.length && !draft.enemy.ids.length && <p className="mb-2 text-ink-soft">No enemies yet. Add creatures from the Library below.</p>}
            <CompendiumCreaturePicker label="Search the Library" onAdd={(c) => addPlanned('enemy', c)} />
            <details className="mt-2">
              <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">Campaign NPCs</summary>
              <NpcChecklist npcs={allNpcs.filter((n) => !other('enemy').has(n.id))} chosen={draft.enemy.ids} onToggle={(id, on) => toggle('enemy', id, on)} label="NPCs from this campaign" />
            </details>
          </Section>
          <Section title="Difficulty">
            {preview ? <DifficultyMeter d={preview} /> : <Loading what="Working out the difficulty" />}
          </Section>
          <Section title="Details">
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <label className="label" htmlFor={nameId}>Name</label>
                <input id={nameId} className="field mt-1" value={draft.name} maxLength={200} required onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor={locId}>Location (optional)</label>
                <select id={locId} className="field mt-1" value={draft.locationId ?? ''} onChange={(e) => setDraft({ ...draft, locationId: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">No location</option>
                  {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </div>
            </div>
          </Section>
          <LootSection cid={cid} existing={editing ? existingLoot : null} lines={draft.loot} coins={draft.coins}
            onLines={(loot) => setDraft({ ...draft, loot })} onCoins={(c) => setDraft({ ...draft, coins: c })}
            open={!!draft.lootDropId}
            dropBlock={lootDrops ? (
              <EncounterLootDrop cid={cid} roster={roster(draft)} encounterName={draft.name.trim()} linked={editing ? linkedDrops : []}
                chosen={draft.lootDropId ?? null} onChoose={(id) => setDraft((d) => ({ ...d, lootDropId: id }))} />
            ) : null} />
          <ErrorText>{save.error}</ErrorText>
          <div className="flex flex-wrap justify-between gap-2">
            <button type="button" className="btn" onClick={() => setParams({})}>◀ Back: Players’ side</button>
            <button type="button" className="btn btn-primary" disabled={!draft.name.trim() || save.busy} onClick={() => void submit()}>
              {editing ? 'Save encounter' : 'Create Encounter'}
            </button>
          </div>
          {!draft.name.trim() && <p className="text-right text-sm text-ink-soft">Give the encounter a name to create it.</p>}
        </>
      )}
    </div>
  );
}

function NpcChecklist({ npcs, chosen, onToggle, label }: { npcs: Npc[]; chosen: number[]; onToggle: (id: number, on: boolean) => void; label: string }) {
  if (!npcs.length) return <p className="text-sm text-ink-soft">No NPCs in this campaign to add.</p>;
  return (
    <fieldset>
      <legend className="label">{label}</legend>
      <div className="mt-1 flex max-h-60 flex-wrap gap-1.5 overflow-y-auto">
        {npcs.map((n) => (
          <label key={n.id} className="chip min-h-[44px] cursor-pointer">
            <input type="checkbox" checked={chosen.includes(n.id)} onChange={(e) => onToggle(n.id, e.target.checked)} />
            {n.name}{n.challenge_rating ? <span className="text-ink-soft"> · CR {n.challenge_rating}</span> : null}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function PlannedList({ side, plan, onCount }: { side: Side; plan: Planned[]; onCount: (key: string, n: number) => void }) {
  if (!plan.length) return null;
  return (
    <ul className="mb-3 divide-y divide-rule rounded-lg border border-rule" aria-label={side === 'enemy' ? 'Chosen enemies' : 'Chosen allies'}>
      {plan.map((p) => (
        <li key={p.key} className="flex flex-wrap items-center gap-2 px-2 py-1">
          <span className="min-w-0 flex-1">
            <strong>{p.name}</strong>
            <span className="block text-sm text-ink-soft">CR {p.cr}{p.xp != null ? ` · ${p.xp.toLocaleString()} XP each` : ''}</span>
          </span>
          <button type="button" className="btn" aria-label={`One fewer ${p.name}`} onClick={() => onCount(p.key, p.count - 1)}>−</button>
          <span className="w-8 text-center font-bold" aria-label={`${p.count} ${p.name}`}>{p.count}</span>
          <button type="button" className="btn" aria-label={`One more ${p.name}`} onClick={() => onCount(p.key, p.count + 1)}>+</button>
          <button type="button" className="btn btn-ghost" aria-label={`Remove ${p.name}`} onClick={() => onCount(p.key, 0)}>✕</button>
        </li>
      ))}
    </ul>
  );
}

/** Optional loot: Library items, the DM's own items and coins, put in the encounter's hidden loot container. */
function LootSection({ cid, existing, lines, coins, onLines, onCoins, dropBlock, open }: {
  cid: number; existing: ContainerTree | null; lines: LootLine[]; coins: Record<string, string>;
  onLines: (l: LootLine[]) => void; onCoins: (c: Record<string, string>) => void; dropBlock?: React.ReactNode; open?: boolean;
}) {
  const currencies = useCurrencies(cid);
  const [q, setQ] = useState('');
  const [own, setOwn] = useState('');
  const found = useQuery<{ key: string; name: string; user_created: boolean }[]>(q.trim().length > 1 ? `/api/compendium/items?q=${encodeURIComponent(q.trim())}` : null).data ?? [];
  const searchId = useId();
  const ownId = useId();
  const hasExisting = !!existing && (existing.items.length > 0 || Object.values(existing.coins ?? {}).some((n) => n > 0));
  const add = (l: LootLine) => {
    const same = lines.find((x) => (l.srd_key ? x.srd_key === l.srd_key : !x.srd_key && x.name === l.name));
    onLines(same ? lines.map((x) => (x === same ? { ...x, quantity: x.quantity + 1 } : x)) : [...lines, l]);
  };
  return (
    <details className="card p-3 md:p-4" open={lines.length > 0 || hasExisting || open}>
      <summary className="flex min-h-[44px] cursor-pointer items-center font-display text-lg font-semibold">Loot (optional)</summary>
      <p className="mb-2 text-sm text-ink-soft">Kept hidden from players in this encounter’s loot container until you hand it out from the encounter’s preview in the encounter list.</p>
      {hasExisting && existing && (
        <div className="mb-3">
          <h3 className="font-semibold">Already in the loot</h3>
          <ContainerView c={existing} currencies={currencies} />
        </div>
      )}
      {lines.length > 0 && (
        <ul className="mb-3 divide-y divide-rule rounded-lg border border-rule" aria-label="Loot to add">
          {lines.map((l, i) => (
            <li key={`${l.srd_key ?? ''}${l.name}`} className="flex items-center gap-2 px-2 py-1">
              <span className="flex-1"><strong>{l.name}</strong>{l.srd_key ? '' : <span className="text-sm text-ink-soft"> · User-created</span>}</span>
              <span className="font-bold" aria-label={`${l.quantity} ${l.name}`}>× {l.quantity}</span>
              <button type="button" className="btn btn-ghost" aria-label={`Remove ${l.name} from the loot`} onClick={() => onLines(lines.filter((_, j) => j !== i))}>✕</button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label className="label" htmlFor={searchId}>Add an item from the Library</label>
          <input id={searchId} type="search" className="field mt-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. rope, potion, cloak" />
          <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Library items">
            {found.slice(0, 12).map((f) => (
              <li key={f.key}><button type="button" className="chip min-h-[44px]" onClick={() => add({ srd_key: f.key, name: f.name, quantity: 1 })}>+ {f.name}{f.user_created ? ' (User-created)' : ''}</button></li>
            ))}
          </ul>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); if (own.trim()) { add({ name: own.trim(), quantity: 1 }); setOwn(''); } }}>
          <label className="label" htmlFor={ownId}>Add your own item</label>
          <div className="mt-1 flex gap-2">
            <input id={ownId} className="field" value={own} maxLength={200} onChange={(e) => setOwn(e.target.value)} placeholder="e.g. Silver key with an owl crest" />
            <button className="btn" disabled={!own.trim()}>Add</button>
          </div>
        </form>
      </div>
      {currencies.length > 0 && (
        <fieldset className="mt-3">
          <legend className="label">Coins</legend>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {[...currencies].sort((a, b) => b.value_in_copper - a.value_in_copper).map((c) => (
              <div key={c.id} className="w-20">
                <label className="label" htmlFor={`loot-${c.abbreviation}`} title={c.name}>{c.abbreviation}</label>
                <input id={`loot-${c.abbreviation}`} className="field mt-0.5" inputMode="numeric" value={coins[c.abbreviation] ?? ''}
                  onChange={(e) => onCoins({ ...coins, [c.abbreviation]: e.target.value.replace(/[^0-9]/g, '') })} />
              </div>
            ))}
          </div>
        </fieldset>
      )}
      {dropBlock}
    </details>
  );
}
