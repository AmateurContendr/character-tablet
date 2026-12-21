import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { post, useMutation, useQuery } from '@/api/client';
import type { Ability, CharacterDraft, CharacterEditRequest, CharacterEditState, Feature, Spell } from '@/api/types';
import { ABILITIES } from '@/api/types';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { useSkills } from '@/ui/components/editors';
import { PageHeader } from '@/ui/components/PageHeader';
import { useRole } from '@/ui/role';

const label = (key: string) => key === 'race' ? 'Species / race' : key === 'class_key' ? 'Class' :
  key === 'max_hp' ? 'Maximum HP' : key === 'armor_class' ? 'Armor class' :
    key.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());

function valueText(value: unknown): string {
  if (value == null || value === '') return '—';
  if (Array.isArray(value)) return value.length ? value.map(v => typeof v === 'object' && v !== null ?
    Object.entries(v).map(([k, x]) => `${label(k)}: ${valueText(x)}`).join(' · ') : String(v)).join('\n') : '—';
  return String(value);
}

function RequestCard({ request, review, busy, onDecide }: {
  request: CharacterEditRequest; review?: boolean; busy?: boolean;
  onDecide?: (id: number, decision: 'approved' | 'rejected') => void;
}) {
  return <article className="rounded-lg border border-rule p-3 space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{review ? request.player_name : 'Character change request'}</h3>
      <span className="font-semibold capitalize">{request.status}</span>
    </div>
    <p className="text-sm text-ink-soft"><time dateTime={request.created_at}>{new Date(request.created_at).toLocaleString()}</time></p>
    <dl className="space-y-2">
      {Object.entries(request.changes).map(([key, value]) => <div key={key} className="border-t border-rule pt-2">
        <dt className="font-semibold">{label(key)}</dt>
        <dd className="grid gap-2 sm:grid-cols-2 text-sm">
          <div className="min-w-0 whitespace-pre-wrap break-words"><span className="block font-semibold text-ink-soft">Before</span>{valueText(request.before[key as keyof CharacterDraft])}</div>
          <div className="min-w-0 whitespace-pre-wrap break-words"><span className="block font-semibold text-ink-soft">Proposed</span>{valueText(value)}</div>
        </dd>
      </div>)}
    </dl>
    {review && request.status === 'pending' && <div className="flex flex-wrap gap-2">
      <button className="btn btn-primary" disabled={busy} onClick={() => onDecide?.(request.id, 'approved')}>Approve</button>
      <button className="btn btn-danger" disabled={busy} onClick={() => onDecide?.(request.id, 'rejected')}>Reject</button>
    </div>}
  </article>;
}

export function CharacterEditStatus({ base }: { base: string }) {
  const q = useQuery<CharacterEditState>(`${base}/character-edits`, { pollMs: 5000 });
  if (q.error) return <ErrorText>{q.error}</ErrorText>;
  if (!q.data?.requests.length) return null;
  const pending = q.data.requests.filter(r => r.status === 'pending').length;
  return <Section title="Character edit requests">
    {pending > 0 && <p className="font-semibold mb-2">{pending} awaiting DM approval</p>}
    <details open={pending > 0}>
      <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">Submission history</summary>
      <div className="space-y-2">{q.data.requests.map(r => <RequestCard key={r.id} request={r} />)}</div>
    </details>
  </Section>;
}

export function CharacterEditReviewPage() {
  const { cid } = useRole();
  const path = `/api/campaigns/${cid}/character-edits`;
  const q = useQuery<CharacterEditRequest[]>(cid ? path : null, { pollMs: 5000 });
  const m = useMutation();
  const decide = (id: number, decision: 'approved' | 'rejected') => {
    if (confirm(decision === 'approved' ? 'Approve and apply these character changes?' : 'Reject these character changes?')) {
      void m.run(() => post(`${path}/${id}/decision`, { decision }));
    }
  };
  return <div className="space-y-3">
    <PageHeader title="Character edits" subtitle="Review changes proposed by your players."
      actions={<Link className="btn" to={`/c/${cid}/dm/play/exploration`}>Back to Exploration</Link>} />
    <ErrorText>{m.error || q.error}</ErrorText>
    {!q.data ? q.error ? null : <Loading /> : <>
      <Section title="Awaiting approval">
        <div className="space-y-3">{q.data.filter(r => r.status === 'pending').map(r => <RequestCard key={r.id} request={r} review busy={m.busy} onDecide={decide} />)}</div>
        {!q.data.some(r => r.status === 'pending') && <p className="text-ink-soft">No pending requests.</p>}
      </Section>
      <Section title="Reviewed requests"><div className="space-y-3">{q.data.filter(r => r.status !== 'pending').map(r => <RequestCard key={r.id} request={r} review />)}</div>
        {!q.data.some(r => r.status !== 'pending') && <p className="text-ink-soft">No reviewed requests.</p>}
      </Section>
    </>}
  </div>;
}

export function CharacterEditForm({ base, returnPath }: { base: string; returnPath: string }) {
  const q = useQuery<CharacterEditState>(`${base}/character-edits`);
  if (!q.data) return q.error ? <ErrorText>{q.error}</ErrorText> : <Loading />;
  return <Editor initial={q.data.draft} base={base} returnPath={returnPath} />;
}

function Editor({ initial, base, returnPath }: { initial: CharacterDraft; base: string; returnPath: string }) {
  const [d, setD] = useState(initial);
  const [original] = useState(initial);
  const [spellSearch, setSpellSearch] = useState('');
  const classes = useQuery<{ key: string; name: string }[]>('/api/srd/classes').data ?? [];
  const spells = useQuery<{ key: string; name: string; level: number; concentration: boolean }[]>(
    spellSearch.trim() ? `/api/srd/spells?q=${encodeURIComponent(spellSearch.trim())}` : null);
  const skills = useSkills();
  const nav = useNavigate();
  const m = useMutation();
  const set = <K extends keyof CharacterDraft>(key: K, value: CharacterDraft[K]) => setD(old => ({ ...old, [key]: value }));
  const changed = (Object.keys(original) as (keyof CharacterDraft)[]).filter(k => JSON.stringify(d[k]) !== JSON.stringify(original[k]));
  const submit = async () => {
    const before = Object.fromEntries(changed.map(k => [k, original[k]]));
    const changes = Object.fromEntries(changed.map(k => [k, d[k]]));
    const result = await m.run(() => post<CharacterEditRequest>(`${base}/character-edits`, { before, changes }));
    if (result) nav(returnPath);
  };
  const toggle = (key: 'save_proficiencies' | 'skill_proficiencies' | 'skill_expertise', val: string) =>
    set(key, d[key].includes(val) ? d[key].filter(v => v !== val) : [...d[key], val]);
  const spell = (i: number, value: Partial<Spell>) => set('spells', d.spells.map((s, j) => j === i ? { ...s, ...value } : s));
  const feature = (i: number, value: Partial<Feature>) => set('features', d.features.map((f, j) => j === i ? { ...f, ...value } : f));
  const attack = (i: number, value: Partial<CharacterDraft['attacks'][number]>) =>
    set('attacks', d.attacks.map((a, j) => j === i ? { ...a, ...value } : a));
  return <form className="space-y-3" onSubmit={e => { e.preventDefault(); void submit(); }}>
    <p className="text-sm text-ink-soft">Submit your proposed changes to the DM. Your current sheet stays unchanged until approval.</p>
    <Section title="Character details">
      <div className="grid gap-3 sm:grid-cols-2">
        {(['name', 'race', 'gender', 'background', 'subclass'] as const).map(k => <label key={k} className="label">{label(k)}
          <input className="field mt-1" required={k === 'name'} value={d[k]} onChange={e => set(k, e.target.value)} />
        </label>)}
        <label className="label">Class<select className="field mt-1" value={d.class_key ?? ''} onChange={e => set('class_key', e.target.value || null)}>
          <option value="">None / custom</option>{classes.map(c => <option key={c.key} value={c.key}>{c.name}</option>)}
        </select></label>
        <label className="label">Backstory<textarea className="field mt-1" rows={8} value={d.backstory} onChange={e => set('backstory', e.target.value)} /></label>
      </div>
    </Section>
    <Section title="Stats">
      <div className="grid gap-2 grid-cols-2 sm:grid-cols-3">
        {([...ABILITIES, 'level', 'max_hp', 'armor_class', 'speed'] as const).map(k => <label key={k} className="label">{label(k)}
          <input className="field mt-1" type="number" required min={k === 'armor_class' || k === 'speed' ? 0 : 1}
            max={k === 'level' ? 20 : ABILITIES.includes(k as Ability) ? 30 : undefined} value={d[k]} onChange={e => set(k, Number(e.target.value))} />
        </label>)}
        <label className="label">Spellcasting ability<select className="field mt-1" value={d.spellcasting_ability ?? ''}
          onChange={e => set('spellcasting_ability', (e.target.value || null) as Ability | null)}>
          <option value="">Use class default</option>{ABILITIES.map(a => <option key={a} value={a}>{label(a)}</option>)}
        </select></label>
      </div>
    </Section>
    <Section title="Proficiencies">
      <h3 className="font-semibold">Saving throws</h3>
      <div className="grid gap-1 sm:grid-cols-2">{ABILITIES.map(a => <label className="flex min-h-[44px] items-center gap-2" key={a}><input type="checkbox" checked={d.save_proficiencies.includes(a)} onChange={() => toggle('save_proficiencies', a)} />{label(a)}</label>)}</div>
      <h3 className="font-semibold mt-3">Skills</h3>
      <div className="space-y-1">{skills.map(s => <div key={s.key} className="grid gap-1 grid-cols-[1fr_auto_auto] items-center">
        <span>{s.name}</span>
        <label className="flex min-h-[44px] items-center gap-1"><input type="checkbox" checked={d.skill_proficiencies.includes(s.key)} onChange={() => toggle('skill_proficiencies', s.key)} />Proficient</label>
        <label className="flex min-h-[44px] items-center gap-1"><input type="checkbox" checked={d.skill_expertise.includes(s.key)} onChange={() => toggle('skill_expertise', s.key)} />Expertise</label>
      </div>)}</div>
      <label className="label mt-3 block">Other proficiencies and languages (one per line)
        <textarea className="field mt-1" rows={4} defaultValue={d.proficiencies.join('\n')} onChange={e => set('proficiencies', e.target.value.split('\n').map(v => v.trim()).filter(Boolean))} />
      </label>
    </Section>
    <Section title="Features" actions={<button type="button" className="btn" onClick={() => set('features', [...d.features, { name: '', desc: '', source: 'custom' }])}>Add feature</button>}>
      {d.features.map((f,i) => <div key={i} className="border-t border-rule py-2 space-y-2">
        <label className="label block">Feature name<input className="field mt-1" required value={f.name} onChange={e => feature(i, { name: e.target.value, source: 'custom' })} /></label>
        <label className="label block">Description<textarea className="field mt-1" value={f.desc} onChange={e => feature(i, { desc: e.target.value, source: 'custom' })} /></label>
        <button type="button" className="btn" onClick={() => set('features', d.features.filter((_, j) => j !== i))}>Remove feature</button>
      </div>)}
    </Section>
    <Section title="Spells" actions={<button type="button" className="btn" onClick={() => set('spells', [...d.spells, { name: '', level: 0, prepared: true, concentration: false, srd_key: null }])}>Add custom spell</button>}>
      <label className="label block">Find SRD spell<input className="field mt-1" value={spellSearch} onChange={e => setSpellSearch(e.target.value)} /></label>
      {!!spellSearch.trim() && <div className="flex flex-wrap gap-1">{spells.data?.map(s => <button type="button" key={s.key} className="btn" onClick={() => {
        set('spells', [...d.spells, { name: s.name, level: s.level, concentration: s.concentration, srd_key: s.key, prepared: true }]); setSpellSearch('');
      }}>{s.name}</button>)}</div>}
      {d.spells.map((s,i) => <div key={i} className="border-t border-rule py-2 space-y-2">
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="label">Spell name<input className="field mt-1" required value={s.name} readOnly={!!s.srd_key} onChange={e => spell(i, { name: e.target.value })} /></label>
          <label className="label">Spell level<input className="field mt-1" type="number" min={0} max={9} value={s.level} readOnly={!!s.srd_key} onChange={e => spell(i, { level: Number(e.target.value) })} /></label>
        </div>
        <div className="flex flex-wrap gap-3">
          <label className="flex items-center min-h-[44px] gap-2"><input type="checkbox" checked={s.prepared} onChange={e => spell(i, { prepared: e.target.checked })} />Prepared</label>
          <label className="flex items-center min-h-[44px] gap-2"><input type="checkbox" checked={s.concentration} disabled={!!s.srd_key} onChange={e => spell(i, { concentration: e.target.checked })} />Concentration</label>
          <button type="button" className="btn" onClick={() => set('spells', d.spells.filter((_, j) => j !== i))}>Remove spell</button>
        </div>
      </div>)}
    </Section>
    <Section title="Attacks" actions={<button type="button" className="btn" onClick={() => set('attacks', [...d.attacks, { name: '', ability: 'strength', proficient: true, damage_dice: '', damage_type: '', magic_bonus: 0, notes: '' }])}>Add attack</button>}>
      {d.attacks.map((a,i) => <div key={i} className="border-t border-rule py-2 space-y-2">
        <div className="grid gap-2 sm:grid-cols-2">
          {(['name', 'damage_dice', 'damage_type', 'notes'] as const).map(k => <label key={k} className="label">{label(k)}
            <input className="field mt-1" required={k === 'name'} value={a[k]} onChange={e => attack(i, { [k]: e.target.value })} /></label>)}
          <label className="label">Ability<select className="field mt-1" value={a.ability} onChange={e => attack(i, { ability: e.target.value as Ability })}>{ABILITIES.map(a => <option key={a} value={a}>{label(a)}</option>)}</select></label>
          <label className="label">Magic bonus<input className="field mt-1" type="number" value={a.magic_bonus} onChange={e => attack(i, { magic_bonus: Number(e.target.value) })} /></label>
        </div>
        <label className="flex min-h-[44px] items-center gap-2"><input type="checkbox" checked={a.proficient} onChange={e => attack(i, { proficient: e.target.checked })} />Proficient</label>
        <button type="button" className="btn" onClick={() => set('attacks', d.attacks.filter((_, j) => j !== i))}>Remove attack</button>
      </div>)}
    </Section>
    <ErrorText>{m.error}</ErrorText>
    <div className="flex flex-wrap items-center gap-2">
      <button className="btn btn-primary" disabled={m.busy || !changed.length || !d.name.trim()} type="submit">Submit</button>
      <Link className="btn" to={returnPath}>Cancel</Link><span className="text-sm text-ink-soft">{changed.length} changed fields</span>
    </div>
  </form>;
}
