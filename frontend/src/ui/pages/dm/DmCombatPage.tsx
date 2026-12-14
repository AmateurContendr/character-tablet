import { useState } from 'react';
import { del, patch, post, useMutation, useQuery } from '@/api/client';
import type { Creature, Encounter, Npc, Player } from '@/api/types';
import { ConcentrationControl, ConditionPicker, HpControls, StatblockView } from '@/ui/components/combat';
import { ErrorText, HpBar, KeyStats, Loading, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { useRole } from '@/ui/role';

export default function DmCombatPage() {
  const { cid } = useRole();
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`);
  const encounters = useQuery<Encounter[]>(`/api/campaigns/${cid}/encounters`);
  const [encId, setEncId] = useState<number | null>(null);
  if (!cid) return null;
  const list = encounters.data ?? [];
  const enc = list.find((e) => e.id === encId) ?? list.find((e) => e.status === 'active') ?? list[0];
  return (
    <div className="space-y-3">
      <PageHeader title="Combat" subtitle="DM · Party at a glance and initiative" />
      <Section title="Party">
        {!players.data && <Loading />}
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {players.data?.map((p) => (
            <li key={p.id} className="rounded-lg border border-rule p-2">
              <div className="flex justify-between gap-2"><strong>{p.name}</strong><span className="text-sm text-ink-soft">{p.class_name} {p.level}</span></div>
              <HpBar c={p} compact />
              <div className="mt-1.5"><KeyStats c={p} /></div>
              {(p.conditions.length > 0 || p.concentrating_on) && (
                <p className="mt-1 text-sm text-warn">{[...p.conditions, p.concentrating_on && `Concentrating: ${p.concentrating_on}`].filter(Boolean).join(' · ')}</p>
              )}
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Encounter" actions={
        list.length > 0 && (
          <select aria-label="Choose encounter" className="field w-auto" value={enc?.id ?? ''} onChange={(e) => setEncId(Number(e.target.value))}>
            {list.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.status})</option>)}
          </select>
        )
      }>
        {enc ? <Tracker enc={enc} /> : <p className="text-ink-soft">No encounters yet.</p>}
      </Section>
      <NewEncounter cid={cid} onCreated={setEncId} />
    </div>
  );
}

function Tracker({ enc }: { enc: Encounter }) {
  const { run, busy, error } = useMutation();
  const npcs = useQuery<Npc[]>(`/api/campaigns/${enc.campaign_id}/npcs`).data ?? [];
  const players = useQuery<Player[]>(`/api/campaigns/${enc.campaign_id}/players`).data ?? [];
  const inIt = new Set(enc.participants.map((p) => p.creature_id));
  const addable: Creature[] = [...players, ...npcs].filter((c) => !inIt.has(c.id));
  return (
    <div className="space-y-2">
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
      <ol className="space-y-2" aria-label="Initiative order">
        {enc.participants.map((p) => <ParticipantRow key={p.id} p={p} />)}
      </ol>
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
      {enc.loot_container_id && <p className="text-sm text-ink-soft">Loot for this fight goes in its loot container (Campaign → Party fund & loot).</p>}
    </div>
  );
}

function ParticipantRow({ p }: { p: Encounter['participants'][number] }) {
  const c = p.creature;
  const { run, error } = useMutation();
  const [init, setInit] = useState(p.initiative == null ? '' : String(p.initiative));
  const base = `/api/creatures/${c.id}`;
  return (
    <li className={`rounded-lg border p-2 ${p.is_current ? 'border-2 border-accent bg-paper-2/60' : 'border-rule'}`} aria-current={p.is_current ? 'step' : undefined}>
      <div className="flex flex-wrap items-center gap-2">
        <form onSubmit={(e) => { e.preventDefault(); void run(() => patch(`/api/participants/${p.id}`, { initiative: init === '' ? null : Number(init) })); }}>
          <label className="sr-only" htmlFor={`init-${p.id}`}>Initiative for {c.name}</label>
          <input id={`init-${p.id}`} className="field w-16 text-center font-bold" inputMode="numeric" placeholder="Init" value={init}
            onChange={(e) => setInit(e.target.value.replace(/[^0-9-]/g, ''))} onBlur={(e) => e.currentTarget.form?.requestSubmit()} />
        </form>
        <div className="min-w-[8rem] flex-1">
          <div className="flex flex-wrap items-baseline gap-2">
            <strong>{p.is_current && '▶ '}{c.name}</strong>
            <span className="text-sm text-ink-soft">{c.kind === 'npc' ? `NPC · CR ${(c as Npc).challenge_rating}` : 'PC'} · AC {c.armor_class} · PP {c.derived.passive_perception}{c.derived.spell_save_dc ? ` · DC ${c.derived.spell_save_dc}` : ''}</span>
          </div>
          <HpBar c={c} compact />
        </div>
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
    </li>
  );
}

function NewEncounter({ cid, onCreated }: { cid: number; onCreated: (id: number) => void }) {
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`).data ?? [];
  const npcs = useQuery<Npc[]>(`/api/campaigns/${cid}/npcs`).data ?? [];
  const [name, setName] = useState('');
  const [ids, setIds] = useState<number[]>([]);
  const m = useMutation();
  const all: Creature[] = [...players, ...npcs];
  return (
    <Section title="New encounter">
      <form className="space-y-2" onSubmit={(e) => {
        e.preventDefault();
        void m.run(() => post<Encounter>(`/api/campaigns/${cid}/encounters`, { name, creature_ids: ids.length ? ids : players.map((p) => p.id) }))
          .then((enc) => { if (enc) { onCreated(enc.id); setName(''); setIds([]); } });
      }}>
        <div><label className="label" htmlFor="enc-name">Name</label><input id="enc-name" className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} /></div>
        <fieldset>
          <legend className="label">Participants (none ticked = whole party)</legend>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {all.map((c) => (
              <label key={c.id} className="chip min-h-[44px] cursor-pointer">
                <input type="checkbox" checked={ids.includes(c.id)} onChange={(e) => setIds(e.target.checked ? [...ids, c.id] : ids.filter((x) => x !== c.id))} />
                {c.name}{c.kind === 'npc' ? ' (NPC)' : ''}
              </label>
            ))}
          </div>
        </fieldset>
        <button className="btn btn-primary" disabled={!name.trim() || m.busy}>Create encounter</button>
        <ErrorText>{m.error}</ErrorText>
      </form>
    </Section>
  );
}
