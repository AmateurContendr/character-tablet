import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Ability } from '@/data/srd';
import { ABILITY_KEYS } from '@/data/srd';
import { customRef, type CustomDef } from '@/model/custom';
import { set, setIn, type ClassLevel, type ScalarKey, type SheetChange } from '@/model/sheet';
import { CustomEntryEditor, abilityName, emptyCustom } from '@/ui/components/CustomEntryEditor';
import { PageHeader } from '@/ui/components/PageHeader';
import { useChar } from '@/ui/hooks/CharacterContext';

/** Text input that saves on blur (one LWW write per field edit, not per keystroke). */
function TextField({ label, value, onSave, multiline, inputMode, placeholder }: {
  label: string; value: string; onSave: (v: string) => void; multiline?: boolean; inputMode?: 'numeric'; placeholder?: string;
}) {
  const [v, setV] = useState(value);
  const [prev, setPrev] = useState(value);
  if (prev !== value) { setPrev(value); setV(value); }
  const commit = () => { if (v !== value) onSave(v); };
  return (
    <label className="block"><span className="label">{label}</span>
      {multiline
        ? <textarea className="field min-h-[6rem]" value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} placeholder={placeholder} />
        : <input className="field" value={v} inputMode={inputMode} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} placeholder={placeholder} />}
    </label>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return <section className="card space-y-3 p-3"><h2 className="font-display text-lg font-semibold">{title}</h2>{children}</section>;
}

const numOrNull = (s: string) => { const n = Number.parseFloat(s); return Number.isFinite(n) ? n : null; };

export default function EditPage() {
  const { sheet, data, computed: c, update } = useChar();
  const [editing, setEditing] = useState<CustomDef | null>(null);
  const R = data.rules;
  const save = (key: ScalarKey, value: unknown) => void update([set(key, value)]);
  const customsOf = (k: CustomDef['kind']) => Object.values(sheet.custom).filter((d) => d.kind === k);

  const setClasses = (classes: ClassLevel[]) => save('classes', classes);
  const patchClass = (i: number, patch: Partial<ClassLevel>) => setClasses(sheet.classes.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const background = data.backgrounds.find((b) => b.key === sheet.backgroundRef);
  const bgOptions: Ability[] = background?.abilityOptions ?? ABILITY_KEYS.slice();

  const saveCustom = async (d: CustomDef) => {
    const changes: SheetChange[] = [setIn('custom', d.id, d)];
    if (d.kind === 'species') changes.push(set('speciesRef', customRef(d.id)));
    if (d.kind === 'background') changes.push(set('backgroundRef', customRef(d.id)));
    if (d.kind === 'class') changes.push(set('classes', [...sheet.classes, { classRef: customRef(d.id), level: 1, subclassRef: null }]));
    await update(changes);
    setEditing(null);
  };

  return (
    <div className="max-w-3xl space-y-3">
      <PageHeader title="Edit character" subtitle={sheet.name} actions={<Link className="btn btn-primary" to="../sheet">Done</Link>} />

      <Block title="Basics">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Name" value={sheet.name} onSave={(v) => save('name', v.trim() || 'Unnamed hero')} />
          <TextField label="Player" value={sheet.player} onSave={(v) => save('player', v)} />
          <TextField label="Alignment" value={sheet.alignment} onSave={(v) => save('alignment', v)} />
          <TextField label="Experience points" inputMode="numeric" value={sheet.xp === null ? '' : String(sheet.xp)} onSave={(v) => save('xp', numOrNull(v))} />
        </div>
      </Block>

      <Block title="Species">
        <select className="field" aria-label="Species" value={sheet.speciesRef ?? ''} onChange={(e) => save('speciesRef', e.target.value || null)}>
          <option value="">None</option>
          {data.species.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
          {customsOf('species').map((s) => <option key={s.id} value={customRef(s.id)}>{s.name} (user-created)</option>)}
        </select>
        <TextField label="Species choices / notes (e.g. lineage, ancestry)" value={sheet.speciesNote} onSave={(v) => save('speciesNote', v)} />
        <button className="btn" onClick={() => setEditing(emptyCustom('species'))}>+ Create your own species</button>
      </Block>

      <Block title="Background">
        <select className="field" aria-label="Background" value={sheet.backgroundRef ?? ''} onChange={(e) => save('backgroundRef', e.target.value || null)}>
          <option value="">None</option>
          {data.backgrounds.map((b) => <option key={b.key} value={b.key}>{b.name}</option>)}
          {customsOf('background').map((b) => <option key={b.id} value={customRef(b.id)}>{b.name} (user-created)</option>)}
        </select>
        <fieldset>
          <legend className="label">Background ability increases (SRD: +2/+1 or +1/+1/+1 among the listed abilities, max {R.backgroundAsiMax})</legend>
          <div className="grid grid-cols-3 gap-2">
            {bgOptions.map((a) => (
              <label key={a} className="text-sm"><span className="block">{abilityName(a)}</span>
                <select className="field" value={sheet.backgroundAsi[a] ?? 0} onChange={(e) => save('backgroundAsi', { ...sheet.backgroundAsi, [a]: Number(e.target.value) || undefined })}>
                  {[0, 1, 2].map((n) => <option key={n} value={n}>+{n}</option>)}
                </select>
              </label>
            ))}
          </div>
        </fieldset>
        <button className="btn" onClick={() => setEditing(emptyCustom('background'))}>+ Create your own background</button>
      </Block>

      <Block title="Classes">
        {sheet.classes.map((cl, i) => {
          const info = data.classes.find((x) => x.key === cl.classRef);
          const subs = [...(info?.subclasses.map((s) => ({ key: s.key, name: s.name })) ?? []),
            ...customsOf('subclass').map((s) => ({ key: customRef(s.id), name: `${s.name} (user-created)` }))];
          return (
            <div key={i} className="rounded-xl border border-rule p-2">
              <div className="flex flex-wrap items-end gap-2">
                <p className="flex-1 font-semibold">{c.classes[i]?.name ?? 'Class'}</p>
                <label className="w-24"><span className="label">Level</span>
                  <select className="field" value={cl.level} onChange={(e) => patchClass(i, { level: Number(e.target.value) })}>
                    {Array.from({ length: 20 }, (_, n) => n + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
                <button className="btn btn-ghost text-bad" onClick={() => { if (confirm('Remove this class?')) setClasses(sheet.classes.filter((_, j) => j !== i)); }}>Remove</button>
              </div>
              <label className="mt-2 block"><span className="label">Subclass{info?.subclassLevel ? ` (from level ${info.subclassLevel})` : ''}</span>
                <select className="field" value={cl.subclassRef ?? ''} onChange={(e) => patchClass(i, { subclassRef: e.target.value || null })}>
                  <option value="">None</option>
                  {subs.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
                </select>
              </label>
              {sheet.hpMode === 'rolled' && cl.level > (i === 0 ? 1 : 0) && (
                <fieldset className="mt-2"><legend className="label">Hit points rolled per level (blank = fixed value)</legend>
                  <div className="flex flex-wrap gap-1">
                    {Array.from({ length: cl.level - (i === 0 ? 1 : 0) }, (_, k) => (
                      <input key={k} className="field w-16 text-center" inputMode="numeric" aria-label={`HP roll ${k + 1}`}
                        defaultValue={cl.hpRolls?.[k] ?? ''}
                        onBlur={(e) => { const rolls = [...(cl.hpRolls ?? [])]; rolls[k] = numOrNull(e.target.value); patchClass(i, { hpRolls: rolls }); }} />
                    ))}
                  </div>
                </fieldset>
              )}
            </div>
          );
        })}
        <div className="flex flex-wrap gap-2">
          <select className="field max-w-xs" aria-label="Add a class" value="" onChange={(e) => { if (e.target.value) setClasses([...sheet.classes, { classRef: e.target.value, level: 1, subclassRef: null }]); }}>
            <option value="">+ Add a class (multiclass)…</option>
            {data.classes.filter((x) => !sheet.classes.some((y) => y.classRef === x.key)).map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}
            {customsOf('class').filter((x) => !sheet.classes.some((y) => y.classRef === customRef(x.id))).map((x) => <option key={x.id} value={customRef(x.id)}>{x.name} (user-created)</option>)}
          </select>
          <button className="btn" onClick={() => setEditing(emptyCustom('class'))}>+ Create your own class</button>
          <button className="btn" onClick={() => setEditing(emptyCustom('subclass'))}>+ Create your own subclass</button>
        </div>
        <div role="radiogroup" aria-label="Hit point method" className="grid grid-cols-2 gap-2">
          <button role="radio" aria-checked={sheet.hpMode === 'fixed'} className={`btn ${sheet.hpMode === 'fixed' ? 'btn-primary' : ''}`} onClick={() => save('hpMode', 'fixed')}>Fixed HP per level</button>
          <button role="radio" aria-checked={sheet.hpMode === 'rolled'} className={`btn ${sheet.hpMode === 'rolled' ? 'btn-primary' : ''}`} onClick={() => save('hpMode', 'rolled')}>Enter rolled HP</button>
        </div>
      </Block>

      <Block title="Base ability scores">
        <p className="text-sm text-ink-soft">Before background and feat increases. Final scores appear on the sheet.</p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {ABILITY_KEYS.map((a) => (
            <TextField key={a} label={abilityName(a)} inputMode="numeric" value={String(sheet.abilityBase[a])}
              onSave={(v) => { const n = numOrNull(v); if (n !== null) save('abilityBase', { ...sheet.abilityBase, [a]: Math.max(1, Math.min(30, Math.round(n))) }); }} />
          ))}
        </div>
      </Block>

      <Block title="Proficiencies and languages">
        <TextField label="Languages (comma separated)" value={sheet.languages.join(', ')} onSave={(v) => save('languages', v.split(',').map((s) => s.trim()).filter(Boolean))} />
        <p className="text-xs text-ink-soft">SRD languages: {[...R.languages.standard, ...R.languages.rare].join(', ')}</p>
        <TextField label="Tools (comma separated)" value={sheet.tools.join(', ')} onSave={(v) => save('tools', v.split(',').map((s) => s.trim()).filter(Boolean))} />
        <TextField label="Other armor/weapon training (e.g. from multiclassing)" value={sheet.otherProficiencies} onSave={(v) => save('otherProficiencies', v)} />
      </Block>

      <Block title="Carrying capacity">
        <TextField label="Capacity in lb (enter from your rules reference)" inputMode="numeric" value={sheet.carryingCapacity === null ? '' : String(sheet.carryingCapacity)}
          onSave={(v) => save('carryingCapacity', numOrNull(v))} />
      </Block>

      <Block title="Notes">
        <TextField multiline label="Personality" value={sheet.notes.personality} onSave={(v) => save('notes.personality', v)} />
        <TextField multiline label="Appearance" value={sheet.notes.appearance} onSave={(v) => save('notes.appearance', v)} />
        <TextField multiline label="Backstory" value={sheet.notes.backstory} onSave={(v) => save('notes.backstory', v)} />
        <TextField multiline label="Other notes" value={sheet.notes.notes} onSave={(v) => save('notes.notes', v)} />
      </Block>

      {editing && <CustomEntryEditor initial={editing} onClose={() => setEditing(null)} onSave={saveCustom} />}
    </div>
  );
}
