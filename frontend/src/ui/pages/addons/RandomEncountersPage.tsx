import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { post, useMutation, useQuery } from '@/api/client';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { RollPrompts, type GivenRoll, type RollStep } from '@/ui/components/RollPrompts';

type Options = { habitats: string[]; types: string[]; creatures: { key: string; name: string; type: string; cr: number }[]; budgets: Record<string, number>; locations: { id: number; name: string }[] };
type Draft = { name: string; hook: string; combat: boolean; creatures: { key: string; name: string; creature: string }[]; enemy_xp: number | null; difficulty: string | null };
export default function RandomEncountersPage() {
  const { cid } = useParams();
  const base = `/api/campaigns/${cid}/addons/random-encounters`;
  const q = useQuery<Options>(base);
  const m = useMutation();
  const [filters, setFilters] = useState({ creature_type: '', creature_key: '', cr_min: 0, cr_max: 30, difficulty: 'moderate', habitat: 'Any', combat: true });
  const [draft, setDraft] = useState<Draft | null>(null);
  // The DM's rolls: null while not asking, the rolls entered before when reopened.
  const [asking, setAsking] = useState<GivenRoll[] | null>(null);
  const [rolls, setRolls] = useState<GivenRoll[]>([]);
  const [location, setLocation] = useState('');
  const [saved, setSaved] = useState<{ encounter_id: number | null; npc_ids: number[] } | null>(null);
  if (q.error) return <ErrorText>{q.error}</ErrorText>;
  if (!q.data) return <Loading />;
  const o = q.data;
  return <div className="space-y-3">
    <PageHeader title="Encounters" />
    <Section title="Generate an encounter">
      <form className="grid gap-2 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); setAsking([]); }}>
        <label className="label">Encounter type<select className="field" value={filters.combat ? 'combat':'social'} onChange={e => setFilters({ ...filters, combat:e.target.value==='combat' })}><option value="combat">Combat</option><option value="social">Noncombat</option></select></label>
        <label className="label">Environment (App-made suggestions)<select className="field" value={filters.habitat} onChange={e => setFilters({ ...filters, habitat: e.target.value })}>{o.habitats.map(h => <option key={h}>{h}</option>)}</select></label>
        <label className="label">Creature type<select className="field capitalize" value={filters.creature_type} onChange={e => setFilters({ ...filters, creature_type: e.target.value, creature_key: '' })}><option value="">Any</option>{o.types.map(t => <option key={t}>{t}</option>)}</select></label>
        <label className="label">Creature<select className="field" value={filters.creature_key} onChange={e => setFilters({ ...filters, creature_key: e.target.value })}><option value="">Any matching creature</option>{o.creatures.filter(c => !filters.creature_type || c.type===filters.creature_type).map(c => <option key={c.key} value={c.key}>{c.name} (CR {c.cr})</option>)}</select></label>
        <label className="label">Minimum CR<input className="field" type="number" min={0} max={30} step="any" value={filters.cr_min} onChange={e => setFilters({ ...filters, cr_min:Number(e.target.value) })}/></label>
        <label className="label">Maximum CR<input className="field" type="number" min={0} max={30} step="any" value={filters.cr_max} onChange={e => setFilters({ ...filters, cr_max:Number(e.target.value) })}/></label>
        {filters.combat && <label className="label">Party difficulty (SRD)<select className="field" value={filters.difficulty} onChange={e => setFilters({ ...filters, difficulty: e.target.value })}>{Object.entries(o.budgets).map(([k,x]) => <option key={k} value={k}>{k} · {x} XP budget</option>)}</select></label>}
        <button className="btn btn-primary self-end" disabled={m.busy}>Roll for an encounter</button>
      </form>
      <p className="mt-2 text-sm text-ink-soft">You roll the dice: the app asks for each roll and looks up what it means.</p>
      <ErrorText>{m.error}</ErrorText>
    </Section>
    {asking && <RollPrompts<Draft> title="Roll for an encounter" initial={asking} doneLabel="Use this encounter"
      send={given => post<RollStep<Draft>>(`${base}/generate`, { ...filters, rolls: given })}
      summary={d => <><p className="font-semibold">{d.creatures.length} × {d.creatures[0]?.creature}{d.combat ? `, ${d.enemy_xp} XP` : ''}</p><p>{d.hook}</p></>}
      onClose={() => setAsking(null)} onDone={(d, given) => { setDraft(d); setRolls(given); setSaved(null); setAsking(null); }} />}
    {draft && <Section title="Generated encounter" actions={!saved && rolls.length > 0 && <button type="button" className="btn" onClick={() => setAsking(rolls)}>Change rolls</button>}>
      <p>{draft.hook}</p><p className="font-semibold capitalize">{draft.combat ? `${draft.difficulty} · ${draft.enemy_xp} XP` : 'Noncombat encounter'}</p>
      <form className="space-y-2 mt-3" onSubmit={e => { e.preventDefault(); void m.run(() => post<NonNullable<typeof saved>>(`${base}/save`, { name: draft.name, hook: draft.hook, combat: draft.combat, creatures: draft.creatures.map(({ key,name }) => ({ key,name })), location_id: location ? Number(location) : null })).then(r => { if (r) setSaved(r); }); }}>
        <label className="label block">Encounter name<input className="field" required value={draft.name} onChange={e => setDraft({ ...draft, name:e.target.value })}/></label>
        <label className="label block">Campaign location<select className="field" value={location} onChange={e => setLocation(e.target.value)}><option value="">Unassigned</option>{o.locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        <ul className="grid gap-2 sm:grid-cols-2">{draft.creatures.map((c,i) => <li key={i}><label className="label block">{c.creature} · Name<input required className="field" value={c.name} onChange={e => setDraft({ ...draft, creatures: draft.creatures.map((x,j) => j===i ? { ...x, name:e.target.value } : x) })}/></label></li>)}</ul>
        <button className="btn btn-primary" disabled={m.busy || !!saved}>{saved ? 'Saved' : draft.combat ? 'Save to Combat' : 'Save NPCs'}</button>
      </form>
      {saved && <p role="status">{saved.npc_ids.length} NPCs saved. {saved.encounter_id && <Link className="underline" to={`/c/${cid}/dm/combat/${saved.encounter_id}/edit`}>Open encounter</Link>}</p>}
    </Section>}
  </div>;
}
