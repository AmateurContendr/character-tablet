import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Ability } from '@/data/srd';
import { ABILITY_KEYS } from '@/data/srd';
import { customRef, type CustomDef, type CustomKind } from '@/model/custom';
import { newId } from '@/model/clock';
import { set, setIn, type SheetChange } from '@/model/sheet';
import { abilityModifier } from '@/rules/compute';
import { signed } from '@/rules/stat';
import { CustomEntryEditor, abilityName, emptyCustom } from '@/ui/components/CustomEntryEditor';
import { Markdown } from '@/ui/components/Markdown';
import { PageHeader } from '@/ui/components/PageHeader';
import { useCore, useService } from '@/ui/hooks/data';
import { requestPersistenceQuietly } from '@/ui/components/Durability';

const STEPS = ['Species', 'Background', 'Class', 'Abilities', 'Finish'] as const;

function Choice({ selected, onSelect, title, subtitle, children, custom }: {
  selected: boolean; onSelect: () => void; title: string; subtitle?: ReactNode; children?: ReactNode; custom?: boolean;
}) {
  return (
    <div className={`card overflow-hidden ${selected ? 'outline outline-2 outline-accent' : ''}`}>
      <button type="button" role="radio" aria-checked={selected} onClick={onSelect} className="flex w-full items-center gap-3 px-3 py-2 text-left min-h-[52px]">
        <span aria-hidden className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 ${selected ? 'border-accent bg-accent text-accent-ink' : 'border-rule'}`}>{selected ? '✓' : ''}</span>
        <span className="flex-1">
          <span className="block font-semibold">{title} {custom && <span className="tag-custom ml-1">User-created</span>}</span>
          {subtitle && <span className="block text-sm text-ink-soft">{subtitle}</span>}
        </span>
      </button>
      {selected && children && <div className="border-t border-rule px-3 py-2">{children}</div>}
    </div>
  );
}

export default function CreatePage() {
  const core = useCore();
  const svc = useService();
  const navigate = useNavigate();
  const R = core.rules;

  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [customs, setCustoms] = useState<Record<string, CustomDef>>({});
  const [editing, setEditing] = useState<CustomDef | null>(null);

  const [speciesRef, setSpeciesRef] = useState<string | null>(null);
  const [backgroundRef, setBackgroundRef] = useState<string | null>(null);
  const [asiMode, setAsiMode] = useState<'2-1' | '1-1-1'>('2-1');
  const [asiPlus2, setAsiPlus2] = useState<Ability | null>(null);
  const [asiPlus1, setAsiPlus1] = useState<Ability | null>(null);
  const [customAsi, setCustomAsi] = useState<Ability[]>([]);
  const [originFeat, setOriginFeat] = useState<string | null>(null);
  const [featAbility, setFeatAbility] = useState<Ability | null>(null);

  const [classRef, setClassRef] = useState<string | null>(null);
  const [level, setLevel] = useState(1);
  const [subclassRef, setSubclassRef] = useState<string | null>(null);
  const [skills, setSkills] = useState<string[]>([]);

  const [method, setMethod] = useState<'standard' | 'pointbuy' | 'manual'>('standard');
  const [assigned, setAssigned] = useState<Partial<Record<Ability, number>>>({});
  const [manual, setManual] = useState<Record<Ability, number>>({ str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 });
  const [points, setPoints] = useState<Record<Ability, number>>({ str: 8, dex: 8, con: 8, int: 8, wis: 8, cha: 8 });
  const [languages, setLanguages] = useState<string[]>(['Common']);

  const background = core.backgrounds.find((b) => b.key === backgroundRef);
  const cls = core.classes.find((c) => c.key === classRef);
  const customList = (k: CustomKind) => Object.values(customs).filter((c) => c.kind === k);
  const bgAbilities: Ability[] = background?.abilityOptions ?? customAsi;

  // SRD › Step 3 › Adjust Ability Scores: "+2 to one and +1 to a different one, or +1 to all three; not above 20".
  const backgroundAsi: Partial<Record<Ability, number>> = {};
  {
    const out = backgroundAsi;
    if (asiMode === '1-1-1') for (const a of bgAbilities) out[a] = 1;
    else {
      if (asiPlus2 && bgAbilities.includes(asiPlus2)) out[asiPlus2] = 2;
      if (asiPlus1 && asiPlus1 !== asiPlus2 && bgAbilities.includes(asiPlus1)) out[asiPlus1] = 1;
    }
  }

  const base: Record<Ability, number> = method === 'manual' ? manual : method === 'pointbuy' ? points
    : Object.fromEntries(ABILITY_KEYS.map((a) => [a, assigned[a] ?? 8])) as Record<Ability, number>;
  const finalScore = (a: Ability) => Math.min(R.backgroundAsiMax, base[a] + (backgroundAsi[a] ?? 0));
  const pointsSpent = ABILITY_KEYS.reduce((n, a) => n + (R.pointBuy.costs[points[a]] ?? 0), 0);
  const pbScores = Object.keys(R.pointBuy.costs).map(Number).sort((a, b) => a - b);

  const skillChoice = cls?.skillChoice;
  const skillOptions = skillChoice ? (skillChoice.options === 'any' ? R.skills.map((s) => s.key) : skillChoice.options) : [];

  const originFeats = core.feats.filter((f) => f.type === 'Origin');
  const effectiveFeat = background?.featKey ?? originFeat;
  const featInfo = core.feats.find((f) => f.key === effectiveFeat);
  const featNeedsAbility = featInfo ? /is your spellcasting ability for this feat/.test(featInfo.benefits.join(' ')) : false;

  const stepValid = [
    !!speciesRef,
    !!backgroundRef && (asiMode === '1-1-1' ? bgAbilities.length === 3 : !!asiPlus2 && !!asiPlus1 && asiPlus1 !== asiPlus2),
    !!classRef,
    method !== 'standard' || ABILITY_KEYS.every((a) => assigned[a] !== undefined),
    true,
  ];

  const create = async () => {
    const changes: SheetChange[] = [
      set('name', name.trim() || 'Unnamed hero'),
      set('speciesRef', speciesRef),
      set('backgroundRef', backgroundRef),
      set('backgroundAsi', backgroundAsi),
      set('abilityBase', base),
      set('abilityMethod', method),
      set('classes', classRef ? [{ classRef, level, subclassRef: subclassRef ?? null }] : []),
      set('languages', languages),
    ];
    if (background?.toolProficiency) changes.push(set('tools', [background.toolProficiency]));
    for (const s of skills) changes.push(setIn('skills', s, 'proficient'));
    for (const c of Object.values(customs)) changes.push(setIn('custom', c.id, c));
    if (effectiveFeat) {
      const id = newId();
      const note = background?.featName.match(/\((.+)\)/)?.[1];
      changes.push(setIn('feats', id, { id, ref: effectiveFeat, source: 'background', level: 1, ...(note ? { note } : {}), ...(featAbility ? { ability: featAbility } : {}) }));
    }
    const id = await svc.create(changes);
    void requestPersistenceQuietly();
    navigate(`/c/${id}/sheet`, { replace: true });
  };

  const startCustom = (kind: CustomKind) => setEditing(emptyCustom(kind));
  const saveCustom = (d: CustomDef) => {
    setCustoms((c) => ({ ...c, [d.id]: d }));
    const ref = customRef(d.id);
    if (d.kind === 'species') setSpeciesRef(ref);
    if (d.kind === 'background') { setBackgroundRef(ref); }
    if (d.kind === 'class') { setClassRef(ref); setSkills([]); setSubclassRef(null); }
    if (d.kind === 'subclass') setSubclassRef(ref);
    if (d.kind === 'feat') setOriginFeat(ref);
    setEditing(null);
  };

  const customButton = (kind: CustomKind, label: string) => (
    <button type="button" className="btn w-full justify-start border-dashed" onClick={() => startCustom(kind)}>+ {label}</button>
  );

  return (
    <div className="max-w-2xl">
      <PageHeader title="New character" subtitle={`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`} />
      <ol className="mb-4 flex gap-1" aria-label="Progress">
        {STEPS.map((s, i) => (
          <li key={s} className={`h-1.5 flex-1 rounded-full ${i <= step ? 'bg-accent' : 'bg-rule/50'}`} aria-label={`${s}${i < step ? ' (done)' : i === step ? ' (current)' : ''}`} />
        ))}
      </ol>

      {step === 0 && (
        <section className="space-y-3" aria-labelledby="sp-h">
          <label className="block"><span className="label">Character name</span>
            <input className="field text-lg" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" autoFocus />
          </label>
          <h2 id="sp-h" className="font-display text-lg">Species</h2>
          <div role="radiogroup" aria-labelledby="sp-h" className="space-y-2">
            {core.species.map((s) => (
              <Choice key={s.key} selected={speciesRef === s.key} onSelect={() => setSpeciesRef(s.key)} title={s.name} subtitle={`Speed ${s.speed} ft · ${s.size}`}>
                <ul className="space-y-2 text-sm">{s.traits.map((t) => <li key={t.name}><strong>{t.name}.</strong> <Markdown text={t.desc} className="inline" /></li>)}</ul>
              </Choice>
            ))}
            {customList('species').map((c) => (
              <Choice key={c.id} custom selected={speciesRef === customRef(c.id)} onSelect={() => setSpeciesRef(customRef(c.id))} title={c.name} subtitle={c.speed ? `Speed ${c.speed} ft` : undefined} />
            ))}
            {customButton('species', 'Create your own species')}
          </div>
        </section>
      )}

      {step === 1 && (
        <section className="space-y-3" aria-labelledby="bg-h">
          <h2 id="bg-h" className="font-display text-lg">Background</h2>
          <div role="radiogroup" aria-labelledby="bg-h" className="space-y-2">
            {core.backgrounds.map((b) => (
              <Choice key={b.key} selected={backgroundRef === b.key} onSelect={() => { setBackgroundRef(b.key); setAsiPlus1(null); setAsiPlus2(null); }}
                title={b.name} subtitle={`${b.abilityOptions.map(abilityName).join(', ')} · Feat: ${b.featName}`}>
                <p className="text-sm"><strong>Skills:</strong> {b.skillProficiencies.map((k) => R.skills.find((s) => s.key === k)?.name).join(', ')} · <strong>Tool:</strong> {b.toolProficiency}</p>
                <p className="text-sm"><strong>Equipment:</strong> <Markdown text={b.equipment} className="inline" /></p>
              </Choice>
            ))}
            {customList('background').map((c) => (
              <Choice key={c.id} custom selected={backgroundRef === customRef(c.id)} onSelect={() => setBackgroundRef(customRef(c.id))} title={c.name} />
            ))}
            {customButton('background', 'Create your own background')}
          </div>

          {backgroundRef && (
            <div className="card space-y-3 p-3">
              <h3 className="font-display font-semibold">Ability score increases</h3>
              {!background && (
                <fieldset><legend className="label">Pick the three abilities your background lists</legend>
                  <div className="flex flex-wrap gap-1">
                    {ABILITY_KEYS.map((a) => (
                      <label key={a} className="chip min-h-[44px]"><input type="checkbox" checked={customAsi.includes(a)} disabled={!customAsi.includes(a) && customAsi.length >= 3}
                        onChange={(e) => setCustomAsi((x) => (e.target.checked ? [...x, a] : x.filter((y) => y !== a)))} /> {abilityName(a)}</label>
                    ))}
                  </div>
                </fieldset>
              )}
              <div role="radiogroup" aria-label="Increase pattern" className="grid grid-cols-2 gap-2">
                <button role="radio" aria-checked={asiMode === '2-1'} className={`btn ${asiMode === '2-1' ? 'btn-primary' : ''}`} onClick={() => setAsiMode('2-1')}>+2 and +1</button>
                <button role="radio" aria-checked={asiMode === '1-1-1'} className={`btn ${asiMode === '1-1-1' ? 'btn-primary' : ''}`} onClick={() => setAsiMode('1-1-1')}>+1 to all three</button>
              </div>
              {asiMode === '2-1' && (
                <div className="grid grid-cols-2 gap-2">
                  {([['+2', asiPlus2, setAsiPlus2], ['+1', asiPlus1, setAsiPlus1]] as const).map(([lbl, val, setter]) => (
                    <label key={lbl}><span className="label">{lbl} to</span>
                      <select className="field" value={val ?? ''} onChange={(e) => setter((e.target.value || null) as Ability | null)}>
                        <option value="">Choose…</option>
                        {bgAbilities.map((a) => <option key={a} value={a}>{abilityName(a)}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
              )}
              <div>
                <h3 className="font-display font-semibold">Origin feat</h3>
                {background ? (
                  <p>{background.featName}</p>
                ) : (
                  <select className="field" value={originFeat ?? ''} onChange={(e) => setOriginFeat(e.target.value || null)} aria-label="Origin feat">
                    <option value="">None</option>
                    {originFeats.map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}
                    {customList('feat').map((f) => <option key={f.id} value={customRef(f.id)}>{f.name} (user-created)</option>)}
                  </select>
                )}
                {!background && <button className="btn mt-2" onClick={() => startCustom('feat')}>+ Create your own feat</button>}
                {featNeedsAbility && (
                  <label className="mt-2 block"><span className="label">Spellcasting ability for this feat</span>
                    <select className="field" value={featAbility ?? ''} onChange={(e) => setFeatAbility((e.target.value || null) as Ability | null)}>
                      <option value="">Choose…</option>
                      {(['int', 'wis', 'cha'] as Ability[]).map((a) => <option key={a} value={a}>{abilityName(a)}</option>)}
                    </select>
                  </label>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {step === 2 && (
        <section className="space-y-3" aria-labelledby="cl-h">
          <h2 id="cl-h" className="font-display text-lg">Class</h2>
          <div role="radiogroup" aria-labelledby="cl-h" className="space-y-2">
            {core.classes.map((c) => (
              <Choice key={c.key} selected={classRef === c.key} onSelect={() => { setClassRef(c.key); setSkills([]); setSubclassRef(null); }}
                title={c.name} subtitle={`Hit die d${c.hitDie} · Primary: ${c.primaryAbilities.map(abilityName).join(' / ')}`}>
                <p className="text-sm"><strong>Saves:</strong> {c.savingThrows.map(abilityName).join(', ')} · <strong>Armor:</strong> {c.armorTraining} · <strong>Weapons:</strong> {c.weaponProficiencies}</p>
              </Choice>
            ))}
            {customList('class').map((c) => (
              <Choice key={c.id} custom selected={classRef === customRef(c.id)} onSelect={() => setClassRef(customRef(c.id))} title={c.name} subtitle={c.hitDie ? `Hit die d${c.hitDie}` : undefined} />
            ))}
            {customButton('class', 'Create your own class')}
          </div>

          {classRef && (
            <div className="card space-y-3 p-3">
              <label className="block"><span className="label">Level</span>
                <div className="flex items-center gap-2">
                  <button className="btn" aria-label="Lower level" onClick={() => setLevel((l) => Math.max(1, l - 1))}>−</button>
                  <output className="font-display w-12 text-center text-2xl font-bold" aria-live="polite">{level}</output>
                  <button className="btn" aria-label="Raise level" onClick={() => setLevel((l) => Math.min(20, l + 1))}>+</button>
                </div>
              </label>
              {(cls ? level >= (cls.subclassLevel ?? 99) : level >= 3) && (
                <fieldset><legend className="label">Subclass</legend>
                  <div className="space-y-2">
                    {cls?.subclasses.map((s) => (
                      <Choice key={s.key} selected={subclassRef === s.key} onSelect={() => setSubclassRef(s.key)} title={s.name} />
                    ))}
                    {customList('subclass').map((s) => (
                      <Choice key={s.id} custom selected={subclassRef === customRef(s.id)} onSelect={() => setSubclassRef(customRef(s.id))} title={s.name} />
                    ))}
                    {customButton('subclass', 'Create your own subclass')}
                  </div>
                </fieldset>
              )}
              {skillChoice && (
                <fieldset>
                  <legend className="label">Skills: choose {skillChoice.count} ({skills.length} chosen)</legend>
                  <div className="flex flex-wrap gap-1">
                    {skillOptions.map((k) => {
                      const fromBg = background?.skillProficiencies.includes(k);
                      const on = skills.includes(k);
                      return (
                        <button key={k} type="button" aria-pressed={on} disabled={fromBg || (!on && skills.length >= skillChoice.count)}
                          className={`chip min-h-[44px] ${on ? 'bg-accent text-accent-ink border-accent' : ''} ${fromBg ? 'opacity-60' : ''}`}
                          onClick={() => setSkills((s) => (on ? s.filter((x) => x !== k) : [...s, k]))}>
                          {R.skills.find((s) => s.key === k)?.name}{fromBg ? ' (background)' : ''}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              )}
              {!cls && <p className="text-sm text-ink-soft">Pick skill proficiencies on the sheet after creation.</p>}
            </div>
          )}
        </section>
      )}

      {step === 3 && (
        <section className="space-y-3" aria-labelledby="ab-h">
          <h2 id="ab-h" className="font-display text-lg">Ability scores</h2>
          <div role="radiogroup" aria-label="Method" className="grid grid-cols-3 gap-2">
            {([['standard', 'Standard array'], ['pointbuy', 'Point cost'], ['manual', 'Enter scores']] as const).map(([m, l]) => (
              <button key={m} role="radio" aria-checked={method === m} className={`btn text-sm ${method === m ? 'btn-primary' : ''}`} onClick={() => setMethod(m)}>{l}</button>
            ))}
          </div>
          {method === 'standard' && <p className="text-sm text-ink-soft">Assign each of {R.standardArray.join(', ')} once.</p>}
          {method === 'pointbuy' && <p className="text-sm" aria-live="polite">Points spent: <strong className={pointsSpent > R.pointBuy.budget ? 'text-bad' : ''}>{pointsSpent}</strong> / {R.pointBuy.budget}</p>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {ABILITY_KEYS.map((a) => {
              const used = Object.entries(assigned).filter(([k]) => k !== a).map(([, v]) => v);
              const fs = finalScore(a);
              return (
                <div key={a} className="card p-2">
                  <div className="flex items-baseline justify-between"><span className="font-semibold">{abilityName(a)}</span>
                    <span className="text-sm text-ink-soft">{backgroundAsi[a] ? `+${backgroundAsi[a]} bg` : ''}</span></div>
                  {method === 'standard' && (
                    <select className="field mt-1" aria-label={`${abilityName(a)} score`} value={assigned[a] ?? ''} onChange={(e) => setAssigned((x) => ({ ...x, [a]: e.target.value ? Number(e.target.value) : undefined }))}>
                      <option value="">—</option>
                      {R.standardArray.map((v, i) => {
                        const taken = used.filter((u) => u === v).length >= R.standardArray.filter((x) => x === v).length;
                        return <option key={i} value={v} disabled={taken}>{v}</option>;
                      })}
                    </select>
                  )}
                  {method === 'pointbuy' && (
                    <div className="mt-1 flex items-center gap-1">
                      <button className="btn px-2" aria-label={`Lower ${abilityName(a)}`} disabled={points[a] <= pbScores[0]!} onClick={() => setPoints((p) => ({ ...p, [a]: p[a] - 1 }))}>−</button>
                      <output className="flex-1 text-center text-xl font-bold">{points[a]}</output>
                      <button className="btn px-2" aria-label={`Raise ${abilityName(a)}`} disabled={points[a] >= pbScores[pbScores.length - 1]!} onClick={() => setPoints((p) => ({ ...p, [a]: p[a] + 1 }))}>+</button>
                    </div>
                  )}
                  {method === 'manual' && (
                    <input className="field mt-1 text-center text-xl" inputMode="numeric" aria-label={`${abilityName(a)} score`} value={manual[a]} onChange={(e) => setManual((m) => ({ ...m, [a]: Math.max(1, Math.min(30, Number.parseInt(e.target.value, 10) || 1)) }))} />
                  )}
                  <p className="mt-1 text-center text-sm">Final <strong>{fs}</strong> ({signed(abilityModifier(fs, R))})</p>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {step === 4 && (
        <section className="space-y-3" aria-labelledby="fin-h">
          <h2 id="fin-h" className="font-display text-lg">Languages</h2>
          <p className="text-sm text-ink-soft">Every character knows Common plus two more (SRD: Choose Languages).</p>
          <div className="flex flex-wrap gap-1">
            {[...R.languages.standard, ...R.languages.rare].map((l) => {
              const on = languages.includes(l);
              return (
                <button key={l} type="button" aria-pressed={on} className={`chip min-h-[44px] ${on ? 'bg-accent text-accent-ink border-accent' : ''}`}
                  onClick={() => setLanguages((x) => (on ? x.filter((y) => y !== l) : [...x, l]))}>{l}</button>
              );
            })}
          </div>
          <div className="card p-3">
            <h3 className="font-display font-semibold">Summary</h3>
            <p><strong>{name || 'Unnamed hero'}</strong></p>
            <p>{[core.species.find((s) => s.key === speciesRef)?.name ?? customs[speciesRef?.slice(7) ?? '']?.name, background?.name ?? customs[backgroundRef?.slice(7) ?? '']?.name].filter(Boolean).join(' · ')}</p>
            <p>{cls?.name ?? customs[classRef?.slice(7) ?? '']?.name} {level}</p>
            <p className="mt-1 text-sm">{ABILITY_KEYS.map((a) => `${a.toUpperCase()} ${finalScore(a)}`).join(' · ')}</p>
          </div>
        </section>
      )}

      <div className="sticky bottom-16 z-10 mt-4 flex gap-2 bg-paper/90 py-2 backdrop-blur md:bottom-0">
        <button className="btn" onClick={() => (step === 0 ? navigate('/') : setStep(step - 1))}>{step === 0 ? 'Cancel' : 'Back'}</button>
        <div className="flex-1" />
        {step < STEPS.length - 1 ? (
          <button className="btn btn-primary" disabled={!stepValid[step]} onClick={() => setStep(step + 1)}>Next</button>
        ) : (
          <button className="btn btn-primary" onClick={create}>Create character</button>
        )}
      </div>

      {editing && <CustomEntryEditor initial={editing} onClose={() => setEditing(null)} onSave={saveCustom} />}
    </div>
  );
}
