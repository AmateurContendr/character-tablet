import { useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { del, patch, post, useMutation, useQuery } from '@/api/client';
import type { Campaign, CombatCard, Creature, Encounter, EncounterLog, Npc, Player } from '@/api/types';
import { CombatPanel, ResourcePips } from '@/ui/components/CombatPanel';
import { ConcentrationControl, ConditionPicker, HpControls, StatblockView } from '@/ui/components/combat';
import { ErrorText, HpBar, Loading, Section } from '@/ui/components/common';
import { InitiativeSetup, OutOfPlaceMark, SidesSummary, TurnOrderList } from '@/ui/components/initiative';
import { PlayHeader } from '@/ui/components/PageHeader';
import { EncounterList } from '@/ui/pages/dm/EncounterList';
import { DmTabletop } from '@/ui/pages/dm/DmTabletop';
import { BATTLE_MAP, useAddonOn } from '@/ui/pages/addons/api';
import { useRole } from '@/ui/role';
import { DmCurrentLocation } from './DmCampaignPage';
import { DmPlayPartyTiles } from './DmPlayParty';

export default function DmCombatPage() {
  const { cid } = useRole();
  const campaign = useQuery<Campaign>(cid ? `/api/campaigns/${cid}` : null).data;
  const players = useQuery<Player[]>(cid ? `/api/campaigns/${cid}/players` : null, { pollMs: 4000 });
  const encounters = useQuery<Encounter[]>(cid ? `/api/campaigns/${cid}/encounters` : null, { pollMs: 4000 });
  const [params, setParams] = useSearchParams();
  const top = useRef<HTMLDivElement>(null);
  const [chosen, setLayout] = useCombatLayout();
  // The board is the Battle map add-on: with it off, Combat is the tracker alone.
  const boardOn = useAddonOn(cid ?? null, null, BATTLE_MAP);
  const layout: Layout = boardOn ? chosen : 'tracker';
  if (!cid) return null;
  const list = encounters.data ?? [];
  const open = list.filter((e) => e.status !== 'ended');
  const history = list.filter((e) => e.status === 'ended')
    .sort((x, y) => (y.ended_at ?? '').localeCompare(x.ended_at ?? '') || y.id - x.id);
  // The encounter being run: the one last played (?run=), else one already running.
  const runId = Number(params.get('run')) || null;
  const current = list.find((e) => e.id === runId && e.status !== 'ended') ?? open.find((e) => e.status === 'active');
  const runIt = (id: number) => { setParams({ run: String(id) }); top.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }); };
  const tracker = (
    <Section title="Current encounter">
      {encounters.error ? <ErrorText>{encounters.error}</ErrorText> : !encounters.data ? <Loading /> : current ? (
        <>
          <h3 className="mb-2 font-display text-xl font-semibold">{current.name}</h3>
          <Tracker enc={current} />
          {current.status === 'active' && <EncounterLogView path={`/api/encounters/${current.id}/events`} live />}
        </>
      ) : <p className="text-ink-soft">No encounter running. Press ▶ on an encounter below to run it.</p>}
    </Section>
  );
  const board = <Section title="Battle map"><DmTabletop cid={cid} /></Section>;
  return (
    <div className="space-y-3" ref={top}>
      <PlayHeader title="Combat" subtitle="DM · Run an encounter, build new ones, and see the party at a glance"
        actions={<Link className="btn btn-primary" to={`/c/${cid}/dm/combat/new`}>+ Create Encounter</Link>}
        location={campaign ? <DmCurrentLocation cid={cid} campaign={campaign} /> : <Section title="Current location"><Loading /></Section>} />
      {boardOn && (
        <div role="radiogroup" aria-label="Combat layout" className="flex flex-wrap gap-1">
          {([['tracker', 'Tracker'], ['tabletop', 'Battle map'], ['split', 'Split view']] as const).map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={layout === k} className={`btn ${layout === k ? 'btn-primary' : ''}`}
              onClick={() => setLayout(k)}>{label}</button>
          ))}
        </div>
      )}
      {layout === 'tracker' && tracker}
      {layout === 'tabletop' && <>
        <Section title="Current encounter" actions={<button type="button" className="btn" onClick={() => setLayout('tracker')}>Open tracker</button>}>
          {encounters.error ? <ErrorText>{encounters.error}</ErrorText> : !encounters.data ? <Loading /> : current
            ? <p>{current.name} · {current.status === 'active' ? `Round ${current.round}` : 'Not started'}</p>
            : <p className="text-ink-soft">No encounter running.</p>}
        </Section>
        {board}
      </>}
      {layout === 'split' && (
        <div className="grid gap-3 xl:grid-cols-[minmax(22rem,2fr)_3fr]">
          <div className="min-w-0 xl:max-h-[85vh] xl:overflow-y-auto">{tracker}</div>
          <div className="min-w-0">{board}</div>
        </div>
      )}
      <Section title="Party" actions={<>
        <Link className="btn" to={`/c/${cid}/dm/play/exploration/inventory`}>Party inventory</Link>
        <Link className="btn" to={`/c/${cid}/dm/play/exploration/character-edits`}>Character edits</Link>
      </>}>
        <ErrorText>{players.error}</ErrorText>
        {players.data ? <DmPlayPartyTiles cid={cid} players={players.data} current={current}
          mode="combat" /> : !players.error && <Loading />}
      </Section>
      <EncounterList cid={cid} encounters={open} currentId={current?.id ?? null} loading={!encounters.data} onPlay={runIt} />
      <Section title="Encounter history">
        {history.length ? (
          <ul className="space-y-2" aria-label="Past encounters">
            {history.map((e) => <HistoryItem key={e.id} enc={e} onRunAgain={() => runIt(e.id)} />)}
          </ul>
        ) : <p className="text-ink-soft">Encounters you end are listed here, with what happened in them.</p>}
      </Section>
    </div>
  );
}

export function when(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

/** One past encounter: when it ran, how long, and (opened) its log and how everyone stood at the end. */
function HistoryItem({ enc, onRunAgain }: { enc: Encounter; onRunAgain: () => void }) {
  const [open, setOpen] = useState(false);
  const { run, busy, error } = useMutation();
  return (
    <li className="rounded-lg border border-rule p-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-ghost flex-1 justify-start text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="flex flex-col">
            <strong>{enc.name}</strong>
            <span className="text-sm font-normal text-ink-soft">
              {enc.ended_at ? `Ended ${when(enc.ended_at)}` : 'Ended'} · {enc.round} {enc.round === 1 ? 'round' : 'rounds'} · {enc.participants.map((p) => p.creature.name).join(', ')}
            </span>
          </span>
        </button>
        <button className="btn" disabled={busy} onClick={() => void run(() => post(`/api/encounters/${enc.id}/start`)).then((r) => r && onRunAgain())}>Run again</button>
        <button className="btn btn-ghost" disabled={busy} aria-label={`Delete ${enc.name}`}
          onClick={() => { if (confirm(`Delete “${enc.name}” and its log?`)) void run(() => del(`/api/encounters/${enc.id}`)); }}>✕</button>
      </div>
      {open && <EncounterLogView path={`/api/encounters/${enc.id}/events`} />}
      <ErrorText>{error}</ErrorText>
    </li>
  );
}

/** An encounter's log (newest first while it runs), and how everyone stood when it ended. */
export function EncounterLogView({ path, live = false }: { path: string; live?: boolean }) {
  const q = useQuery<EncounterLog>(path, live ? { pollMs: 5000 } : {});
  if (!q.data) return q.error ? <ErrorText>{q.error}</ErrorText> : <Loading />;
  const events = live ? [...q.data.events].reverse() : q.data.events;
  return (
    <div className="mt-3 grid gap-3 md:grid-cols-2">
      {q.data.summary.length > 0 && (
        <div>
          <h4 className="font-semibold">At the end</h4>
          <ul className="mt-1 space-y-0.5 text-sm">
            {q.data.summary.map((x) => (
              <li key={x.name}>
                <strong>{x.name}</strong>
                {x.current_hp != null && <> · {x.current_hp}/{x.max_hp} HP</>}
                {x.conditions?.length ? <> · {x.conditions.join(', ')}</> : null}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className={q.data.summary.length ? '' : 'md:col-span-2'}>
        <h4 className="font-semibold">{live ? 'Log (newest first)' : 'Log'}</h4>
        {events.length ? (
          <ol className="mt-1 max-h-72 space-y-0.5 overflow-y-auto text-sm" aria-label="Encounter log">
            {events.map((e) => <li key={e.id}><span className="text-ink-soft">R{e.round} · </span>{e.text}</li>)}
          </ol>
        ) : <p className="text-sm text-ink-soft">Nothing logged yet.</p>}
      </div>
    </div>
  );
}

function Tracker({ enc }: { enc: Encounter }) {
  const { run, busy, error } = useMutation();
  const npcs = useQuery<Npc[]>(`/api/campaigns/${enc.campaign_id}/npcs`).data ?? [];
  const players = useQuery<Player[]>(`/api/campaigns/${enc.campaign_id}/players`).data ?? [];
  const [setup, setSetup] = useState(false);
  // The combatant whose moves are shown: the one the DM picked, else whoever's turn it is. A new turn follows the
  // turn again.
  const [pick, setPick] = useState<{ id: number; turn: number | null } | null>(null);
  const picked = pick && pick.turn === enc.current_participant_id ? pick.id : null;
  const setPicked = (id: number) => setPick({ id, turn: enc.current_participant_id });
  const inIt = new Set(enc.participants.map((p) => p.creature_id));
  const addable: Creature[] = [...players, ...npcs].filter((c) => !inIt.has(c.id));
  const shownId = enc.participants.some((p) => p.id === picked) ? picked : enc.current_participant_id ?? enc.participants[0]?.id ?? null;
  return (
    <div className="@container">
    <div className="grid gap-3 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="chip font-semibold">{enc.status === 'active' ? `Round ${enc.round}` : enc.status === 'ended' ? 'Ended' : 'Not started'}</span>
        {enc.status !== 'active' && <button className="btn btn-primary" disabled={busy || !enc.participants.length} onClick={() => run(() => post(`/api/encounters/${enc.id}/start`))}>{enc.status === 'ended' ? 'Restart' : 'Start'}</button>}
        {enc.status === 'active' && (
          <>
            <button className="btn" disabled={busy} onClick={() => run(() => post(`/api/encounters/${enc.id}/prev`))}>◀ Prev</button>
            <button className="btn btn-primary" disabled={busy} onClick={() => run(() => post(`/api/encounters/${enc.id}/next`))}>Next turn ▶</button>
            <button className="btn btn-danger" disabled={busy} onClick={() => run(() => post(`/api/encounters/${enc.id}/end`))}>End</button>
          </>
        )}
      </div>
      <ErrorText>{error}</ErrorText>
      <SidesSummary enc={enc} />
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="mr-auto font-semibold">Turn order</h4>
        {enc.participants.some((p) => p.out_of_place) && <span className="text-sm text-ink-soft"><span className="font-bold text-warn">*</span> placed out of Initiative order</span>}
        {enc.hand_ordered && <button className="btn" disabled={busy} onClick={() => run(() => del(`/api/encounters/${enc.id}/order`))}>Back to Initiative order</button>}
        <button className="btn btn-primary" disabled={!enc.participants.length} onClick={() => setSetup(true)}>Set Initiative…</button>
      </div>
      <InitiativeSetup key={enc.id} enc={enc} open={setup} onClose={() => setSetup(false)} />
      <TurnOrderList enc={enc} renderRow={(p, handle) => (
        <ParticipantRow key={`${p.id}-${p.initiative}`} p={p} handle={handle} shown={p.id === shownId} onShow={() => setPicked(p.id)} />
      )} />
      {addable.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className="label" htmlFor="add-part">Add to initiative</label>
            <select id="add-part" className="field mt-1 w-auto" defaultValue="" onChange={(e) => { const v = Number(e.target.value); e.target.value = ''; if (v) void run(() => post(`/api/encounters/${enc.id}/participants`, { creature_id: v, visible_to_players: true })); }}>
              <option value="">Choose…</option>
              {addable.map((c) => <option key={c.id} value={c.id}>{c.name}{c.kind === 'npc' ? ' (NPC)' : ''}</option>)}
            </select>
          </div>
        </div>
      )}
      {enc.loot_container_id && <p className="text-sm text-ink-soft">Loot for this fight: open the encounter from the Encounters list to see it and hand it out.</p>}
    </div>
    <div className="min-w-0 @4xl:sticky @4xl:top-2 @4xl:max-h-[calc(100vh-1rem)] @4xl:self-start @4xl:overflow-y-auto">
      {shownId != null && <MovesPanel enc={enc} shownId={shownId} onPick={setPicked} />}
    </div>
    </div>
    </div>
  );
}

/** The chosen combatant's numbers and moves, with a picker to switch to another one. */
function MovesPanel({ enc, shownId, onPick }: { enc: Encounter; shownId: number; onPick: (id: number) => void }) {
  const card = useQuery<CombatCard>(`/api/participants/${shownId}/card`, { pollMs: 4000 });
  return (
    <section className="rounded-lg border-2 border-accent/60 p-2" aria-label="Moves">
      <label className="label" htmlFor={`moves-for-${enc.id}`}>Making the move</label>
      <select id={`moves-for-${enc.id}`} className="field mt-1" value={shownId} onChange={(e) => onPick(Number(e.target.value))}>
        {enc.participants.map((p) => <option key={p.id} value={p.id}>{p.is_current ? '▶ ' : ''}{p.creature.name}</option>)}
      </select>
      <div className="mt-2">
        {card.data && card.data.participant_id === shownId ? <CombatPanel card={card.data} base={`/api/participants/${shownId}`} dm />
          : card.error ? <ErrorText>{card.error}</ErrorText> : <Loading />}
      </div>
    </section>
  );
}

function ParticipantRow({ p, handle, shown, onShow }: { p: Encounter['participants'][number]; handle: ReactNode; shown: boolean; onShow: () => void }) {
  const c = p.creature;
  const { run, error } = useMutation();
  const [init, setInit] = useState(p.initiative == null ? '' : String(p.initiative));
  const base = `/api/creatures/${c.id}`;
  return (
    <div className={`rounded-lg border p-2 ${p.is_current ? 'border-2 border-accent bg-paper-2/60' : 'border-rule'}`} aria-current={p.is_current ? 'step' : undefined}>
      <div className="flex flex-wrap items-center gap-2">
        {handle}
        <form onSubmit={(e) => { e.preventDefault(); void run(() => patch(`/api/participants/${p.id}`, { initiative: init === '' ? null : Number(init) })); }}>
          <label className="sr-only" htmlFor={`init-${p.id}`}>Initiative for {c.name}</label>
          <input id={`init-${p.id}`} className="field w-16 text-center font-bold" inputMode="numeric" placeholder="Init" value={init}
            onChange={(e) => setInit(e.target.value.replace(/[^0-9-]/g, ''))} onBlur={(e) => e.currentTarget.form?.requestSubmit()} />
        </form>
        <div className="min-w-[8rem] flex-1">
          <div className="flex flex-wrap items-baseline gap-2">
            <strong>{p.is_current && '▶ '}{c.name}<OutOfPlaceMark show={p.out_of_place} /></strong>
            {p.roll != null && <span className="text-sm text-ink-soft">rolled {p.roll}</span>}
            <span className="text-sm text-ink-soft">{c.kind === 'npc' ? `NPC · CR ${(c as Npc).challenge_rating}` : 'PC'} · AC {c.armor_class} · PP {c.derived.passive_perception}{c.derived.spell_save_dc ? ` · DC ${c.derived.spell_save_dc}` : ''}</span>
          </div>
          <HpBar c={c} compact />
          {p.economy && <div className="mt-1"><ResourcePips economy={p.economy} name={c.name} size={18} /></div>}
        </div>
        <button type="button" className={`btn ${shown ? 'btn-primary' : ''}`} aria-pressed={shown} aria-label={`Show moves for ${c.name}`} onClick={onShow}>Moves</button>
        <label className="sr-only" htmlFor={`side-${p.id}`}>Side for {c.name}</label>
        <select id={`side-${p.id}`} className="field w-auto" value={p.side} onChange={(e) => run(() => patch(`/api/participants/${p.id}`, { side: e.target.value }))}>
          <option value="friendly">Friendly</option>
          <option value="enemy">Enemy</option>
        </select>
        <label className="chip min-h-[44px]" title="Show this creature in the players' initiative list">
          <input type="checkbox" checked={p.visible_to_players} onChange={(e) => run(() => patch(`/api/participants/${p.id}`, { visible_to_players: e.target.checked }))} />
          Players see
        </label>
        <button className="btn btn-ghost text-sm" aria-label={`Remove ${c.name} from initiative`} onClick={() => run(() => del(`/api/participants/${p.id}`))}>✕</button>
      </div>
      <div className="mt-2 grid gap-2 md:grid-cols-2">
        <HpControls base={base} label={c.name} />
        <ConcentrationControl c={c} base={base} />
      </div>
      <div className="mt-1"><ConditionPicker c={c} base={base} /></div>
      {c.kind === 'npc' && (
        <details className="mt-1">
          <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">Stat block</summary>
          <StatblockView npc={c as Npc} />
        </details>
      )}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

type Layout = 'tracker' | 'tabletop' | 'split';

/** The DM's last chosen Combat layout, remembered on this device. */
function useCombatLayout(): [Layout, (l: Layout) => void] {
  const [l, setL] = useState<Layout>(() => {
    const v = localStorage.getItem('ct-combat-layout');
    return v === 'tabletop' || v === 'split' ? v : 'tracker';
  });
  return [l, (v) => { localStorage.setItem('ct-combat-layout', v); setL(v); }];
}
