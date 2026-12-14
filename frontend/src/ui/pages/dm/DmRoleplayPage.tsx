import { useState } from 'react';
import { patch, useMutation, useQuery } from '@/api/client';
import type { Npc, Player } from '@/api/types';
import { ErrorText, Loading, Section, cap } from '@/ui/components/common';
import { DescriptionBlock, NpcDetail, RoleplayBlock } from '@/ui/components/editors';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { SplitForm, TradeForm } from '@/ui/components/money';
import { NpcGenerator } from '@/ui/components/NpcGenerator';
import { PageHeader } from '@/ui/components/PageHeader';
import { useRole } from '@/ui/role';

export default function DmRoleplayPage() {
  const { cid } = useRole();
  const npcs = useQuery<Npc[]>(`/api/campaigns/${cid}/npcs`);
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`).data ?? [];
  const m = useMutation();
  const [openId, setOpenId] = useState<number | null>(null);
  if (!cid) return null;
  const active = (npcs.data ?? []).filter((n) => n.active);
  const inactive = (npcs.data ?? []).filter((n) => !n.active);
  const open = npcs.data?.find((n) => n.id === openId);
  return (
    <div className="space-y-3">
      <PageHeader title="Roleplay" subtitle="DM · Scene, NPCs and deals" />
      <Section title="Active NPCs" actions={inactive.length > 0 && (
        <select aria-label="Bring an NPC into the scene" className="field w-auto" value="" onChange={(e) => { const id = Number(e.target.value); if (id) void m.run(() => patch(`/api/npcs/${id}`, { active: true })); }}>
          <option value="">+ Bring into scene…</option>
          {inactive.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
        </select>
      )}>
        {!npcs.data && <Loading />}
        {npcs.data && !active.length && <p className="text-ink-soft">No NPCs in the scene. Bring one in, or generate one below.</p>}
        <ul className="space-y-3">
          {active.map((n) => (
            <li key={n.id} className="rounded-lg border border-rule p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-xl font-semibold">{n.name} <span className={`chip ml-1 text-sm ${n.disposition === 'hostile' ? 'text-bad' : n.disposition === 'friendly' ? 'text-good' : ''}`}>{cap(n.disposition)}</span></h3>
                <div className="flex gap-2">
                  <button className="btn btn-ghost text-sm" onClick={() => setOpenId(n.id)}>Edit / stat block</button>
                  <button className="btn text-sm" onClick={() => m.run(() => patch(`/api/npcs/${n.id}`, { active: false }))}>Leave scene</button>
                </div>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <div><h4 className="label mb-1">Roleplay</h4><RoleplayBlock npc={n} /></div>
                <div><h4 className="label mb-1">Description</h4><DescriptionBlock npc={n} /></div>
              </div>
              {!n.revealed && (
                <button className="btn mt-2 text-sm" onClick={() => m.run(() => patch(`/api/npcs/${n.id}`, { revealed: true }))}>Mark as met by the party</button>
              )}
            </li>
          ))}
        </ul>
        <ErrorText>{m.error}</ErrorText>
      </Section>
      <div className="grid gap-3 lg:grid-cols-2">
        <Section title="Party senses">
          <table className="w-full text-left">
            <thead><tr className="text-sm text-ink-soft"><th className="py-1">Character</th><th>Passive Perception</th><th>Passive Insight</th></tr></thead>
            <tbody>
              {players.map((p) => (
                <tr key={p.id} className="border-t border-rule">
                  <td className="py-1.5 font-semibold">{p.name}</td>
                  <td className="text-lg font-bold">{p.derived.passive_perception}</td>
                  <td className="text-lg font-bold">{p.derived.passive_insight}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
        <Section title="Quick NPC"><NpcGenerator cid={cid} compact /></Section>
        <Section title="Award money"><SplitForm cid={cid} /></Section>
        <Section title="Settle a trade"><TradeForm cid={cid} /></Section>
      </div>
      <BottomSheet open={!!open} onClose={() => setOpenId(null)} title={open?.name ?? ''} wide>
        {open && <NpcDetail npc={open} onClose={() => setOpenId(null)} />}
      </BottomSheet>
    </div>
  );
}
