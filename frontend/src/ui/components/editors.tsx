import { useState, type ReactNode } from 'react';
import { del, patch, post, useMutation, useQuery } from '@/api/client';
import type { Ability, Location, Npc, Player } from '@/api/types';
import { ABILITIES } from '@/api/types';
import { ErrorText, Stat, TextArea, cap, signed } from './common';
import { StatblockView } from './combat';

type SrdClass = { key: string; name: string; hit_die: number; spellcasting_ability: string | null };
type Skill = { key: string; name: string; ability: Ability };

export function useSkills() {
  return useQuery<Skill[]>('/api/srd/skills').data ?? [];
}

type PlayerDraft = {
  name: string; player_name: string; race: string; gender: string; class_key: string; subclass: string; level: number; background: string;
  max_hp: number; armor_class: number; speed: number; skill_proficiencies: string[]; skill_expertise: string[];
} & Record<Ability, number>;

function draftOf(p?: Partial<Player>): PlayerDraft {
  return {
    name: p?.name ?? '', player_name: p?.player_name ?? '', race: p?.race ?? '', gender: p?.gender ?? '', class_key: p?.class_key ?? '',
    subclass: p?.subclass ?? '', level: p?.level ?? 1, background: p?.background ?? '', max_hp: p?.max_hp ?? 10,
    armor_class: p?.armor_class ?? 10, speed: p?.speed ?? 30, skill_proficiencies: p?.skill_proficiencies ?? [],
    skill_expertise: p?.skill_expertise ?? [],
    ...Object.fromEntries(ABILITIES.map((a) => [a, p?.[a] ?? 10])) as Record<Ability, number>,
  };
}

/** An account character (Home › Characters) edited with the same form: its own save and delete, no "Played by". */
export interface AccountSheet {
  initial?: Partial<Player>; label: string; onSave: (draft: Omit<PlayerDraft, 'player_name'>) => Promise<unknown>;
  onDelete?: () => Promise<unknown>; extra?: ReactNode;
}

/** Create or edit a player character. Only inputs are editable; derived numbers are shown, never typed. */
export function PlayerEditor({ cid, player, onDone, account }: { cid?: number; player?: Player; onDone: () => void; account?: AccountSheet }) {
  const classes = useQuery<SrdClass[]>('/api/srd/classes').data ?? [];
  const skills = useSkills();
  const [d, setD] = useState<PlayerDraft>(draftOf(account ? account.initial : player));
  const { run, busy, error } = useMutation();
  const set = <K extends keyof PlayerDraft>(k: K, v: PlayerDraft[K]) => setD({ ...d, [k]: v });
  const num = (k: keyof PlayerDraft, min = 0, max = 999) => (
    <input id={`pe-${k}`} className="field mt-0.5" inputMode="numeric" value={String(d[k])}
      onChange={(e) => set(k, Math.min(max, Math.max(min, Number(e.target.value.replace(/[^0-9]/g, '')) || min)) as never)} />
  );
  const save = () => run(async () => {
    const body = { ...d, class_key: d.class_key || null };
    if (account) {
      const { player_name: _drop, ...sheet } = body;
      void _drop;
      await account.onSave({ ...sheet, class_key: sheet.class_key ?? '' });
      return true;
    }
    if (player) await patch(`/api/players/${player.id}`, body);
    else await post(`/api/campaigns/${cid ?? 0}/players`, body);
    return true;
  }).then((ok) => { if (ok) onDone(); });
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="grid grid-cols-2 gap-2">
        {(['name', 'player_name', 'race', 'gender', 'background', 'subclass'] as const).filter((k) => !account || k !== 'player_name').map((k) => (
          <div key={k}>
            <label className="label" htmlFor={`pe-${k}`}>{k === 'player_name' ? 'Played by' : k === 'race' ? 'Species' : cap(k)}</label>
            <input id={`pe-${k}`} className="field mt-0.5" value={d[k]} onChange={(e) => set(k, e.target.value)} required={k === 'name'} />
          </div>
        ))}
        <div>
          <label className="label" htmlFor="pe-class">Class (SRD)</label>
          <select id="pe-class" className="field mt-0.5" value={d.class_key} onChange={(e) => set('class_key', e.target.value)}>
            <option value="">None / custom</option>
            {classes.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
          </select>
        </div>
        <div><label className="label" htmlFor="pe-level">Level</label>{num('level', 1, 20)}</div>
        <div><label className="label" htmlFor="pe-max_hp">Max HP</label>{num('max_hp', 1)}</div>
        <div><label className="label" htmlFor="pe-armor_class">AC</label>{num('armor_class')}</div>
        <div><label className="label" htmlFor="pe-speed">Speed</label>{num('speed')}</div>
      </div>
      <fieldset className="grid grid-cols-3 gap-2 md:grid-cols-6">
        <legend className="label">Ability scores</legend>
        {ABILITIES.map((a) => <div key={a}><label className="label" htmlFor={`pe-${a}`}>{a.slice(0, 3).toUpperCase()}</label>{num(a, 1, 30)}</div>)}
      </fieldset>
      <fieldset>
        <legend className="label">Skill proficiencies (tap twice for expertise)</legend>
        <div className="mt-1 flex flex-wrap gap-1">
          {skills.map((s) => {
            const exp = d.skill_expertise.includes(s.key);
            const prof = d.skill_proficiencies.includes(s.key);
            return (
              <button type="button" key={s.key} className={`chip ${exp ? 'bg-accent text-accent-ink' : prof ? 'border-accent font-semibold' : ''}`}
                aria-pressed={prof || exp} onClick={() => {
                  if (exp) setD({ ...d, skill_expertise: d.skill_expertise.filter((x) => x !== s.key) });
                  else if (prof) setD({ ...d, skill_proficiencies: d.skill_proficiencies.filter((x) => x !== s.key), skill_expertise: [...d.skill_expertise, s.key] });
                  else setD({ ...d, skill_proficiencies: [...d.skill_proficiencies, s.key] });
                }}>{s.name}{exp ? ' ★★' : prof ? ' ★' : ''}</button>
            );
          })}
        </div>
      </fieldset>
      {account?.extra}
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={busy || !d.name.trim()}>{account ? account.label : player ? 'Save' : 'Add player'}</button>
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
        {account?.onDelete && <button type="button" className="btn btn-danger ml-auto" onClick={() => { if (confirm(`Delete ${d.name || 'this character'} from your account? Copies in campaigns stay.`)) void run(() => account.onDelete!()).then(onDone); }}>Delete</button>}
        {!account && player && <button type="button" className="btn btn-danger ml-auto" onClick={() => { if (confirm(`Delete ${player.name}?`)) void run(() => del(`/api/creatures/${player.id}`)).then(onDone); }}>Delete</button>}
      </div>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}

const NPC_TEXT: { key: keyof Npc; label: string }[] = [
  { key: 'voice', label: 'Voice' }, { key: 'mannerisms', label: 'Mannerisms' }, { key: 'personality', label: 'Personality' },
  { key: 'goals', label: 'Goals' }, { key: 'secrets', label: 'Secrets (DM only)' },
];

export function RoleplayBlock({ npc, editable }: { npc: Npc; editable?: boolean }) {
  const { run } = useMutation();
  return (
    <div className="space-y-2">
      {NPC_TEXT.map(({ key, label }) => editable ? (
        <TextArea key={key} label={label} rows={2} value={String(npc[key] ?? '')} onSave={(v) => run(() => patch(`/api/npcs/${npc.id}`, { [key]: v }))} />
      ) : (
        <p key={key}><strong>{label}:</strong> {String(npc[key] || '—')}</p>
      ))}
    </div>
  );
}

export function DescriptionBlock({ npc, editable }: { npc: Npc; editable?: boolean }) {
  const { run } = useMutation();
  const locations = useQuery<Location[]>(editable ? `/api/campaigns/${npc.campaign_id}/locations` : null).data ?? [];
  return (
    <div className="space-y-2">
      <p className="text-ink-soft">{[npc.race, npc.gender, npc.role, npc.npc_class].filter(Boolean).join(' · ')}</p>
      {editable ? (
        <>
          <TextArea label="Appearance" rows={2} value={npc.appearance} onSave={(v) => run(() => patch(`/api/npcs/${npc.id}`, { appearance: v }))} />
          <TextArea label="Faction" rows={1} value={npc.faction} onSave={(v) => run(() => patch(`/api/npcs/${npc.id}`, { faction: v }))} />
          <div>
            <label className="label" htmlFor={`loc-${npc.id}`}>Location</label>
            <select id={`loc-${npc.id}`} className="field mt-1" value={npc.location_id ?? ''} onChange={(e) => run(() => patch(`/api/npcs/${npc.id}`, { location_id: e.target.value ? Number(e.target.value) : null }))}>
              <option value="">Unknown</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>
        </>
      ) : (
        <>
          <p><strong>Appearance:</strong> {npc.appearance || '—'}</p>
          <p><strong>Faction:</strong> {npc.faction || '—'}</p>
          <p><strong>Location:</strong> {npc.location_name || '—'}</p>
        </>
      )}
    </div>
  );
}

/** One NPC: a Combat card (numbers and stat block) and a Roleplay card (how to play them), then description. */
export function NpcDetail({ npc, onClose }: { npc: Npc; onClose: () => void }) {
  const { run, error } = useMutation();
  const [tags, setTags] = useState(npc.tags.join(', '));
  const dispositions = ['friendly', 'neutral', 'hostile'] as const;
  return (
    <div className="space-y-4">
      {npc.portrait_file && (
        <div className="flex flex-wrap items-center gap-3">
          <img src={`/api/npcs/${npc.id}/portrait?v=${encodeURIComponent(npc.portrait_file)}`} alt={`Picture of ${npc.name}`}
            className="h-24 w-24 shrink-0 rounded-full border border-rule object-cover" />
          <button type="button" className="btn btn-ghost" onClick={() => {
            if (confirm(`Remove ${npc.name}’s picture?`)) void run(() => del(`/api/npcs/${npc.id}/portrait`));
          }}>Remove picture</button>
        </div>
      )}
      <p className="text-ink-soft">{[npc.race, npc.gender, npc.npc_class, npc.role, npc.alignment].filter(Boolean).join(' · ') || 'No details yet'}</p>
      <label className="chip min-h-[44px]"><input type="checkbox" checked={npc.revealed} onChange={(e) => run(() => patch(`/api/npcs/${npc.id}`, { revealed: e.target.checked }))} /> Party has met them</label>
      <div className="grid gap-3 md:grid-cols-2">
        <section className="rounded-lg border-2 border-rule p-3" aria-labelledby={`combat-${npc.id}`}>
          <h3 id={`combat-${npc.id}`} className="font-display mb-2 text-lg font-semibold">Combat</h3>
          <div className="grid grid-cols-4 gap-1.5">
            <Stat label="AC" value={npc.armor_class} />
            <Stat label="HP" value={`${npc.current_hp}/${npc.max_hp}`} />
            <Stat label="Speed" value={npc.speed} />
            <Stat label="CR" value={npc.challenge_rating} />
          </div>
          <p className="mt-2 text-sm text-ink-soft">Saves: {ABILITIES.map((a) => `${a.slice(0, 3)} ${signed(npc.derived.saves[a])}`).join(' · ')}</p>
          <div className="mt-2"><StatblockView npc={npc} /></div>
        </section>
        <section className="rounded-lg border-2 border-rule p-3" aria-labelledby={`roleplay-${npc.id}`}>
          <h3 id={`roleplay-${npc.id}`} className="font-display mb-2 text-lg font-semibold">Roleplay</h3>
          <div className="mb-2 flex flex-wrap gap-2">
            <label className="sr-only" htmlFor={`disp-${npc.id}`}>Disposition</label>
            <select id={`disp-${npc.id}`} className="field w-auto" value={npc.disposition} onChange={(e) => run(() => patch(`/api/npcs/${npc.id}`, { disposition: e.target.value }))}>
              {dispositions.map((d) => <option key={d} value={d}>{cap(d)}</option>)}
            </select>
            <label className="chip min-h-[44px]"><input type="checkbox" checked={npc.active} onChange={(e) => run(() => patch(`/api/npcs/${npc.id}`, { active: e.target.checked }))} /> In the current scene</label>
          </div>
          <RoleplayBlock npc={npc} editable />
        </section>
      </div>
      <section><h3 className="font-display mb-1 font-semibold">Description</h3><DescriptionBlock npc={npc} editable /></section>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => patch(`/api/npcs/${npc.id}`, { tags: tags.split(',').map((t) => t.trim()).filter(Boolean) })); }}>
        <div className="flex-1"><label className="label" htmlFor={`tags-${npc.id}`}>Tags (comma separated)</label><input id={`tags-${npc.id}`} className="field mt-1" value={tags} onChange={(e) => setTags(e.target.value)} /></div>
        <button className="btn">Save tags</button>
      </form>
      <button className="btn btn-danger" onClick={() => { if (confirm(`Delete ${npc.name}?`)) void run(() => del(`/api/creatures/${npc.id}`)).then(onClose); }}>Delete NPC</button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
