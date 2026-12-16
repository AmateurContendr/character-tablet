import { useEffect, useId, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, post, put, useMutation, useQuery } from '@/api/client';
import type { ContainerTree, CreatureRow, DifficultyPreview, Encounter, EncounterRosterIn, EncounterSlot, Location, Npc, Player, Side } from '@/api/types';
import { BottomSheet } from '@/ui/components/BottomSheet';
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
interface Draft {
  name: string; locationId: number | null; friendly: SideState; enemy: SideState; noncombatant: SideState;
  loot: LootLine[]; coins: Record<string, string>; lootDropId?: number | null;
}

const SLOTS: EncounterSlot[] = ['friendly', 'enemy', 'noncombatant'];
const SLOT_LABEL: Record<EncounterSlot, string> = { friendly: 'Party side', enemy: 'Enemy side', noncombatant: 'Noncombatants' };
const emptySide: SideState = { ids: [], plan: [] };

function roster(d: Draft): EncounterRosterIn {
  const side = (s: SideState) => ({ creature_ids: s.ids, statblocks: s.plan.map((p) => ({ statblock_key: p.key, count: p.count })) });
  return { friendly: side(d.friendly), enemy: side(d.enemy), noncombatant: side(d.noncombatant) };
}

function fromEncounter(e: Encounter): Draft {
  const plan = (s: EncounterSlot) => e.plan.filter((p) => p.side === s).map((p) => ({ key: p.statblock_key, name: p.name, count: p.count, cr: p.cr, xp: p.xp }));
  const side = (s: Side): SideState => ({ ids: e.participants.filter((p) => p.side === s).map((p) => p.creature_id), plan: plan(s) });
  return {
    name: e.name, locationId: e.location_id, friendly: side('friendly'), enemy: side('enemy'),
    noncombatant: { ids: (e.noncombatants ?? []).map((n) => n.creature_id), plan: plan('noncombatant') }, loot: [], coins: {},
  };
}

/** What was clicked: a campaign creature (players and NPCs) or a Library creature (planned, with a count). */
type Pick = { kind: 'creature'; id: number; name: string } | { kind: 'library'; row: Planned };

/** Create Encounter (and Edit): name on top; roster and Library search on the left; on the right a T chart of the
 * party and enemy sides with the noncombatants across the bottom, and the XP counter. */
export default function DmEncounterBuilderPage() {
  const { cid } = useRole();
  const { eid } = useParams();
  const editing = eid ? Number(eid) : null;
  const players = useQuery<Player[]>(cid ? `/api/campaigns/${cid}/players` : null);
  const existing = useQuery<Encounter>(editing ? `/api/encounters/${editing}` : null);
  if (!cid) return null;
  const title = editing ? 'Edit encounter' : 'Create Encounter';
  // Start from the encounter being edited, or (new) with the whole party on the party side.
  const initial: Draft | null = editing
    ? existing.data ? fromEncounter(existing.data) : null
    : players.data ? { name: '', locationId: null, friendly: { ids: players.data.map((p) => p.id), plan: [] }, enemy: emptySide, noncombatant: emptySide, loot: [], coins: {} } : null;
  if (!initial) return <div className="space-y-3"><PageHeader title={title} /><ErrorText>{existing.error ?? players.error}</ErrorText><Loading /></div>;
  return <Builder cid={cid} editing={editing} title={title} initial={initial} existingLoot={existing.data?.loot ?? null} linkedDrops={existing.data?.loot_drops ?? []} />;
}

function Builder({ cid, editing, title, initial, existingLoot, linkedDrops }: {
  cid: number; editing: number | null; title: string; initial: Draft; existingLoot: ContainerTree | null; linkedDrops: { id: number; name: string }[];
}) {
  const lootDrops = useMenuAddons(cid, null, true).some((a) => a.key === LOOT);
  const nav = useNavigate();
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`);
  const npcs = useQuery<Npc[]>(`/api/campaigns/${cid}/npcs`);
  const locations = useQuery<Location[]>(`/api/campaigns/${cid}/locations`).data ?? [];
  const [draft, setDraft] = useState<Draft>(initial);
  const [preview, setPreview] = useState<DifficultyPreview | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [npcFilter, setNpcFilter] = useState('');
  const save = useMutation();
  const nameId = useId();
  const locId = useId();
  const npcFilterId = useId();

  // The difficulty and XP are worked out by the back end (SRD 5.2.1 rules) whenever the roster changes.
  const rosterKey = JSON.stringify(roster(draft));
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      api<DifficultyPreview>(`/api/campaigns/${cid}/encounter-difficulty`, { method: 'POST', json: JSON.parse(rosterKey) })
        .then((d) => alive && setPreview(d)).catch(() => alive && setPreview(null));
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [cid, rosterKey]);

  const pcs = players.data ?? [];
  const allNpcs = npcs.data ?? [];
  const placedIds = new Set(SLOTS.flatMap((s) => draft[s].ids));
  const slotOf = (p: Pick): EncounterSlot | null =>
    SLOTS.find((s) => (p.kind === 'creature' ? draft[s].ids.includes(p.id) : draft[s].plan.some((x) => x.key === p.row.key))) ?? null;

  /** Put a creature on a side (or take it out with null). A Library creature moves as a whole group. */
  const place = (p: Pick, to: EncounterSlot | null) => setDraft((d) => {
    const next = { ...d };
    for (const s of SLOTS) {
      next[s] = p.kind === 'creature'
        ? { ...d[s], ids: d[s].ids.filter((i) => i !== p.id) }
        : { ...d[s], plan: d[s].plan.filter((x) => x.key !== p.row.key) };
    }
    if (to) {
      const from = slotOf(p);
      const count = p.kind === 'library' ? (from ? d[from].plan.find((x) => x.key === p.row.key)?.count ?? p.row.count : p.row.count) : 0;
      next[to] = p.kind === 'creature' ? { ...next[to], ids: [...next[to].ids, p.id] } : { ...next[to], plan: [...next[to].plan, { ...p.row, count }] };
    }
    return next;
  });
  const setCount = (key: string, n: number) => setDraft((d) => {
    const next = { ...d };
    for (const s of SLOTS) {
      next[s] = { ...d[s], plan: n <= 0 ? d[s].plan.filter((x) => x.key !== key) : d[s].plan.map((x) => (x.key === key ? { ...x, count: Math.min(50, n) } : x)) };
    }
    return next;
  });
  const addLibrary = (c: CreatureRow, to: EncounterSlot) => {
    const row = { key: c.key, name: c.name, count: 1, cr: c.cr, xp: c.xp };
    const at = slotOf({ kind: 'library', row });
    if (at === to) {
      const have = draft[to].plan.find((x) => x.key === c.key);
      setCount(c.key, (have?.count ?? 0) + 1);
    } else place({ kind: 'library', row }, to);
  };

  const submit = async () => {
    const coins = Object.fromEntries(Object.entries(draft.coins).filter(([, n]) => Number(n) > 0).map(([k, n]) => [k, Number(n)]));
    const loot = draft.loot.length || Object.keys(coins).length ? { items: draft.loot, coins } : undefined;
    const body = { name: draft.name.trim(), location_id: draft.locationId, roster: roster(draft), loot, loot_drop_id: draft.lootDropId ?? null };
    const enc = await save.run(() => (editing ? put<Encounter>(`/api/encounters/${editing}`, body) : post<Encounter>(`/api/campaigns/${cid}/encounters`, body)));
    if (enc) nav(`/c/${cid}/dm/combat`);
  };

  const xpOf = (id: number) => preview?.creature_xp[id];
  const tokens = (s: EncounterSlot) => [
    ...draft[s].ids.map((id) => {
      const pc = pcs.find((x) => x.id === id);
      const npc = allNpcs.find((x) => x.id === id);
      const name = pc?.name ?? npc?.name ?? `#${id}`;
      const xp = xpOf(id);
      const sub = pc ? `Level ${pc.level ?? 1}` : xp != null ? `${xp.toLocaleString()} XP` : 'XP unknown';
      return <Token key={`c${id}`} name={name} sub={sub} onClick={() => setPick({ kind: 'creature', id, name })} />;
    }),
    ...draft[s].plan.map((p) => (
      <Token key={`p${p.key}`} name={p.count > 1 ? `${p.name} ×${p.count}` : p.name}
        sub={p.xp == null ? 'XP unknown' : p.count > 1 ? `${p.xp.toLocaleString()} XP each` : `${p.xp.toLocaleString()} XP`}
        onClick={() => setPick({ kind: 'library', row: p })} />
    )),
  ];
  const unplacedPcs = pcs.filter((p) => !placedIds.has(p.id));
  const q = npcFilter.trim().toLowerCase();
  const unplacedNpcs = allNpcs.filter((n) => !placedIds.has(n.id) && (!q || n.name.toLowerCase().includes(q)));
  const picked = pick ? slotOf(pick) : null;
  const pickedRow = pick?.kind === 'library' && picked ? draft[picked].plan.find((x) => x.key === pick.row.key) : null;

  return (
    <div className="space-y-3">
      <PageHeader title={title} subtitle="Who fights, who watches, and how hard it is" actions={<Link className="btn" to={`/c/${cid}/dm/combat`}>Cancel</Link>} />
      <div className="card grid gap-3 p-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] md:p-4">
        <div>
          <label className="label" htmlFor={nameId}>Encounter name</label>
          <input id={nameId} className="field mt-1 font-display text-xl" value={draft.name} maxLength={200} required placeholder="e.g. Ambush at the ford"
            onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor={locId}>Location (optional)</label>
          <select id={locId} className="field mt-1" value={draft.locationId ?? ''} onChange={(e) => setDraft({ ...draft, locationId: e.target.value ? Number(e.target.value) : null })}>
            <option value="">No location</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* Left: who can join. Right (first on phones): the T chart. */}
        <div className="order-2 space-y-3 lg:order-1">
          <Section title="Player roster">
            {!players.data ? <Loading /> : !pcs.length ? <p className="text-sm text-ink-soft">This campaign has no player characters yet.</p>
              : !unplacedPcs.length ? <p className="text-sm text-ink-soft">Every player character is placed. Click one on the right to move or remove it.</p> : (
                <ul className="flex flex-wrap gap-1.5" aria-label="Player characters not placed">
                  {unplacedPcs.map((p) => <li key={p.id}><Token name={p.name} sub={`Level ${p.level ?? 1}`} onClick={() => setPick({ kind: 'creature', id: p.id, name: p.name })} /></li>)}
                </ul>
              )}
          </Section>
          <Section title="Campaign NPCs">
            <label className="label" htmlFor={npcFilterId}>Find an NPC</label>
            <input id={npcFilterId} type="search" className="field mb-2 mt-1" value={npcFilter} onChange={(e) => setNpcFilter(e.target.value)} placeholder="Name…" />
            {!npcs.data ? <Loading /> : !unplacedNpcs.length ? <p className="text-sm text-ink-soft">{allNpcs.length ? 'No other NPCs match.' : 'No NPCs in this campaign yet.'}</p> : (
              <ul className="flex max-h-64 flex-wrap gap-1.5 overflow-y-auto" aria-label="Campaign NPCs not placed">
                {unplacedNpcs.map((n) => (
                  <li key={n.id}><Token name={n.name} sub={n.challenge_rating ? `CR ${n.challenge_rating}` : 'NPC'} onClick={() => setPick({ kind: 'creature', id: n.id, name: n.name })} /></li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Creature search">
            <CompendiumCreaturePicker label="Search the Library" onAdd={(c) => setPick({ kind: 'library', row: { key: c.key, name: c.name, count: 1, cr: c.cr, xp: c.xp } })} />
          </Section>
        </div>

        <div className="order-1 space-y-3 lg:order-2">
          <section className="card p-3 md:p-4" aria-label="Encounter sides">
            <div className="grid grid-cols-2">
              {(['friendly', 'enemy'] as const).map((s) => (
                <div key={s} className={`min-w-0 ${s === 'friendly' ? 'border-r-2 border-ink pr-2' : 'pl-2'}`}>
                  <h2 className="border-b-2 border-ink pb-1 text-center font-display text-lg font-semibold">{SLOT_LABEL[s]}</h2>
                  <ul className="mt-2 flex min-h-[8rem] flex-col gap-1.5" aria-label={SLOT_LABEL[s]}>
                    {tokens(s).map((t) => <li key={t.key}>{t}</li>)}
                    {!tokens(s).length && <li className="py-3 text-center text-sm text-ink-soft">{s === 'friendly' ? 'Add player characters and allies' : 'Add enemies from the left'}</li>}
                  </ul>
                </div>
              ))}
            </div>
            <div className="mt-3 rounded-lg border-2 border-dashed border-rule p-2">
              <h2 className="font-display font-semibold">Noncombatants</h2>
              <p className="text-xs text-ink-soft">Spectating or waiting. Not in initiative and not counted for XP.</p>
              <ul className="mt-1.5 flex flex-wrap gap-1.5" aria-label="Noncombatants">
                {tokens('noncombatant').map((t) => <li key={t.key}>{t}</li>)}
                {!tokens('noncombatant').length && <li className="text-sm text-ink-soft">Nobody</li>}
              </ul>
            </div>
          </section>
          <section className="card p-3 md:p-4" aria-label="XP counter">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-lg font-semibold">XP counter</h2>
              <span className="font-display text-2xl font-bold" aria-label="Total enemy XP">{(preview?.enemy_xp ?? 0).toLocaleString()} XP</span>
            </div>
            {preview ? <DifficultyMeter d={preview} /> : <Loading what="Adding up the XP" />}
          </section>
        </div>
      </div>

      <LootSection cid={cid} existing={editing ? existingLoot : null} lines={draft.loot} coins={draft.coins}
        onLines={(loot) => setDraft({ ...draft, loot })} onCoins={(c) => setDraft({ ...draft, coins: c })}
        open={!!draft.lootDropId}
        dropBlock={lootDrops ? (
          <EncounterLootDrop cid={cid} roster={roster(draft)} encounterName={draft.name.trim()} linked={editing ? linkedDrops : []}
            chosen={draft.lootDropId ?? null} onChoose={(id) => setDraft((d) => ({ ...d, lootDropId: id }))} />
        ) : null} />
      <ErrorText>{save.error}</ErrorText>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {!draft.name.trim() && <span className="text-sm text-ink-soft">Give the encounter a name to create it.</span>}
        <button type="button" className="btn btn-primary" disabled={!draft.name.trim() || save.busy} onClick={() => void submit()}>
          {editing ? 'Save encounter' : 'Create Encounter'}
        </button>
      </div>

      <BottomSheet open={!!pick} onClose={() => setPick(null)} title={pick ? (pick.kind === 'creature' ? pick.name : pick.row.name) : ''}>
        {pick && (
          <div className="flex flex-col gap-2" role="group" aria-label="Options">
            <p className="text-sm text-ink-soft">{picked ? `Now: ${SLOT_LABEL[picked]}` : 'Not in the encounter yet'}</p>
            {SLOTS.filter((s) => s !== picked).map((s) => (
              <button key={s} type="button" className="btn justify-start" onClick={() => {
                if (pick.kind === 'library' && !picked) addLibrary({ key: pick.row.key, name: pick.row.name, cr: pick.row.cr, xp: pick.row.xp } as CreatureRow, s);
                else place(pick, s);
                setPick(null);
              }}>{picked ? 'Move to' : 'Add to'} {s === 'friendly' ? 'party side' : s === 'enemy' ? 'enemy side' : 'noncombatants'}</button>
            ))}
            {pickedRow && (
              <div className="flex items-center gap-2">
                <button type="button" className="btn" aria-label={`One fewer ${pickedRow.name}`} onClick={() => setCount(pickedRow.key, pickedRow.count - 1)}>−</button>
                <span className="w-10 text-center font-bold" aria-label={`${pickedRow.count} ${pickedRow.name}`}>{pickedRow.count}</span>
                <button type="button" className="btn" aria-label={`One more ${pickedRow.name}`} onClick={() => setCount(pickedRow.key, pickedRow.count + 1)}>+</button>
                <span className="text-sm text-ink-soft">How many</span>
              </div>
            )}
            {picked && <button type="button" className="btn btn-danger justify-start" onClick={() => { place(pick, null); setPick(null); }}>Remove</button>}
          </div>
        )}
      </BottomSheet>
    </div>
  );
}

/** A creature on the chart or in the roster: name, with its level (player characters) or XP below in small text. */
function Token({ name, sub, onClick }: { name: string; sub: string; onClick: () => void }) {
  return (
    <button type="button" className="flex min-h-[44px] w-full min-w-0 flex-col items-start rounded-lg border border-rule bg-card px-2 py-1 text-left hover:border-accent"
      aria-label={`${name}, ${sub}`} onClick={onClick}>
      <span className="truncate font-semibold">{name}</span>
      <span className="text-xs text-ink-soft">{sub}</span>
    </button>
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
