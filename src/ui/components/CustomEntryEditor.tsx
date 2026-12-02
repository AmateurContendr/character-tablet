import { useState } from 'react';
import type { Ability } from '@/data/srd';
import { ABILITY_KEYS } from '@/data/srd';
import { newId } from '@/model/clock';
import { CUSTOM_KIND_LABEL, type CustomDef, type CustomKind, type Effect } from '@/model/custom';
import { useCore } from '@/ui/hooks/data';
import { BottomSheet } from './BottomSheet';

const AB_NAME: Record<Ability, string> = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
export const abilityName = (a: Ability) => AB_NAME[a];

export function emptyCustom(kind: CustomKind, name = ''): CustomDef {
  return { id: newId(), kind, name, description: '', source: 'custom', effects: [], createdAt: Date.now() };
}

function useTargets(): { value: string; label: string }[] {
  const core = useCore();
  return [
    { value: 'ac', label: 'Armor Class' },
    { value: 'initiative', label: 'Initiative' },
    { value: 'speed', label: 'Speed' },
    { value: 'hpMax', label: 'Hit Point maximum' },
    { value: 'passive.perception', label: 'Passive Perception' },
    { value: 'spellDc', label: 'Spell save DC' },
    { value: 'spellAttack', label: 'Spell attack' },
    { value: 'attack', label: 'Weapon attack rolls' },
    { value: 'damage', label: 'Weapon damage' },
    { value: 'saves', label: 'All saving throws' },
    { value: 'checks', label: 'All skill checks' },
    { value: 'carry', label: 'Carrying capacity' },
    ...ABILITY_KEYS.map((a) => ({ value: `ability.${a}`, label: `${AB_NAME[a]} score` })),
    ...ABILITY_KEYS.map((a) => ({ value: `save.${a}`, label: `${AB_NAME[a]} save` })),
    ...core.rules.skills.map((s) => ({ value: `skill.${s.key}`, label: `${s.name} (skill)` })),
  ];
}

function EffectRow({ effect, onChange, onRemove }: { effect: Effect; onChange: (e: Effect) => void; onRemove: () => void }) {
  const core = useCore();
  const targets = useTargets();
  const remove = <button type="button" className="btn btn-ghost text-bad" onClick={onRemove} aria-label="Remove effect">✕</button>;
  switch (effect.type) {
    case 'bonus':
      return (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex-1 min-w-[10rem]"><span className="label">Bonus to</span>
            <select className="field" value={effect.target} onChange={(e) => onChange({ ...effect, target: e.target.value })}>
              {targets.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </label>
          <label className="w-24"><span className="label">Amount</span>
            <input className="field" inputMode="numeric" value={effect.value} onChange={(e) => onChange({ ...effect, value: Number.parseInt(e.target.value.replace(/[^0-9-]/g, ''), 10) || 0 })} />
          </label>
          {remove}
        </div>
      );
    case 'proficiency': {
      const keyInput = effect.kind === 'skill' ? (
        <select className="field" value={effect.key} onChange={(e) => onChange({ ...effect, key: e.target.value })}>
          {core.rules.skills.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
        </select>
      ) : effect.kind === 'save' ? (
        <select className="field" value={effect.key} onChange={(e) => onChange({ ...effect, key: e.target.value })}>
          {ABILITY_KEYS.map((a) => <option key={a} value={a}>{AB_NAME[a]}</option>)}
        </select>
      ) : effect.kind === 'armor' ? (
        <select className="field" value={effect.key} onChange={(e) => onChange({ ...effect, key: e.target.value })}>
          {['light', 'medium', 'heavy', 'shield'].map((a) => <option key={a} value={a}>{a === 'shield' ? 'Shields' : `${a[0]!.toUpperCase()}${a.slice(1)} armor`}</option>)}
        </select>
      ) : effect.kind === 'weapon' ? (
        <select className="field" value={effect.key} onChange={(e) => onChange({ ...effect, key: e.target.value })}>
          <option value="simple">Simple weapons</option>
          <option value="martial">Martial weapons</option>
          {core.weapons.map((w) => <option key={w.key} value={w.key}>{w.name}</option>)}
        </select>
      ) : (
        <input className="field" value={effect.key} placeholder={effect.kind === 'tool' ? 'Tool name' : 'Language'} onChange={(e) => onChange({ ...effect, key: e.target.value })} />
      );
      return (
        <div className="flex flex-wrap items-end gap-2">
          <label className="w-32"><span className="label">Proficiency</span>
            <select className="field" value={effect.kind} onChange={(e) => {
              const kind = e.target.value as typeof effect.kind;
              const key = kind === 'skill' ? core.rules.skills[0]!.key : kind === 'save' ? 'str' : kind === 'armor' ? 'light' : kind === 'weapon' ? 'simple' : '';
              onChange({ type: 'proficiency', kind, key });
            }}>
              {['skill', 'save', 'armor', 'weapon', 'tool', 'language'].map((k) => <option key={k} value={k}>{k[0]!.toUpperCase() + k.slice(1)}</option>)}
            </select>
          </label>
          <label className="flex-1 min-w-[10rem]"><span className="label">Which</span>{keyInput}</label>
          {effect.kind === 'skill' && (
            <label className="flex min-h-[44px] items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={effect.level === 'expertise'} onChange={(e) => onChange({ ...effect, level: e.target.checked ? 'expertise' : 'proficient' })} /> Expertise</label>
          )}
          {remove}
        </div>
      );
    }
    case 'resource':
      return (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex-1 min-w-[8rem]"><span className="label">Counter name</span>
            <input className="field" value={effect.label} onChange={(e) => onChange({ ...effect, label: e.target.value })} />
          </label>
          <label className="w-20"><span className="label">Uses</span>
            <input className="field" inputMode="numeric" value={effect.max} onChange={(e) => onChange({ ...effect, max: Math.max(0, Number.parseInt(e.target.value, 10) || 0) })} />
          </label>
          <label className="w-40"><span className="label">Short Rest</span>
            <select className="field" value={effect.recharge.short} onChange={(e) => onChange({ ...effect, recharge: { ...effect.recharge, short: e.target.value as 'none' | 'one' | 'all' } })}>
              <option value="none">No recovery</option><option value="one">Regain one</option><option value="all">Regain all</option>
            </select>
          </label>
          <label className="w-40"><span className="label">Long Rest</span>
            <select className="field" value={effect.recharge.long} onChange={(e) => onChange({ ...effect, recharge: { ...effect.recharge, long: e.target.value as 'none' | 'all' } })}>
              <option value="none">No recovery</option><option value="all">Regain all</option>
            </select>
          </label>
          {remove}
        </div>
      );
    case 'acFormula':
      return (
        <div className="flex flex-wrap items-end gap-2">
          <label className="w-24"><span className="label">AC base</span>
            <input className="field" inputMode="numeric" value={effect.base} onChange={(e) => onChange({ ...effect, base: Number.parseInt(e.target.value, 10) || 0 })} />
          </label>
          <fieldset className="flex flex-wrap gap-1"><legend className="label">+ modifiers</legend>
            {ABILITY_KEYS.map((a) => (
              <label key={a} className="chip min-h-[44px]"><input type="checkbox" checked={effect.abilities.includes(a)} onChange={(e) => onChange({ ...effect, abilities: e.target.checked ? [...effect.abilities, a] : effect.abilities.filter((x) => x !== a) })} /> {a.toUpperCase()}</label>
            ))}
          </fieldset>
          <label className="flex min-h-[44px] items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={effect.allowShield} onChange={(e) => onChange({ ...effect, allowShield: e.target.checked })} /> Shield allowed</label>
          {remove}
        </div>
      );
    case 'spellcasting':
      return (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex-1"><span className="label">Spellcasting ability</span>
            <select className="field" value={effect.ability} onChange={(e) => onChange({ ...effect, ability: e.target.value as Ability })}>
              {ABILITY_KEYS.map((a) => <option key={a} value={a}>{AB_NAME[a]}</option>)}
            </select>
          </label>
          {remove}
        </div>
      );
    case 'note':
      return (
        <div className="flex items-end gap-2">
          <label className="flex-1"><span className="label">Note</span><input className="field" value={effect.text} onChange={(e) => onChange({ ...effect, text: e.target.value })} /></label>
          {remove}
        </div>
      );
  }
}

const NEW_EFFECT: Record<Effect['type'], () => Effect> = {
  bonus: () => ({ type: 'bonus', target: 'ac', value: 1 }),
  proficiency: () => ({ type: 'proficiency', kind: 'skill', key: 'athletics' }),
  resource: () => ({ type: 'resource', id: newId(), label: 'Uses', max: 1, recharge: { short: 'none', long: 'all' } }),
  acFormula: () => ({ type: 'acFormula', label: 'Natural armor', base: 10, abilities: ['dex'], allowShield: true }),
  spellcasting: () => ({ type: 'spellcasting', label: 'Spellcasting', ability: 'int' }),
  note: () => ({ type: 'note', text: '' }),
};
const EFFECT_LABEL: Record<Effect['type'], string> = {
  bonus: '+ Bonus', proficiency: '+ Proficiency', resource: '+ Counter', acFormula: '+ AC formula', spellcasting: '+ Spellcasting', note: '+ Note',
};

export function CustomEntryEditor({ initial, onSave, onClose, onDelete }: {
  initial: CustomDef;
  onSave: (d: CustomDef) => void | Promise<void>;
  onClose: () => void;
  onDelete?: () => void;
}) {
  const [d, setD] = useState<CustomDef>(initial);
  const patch = (p: Partial<CustomDef>) => setD((x) => ({ ...x, ...p }));
  const num = (s: string) => (s.trim() === '' ? undefined : Math.max(0, Number.parseInt(s, 10) || 0));
  const kind = d.kind;
  const save = async () => {
    // Keep effect labels in sync with the entry name where it's the natural label.
    const effects = d.effects.map((e) => (e.type === 'acFormula' || e.type === 'spellcasting' ? { ...e, label: d.name || e.label } : e));
    await onSave({ ...d, name: d.name.trim() || `Custom ${CUSTOM_KIND_LABEL[kind].toLowerCase()}`, effects });
  };

  return (
    <BottomSheet
      open
      wide
      onClose={onClose}
      title={<span className="flex items-center gap-2">{initial.name ? 'Edit' : 'New'} {CUSTOM_KIND_LABEL[kind].toLowerCase()} <span className="tag-custom">User-created</span></span>}
      footer={
        <>
          {onDelete && <button className="btn btn-danger mr-auto" onClick={onDelete}>Delete</button>}
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={save}>Save</button>
        </>
      }
    >
      <div className="space-y-3">
        <label className="block"><span className="label">Name</span>
          <input className="field" value={d.name} autoFocus onChange={(e) => patch({ name: e.target.value })} />
        </label>
        <label className="block"><span className="label">Description</span>
          <textarea className="field min-h-24" value={d.description} onChange={(e) => patch({ description: e.target.value })} placeholder="Your notes or rules text" />
        </label>

        {kind === 'species' && (
          <div className="grid grid-cols-2 gap-2">
            <label><span className="label">Speed (feet)</span><input className="field" inputMode="numeric" value={d.speed ?? ''} onChange={(e) => patch({ speed: num(e.target.value) })} /></label>
            <label><span className="label">Size</span><input className="field" value={d.size ?? ''} onChange={(e) => patch({ size: e.target.value })} /></label>
          </div>
        )}

        {kind === 'class' && (
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <label><span className="label">Hit die (d#)</span><input className="field" inputMode="numeric" value={d.hitDie ?? ''} onChange={(e) => patch({ hitDie: num(e.target.value) })} /></label>
            <label><span className="label">HP at level 1</span><input className="field" inputMode="numeric" value={d.hpLevel1 ?? ''} onChange={(e) => patch({ hpLevel1: num(e.target.value) })} /></label>
            <label><span className="label">HP per level</span><input className="field" inputMode="numeric" value={d.hpPerLevel ?? ''} onChange={(e) => patch({ hpPerLevel: num(e.target.value) })} /></label>
            <label><span className="label">Spell slots</span>
              <select className="field" value={d.casterType ?? 'NONE'} onChange={(e) => patch({ casterType: e.target.value as CustomDef['casterType'] })}>
                <option value="NONE">None</option><option value="FULL">Full caster</option><option value="HALF">Half caster</option>
              </select>
            </label>
            <fieldset className="col-span-2 md:col-span-4"><legend className="label">Saving throw proficiencies</legend>
              <div className="flex flex-wrap gap-1">
                {ABILITY_KEYS.map((a) => (
                  <label key={a} className="chip min-h-[44px]"><input type="checkbox" checked={d.savingThrows?.includes(a) ?? false} onChange={(e) => patch({ savingThrows: e.target.checked ? [...(d.savingThrows ?? []), a] : (d.savingThrows ?? []).filter((x) => x !== a) })} /> {AB_NAME[a]}</label>
                ))}
              </div>
            </fieldset>
            <label className="col-span-2"><span className="label">Spellcasting ability</span>
              <select className="field" value={d.spellcastingAbility ?? ''} onChange={(e) => patch({ spellcastingAbility: (e.target.value || undefined) as Ability | undefined })}>
                <option value="">None</option>
                {ABILITY_KEYS.map((a) => <option key={a} value={a}>{AB_NAME[a]}</option>)}
              </select>
            </label>
          </div>
        )}

        {(kind === 'feature' || kind === 'subclass') && (
          <label className="block w-40"><span className="label">Active from level</span>
            <input className="field" inputMode="numeric" value={d.level ?? ''} placeholder="Always" onChange={(e) => patch({ level: num(e.target.value) })} />
          </label>
        )}

        {kind === 'spell' && (
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
            <label><span className="label">Level (0 = cantrip)</span><input className="field" inputMode="numeric" value={d.spell?.level ?? 0} onChange={(e) => patch({ spell: { ...d.spell, level: Math.min(9, num(e.target.value) ?? 0) } })} /></label>
            <label><span className="label">School</span><input className="field" value={d.spell?.school ?? ''} onChange={(e) => patch({ spell: { level: 0, ...d.spell, school: e.target.value } })} /></label>
            <label><span className="label">Casting time</span><input className="field" value={d.spell?.castingTime ?? ''} onChange={(e) => patch({ spell: { level: 0, ...d.spell, castingTime: e.target.value } })} /></label>
            <label><span className="label">Range</span><input className="field" value={d.spell?.range ?? ''} onChange={(e) => patch({ spell: { level: 0, ...d.spell, range: e.target.value } })} /></label>
            <label><span className="label">Components</span><input className="field" value={d.spell?.components ?? ''} onChange={(e) => patch({ spell: { level: 0, ...d.spell, components: e.target.value } })} /></label>
            <label><span className="label">Duration</span><input className="field" value={d.spell?.duration ?? ''} onChange={(e) => patch({ spell: { level: 0, ...d.spell, duration: e.target.value } })} /></label>
            <label className="flex min-h-[44px] items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={!!d.spell?.concentration} onChange={(e) => patch({ spell: { level: 0, ...d.spell, concentration: e.target.checked } })} /> Concentration</label>
            <label className="flex min-h-[44px] items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={!!d.spell?.ritual} onChange={(e) => patch({ spell: { level: 0, ...d.spell, ritual: e.target.checked } })} /> Ritual</label>
          </div>
        )}

        {kind === 'item' && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              <label><span className="label">Category</span><input className="field" value={d.item?.category ?? ''} onChange={(e) => patch({ item: { ...d.item, category: e.target.value } })} /></label>
              <label><span className="label">Weight (lb)</span><input className="field" inputMode="decimal" value={d.item?.weight ?? ''} onChange={(e) => patch({ item: { ...d.item, weight: Number.parseFloat(e.target.value) || 0 } })} /></label>
              <label><span className="label">Cost (GP)</span><input className="field" inputMode="decimal" value={d.item?.costGp ?? ''} onChange={(e) => patch({ item: { ...d.item, costGp: Number.parseFloat(e.target.value) || 0 } })} /></label>
              <label className="flex min-h-[44px] items-center gap-2 pt-5"><input type="checkbox" className="h-5 w-5" checked={!!d.item?.requiresAttunement} onChange={(e) => patch({ item: { ...d.item, requiresAttunement: e.target.checked } })} /> Attunement</label>
            </div>
            <details className="rounded-lg border border-rule p-2" open={!!d.item?.weapon}>
              <summary className="cursor-pointer min-h-[44px] flex items-center font-semibold">Weapon stats</summary>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
                <label><span className="label">Damage dice</span><input className="field" value={d.item?.weapon?.damageDice ?? ''} placeholder="e.g. 1d8" onChange={(e) => patch({ item: { ...d.item, weapon: { damageType: '', ranged: false, finesse: false, martial: false, ...d.item?.weapon, damageDice: e.target.value } } })} /></label>
                <label><span className="label">Damage type</span><input className="field" value={d.item?.weapon?.damageType ?? ''} onChange={(e) => patch({ item: { ...d.item, weapon: { damageDice: '', ranged: false, finesse: false, martial: false, ...d.item?.weapon, damageType: e.target.value } } })} /></label>
                {(['ranged', 'finesse', 'martial'] as const).map((k) => (
                  <label key={k} className="flex min-h-[44px] items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={!!d.item?.weapon?.[k]} onChange={(e) => patch({ item: { ...d.item, weapon: { damageDice: '', damageType: '', ranged: false, finesse: false, martial: false, ...d.item?.weapon, [k]: e.target.checked } } })} /> {k[0]!.toUpperCase() + k.slice(1)}</label>
                ))}
              </div>
            </details>
            <details className="rounded-lg border border-rule p-2" open={!!d.item?.armor}>
              <summary className="cursor-pointer min-h-[44px] flex items-center font-semibold">Armor stats</summary>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                <label><span className="label">Type</span>
                  <select className="field" value={d.item?.armor?.category ?? ''} onChange={(e) => patch({ item: { ...d.item, armor: e.target.value ? { base: 10, addDex: false, dexCap: null, ...d.item?.armor, category: e.target.value as 'light' } : undefined } })}>
                    <option value="">Not armor</option><option value="light">Light</option><option value="medium">Medium</option><option value="heavy">Heavy</option><option value="shield">Shield</option>
                  </select>
                </label>
                {d.item?.armor && (
                  <>
                    <label><span className="label">{d.item.armor.category === 'shield' ? 'AC bonus' : 'Base AC'}</span><input className="field" inputMode="numeric" value={d.item.armor.base} onChange={(e) => patch({ item: { ...d.item, armor: { ...d.item!.armor!, base: Number.parseInt(e.target.value, 10) || 0 } } })} /></label>
                    <label className="flex min-h-[44px] items-center gap-2 pt-5"><input type="checkbox" className="h-5 w-5" checked={d.item.armor.addDex} onChange={(e) => patch({ item: { ...d.item, armor: { ...d.item!.armor!, addDex: e.target.checked } } })} /> + Dex</label>
                    <label><span className="label">Dex max</span><input className="field" inputMode="numeric" value={d.item.armor.dexCap ?? ''} placeholder="none" onChange={(e) => patch({ item: { ...d.item, armor: { ...d.item!.armor!, dexCap: e.target.value === '' ? null : Number.parseInt(e.target.value, 10) || 0 } } })} /></label>
                  </>
                )}
              </div>
            </details>
          </div>
        )}

        <section aria-labelledby="effects-h" className="rounded-xl border border-rule p-3">
          <h3 id="effects-h" className="font-display font-semibold">Effects</h3>
          <p className="mb-2 text-sm text-ink-soft">What this changes on your sheet. Leave empty for description only.</p>
          <div className="space-y-3">
            {d.effects.map((e, i) => (
              <div key={i} className="rounded-lg bg-paper-2/60 p-2">
                <EffectRow effect={e} onChange={(ne) => patch({ effects: d.effects.map((x, j) => (j === i ? ne : x)) })} onRemove={() => patch({ effects: d.effects.filter((_, j) => j !== i) })} />
              </div>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {(Object.keys(NEW_EFFECT) as Effect['type'][]).map((t) => (
              <button key={t} type="button" className="btn" onClick={() => patch({ effects: [...d.effects, NEW_EFFECT[t]()] })}>{EFFECT_LABEL[t]}</button>
            ))}
          </div>
        </section>
      </div>
    </BottomSheet>
  );
}
