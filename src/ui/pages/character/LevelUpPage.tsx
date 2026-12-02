import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { customRef } from '@/model/custom';
import { set, type ClassLevel } from '@/model/sheet';
import { previewLevelUp } from '@/rules/levelUp';
import { Markdown } from '@/ui/components/Markdown';
import { PageHeader } from '@/ui/components/PageHeader';
import { useChar } from '@/ui/hooks/CharacterContext';

export default function LevelUpPage() {
  const { sheet, data, computed: c, update } = useChar();
  const navigate = useNavigate();
  const [classRef, setClassRef] = useState<string>(sheet.classes[0]?.classRef ?? data.classes[0]!.key);
  const [roll, setRoll] = useState('');
  const [subclass, setSubclass] = useState('');
  const p = previewLevelUp(sheet, data, classRef, c.abilities.con.score.value);
  const idx = sheet.classes.findIndex((x) => x.classRef === classRef);
  const isCustom = classRef.startsWith('custom:');
  const info = data.classes.find((x) => x.key === classRef);
  const customSubs = Object.values(sheet.custom).filter((d) => d.kind === 'subclass');
  const totalLevel = c.level;
  const rolled = sheet.hpMode === 'rolled';
  const rollN = Number.parseInt(roll, 10);

  const apply = async () => {
    let classes: ClassLevel[];
    if (idx >= 0) {
      classes = sheet.classes.map((x, i) => {
        if (i !== idx) return x;
        const next: ClassLevel = { ...x, level: x.level + 1 };
        if (subclass) next.subclassRef = subclass;
        if (rolled && Number.isFinite(rollN)) {
          // Index scheme matches compute(): first class skips its level 1; later classes store every level.
          const at = i === 0 ? next.level - 2 : next.level - 1;
          const rolls = [...(x.hpRolls ?? [])];
          rolls[at] = rollN;
          next.hpRolls = rolls;
        }
        return next;
      });
    } else {
      classes = [...sheet.classes, { classRef, level: 1, subclassRef: null, ...(rolled && Number.isFinite(rollN) ? { hpRolls: [rollN] } : {}) }];
    }
    await update([set('classes', classes)]);
    navigate('../sheet');
  };

  if (totalLevel >= 20) {
    return <div><PageHeader title="Level up" subtitle={sheet.name} /><p className="card p-4">This character is at level 20.</p></div>;
  }

  return (
    <div className="max-w-2xl space-y-3">
      <PageHeader title="Level up" subtitle={`${sheet.name}: level ${totalLevel} → ${totalLevel + 1}`} />

      <label className="block"><span className="label">Class to advance</span>
        <select className="field" value={classRef} onChange={(e) => { setClassRef(e.target.value); setSubclass(''); }}>
          {sheet.classes.map((x, i) => <option key={x.classRef} value={x.classRef}>{c.classes[i]?.name} {x.level} → {x.level + 1}</option>)}
          <optgroup label="Multiclass into">
            {data.classes.filter((x) => !sheet.classes.some((y) => y.classRef === x.key)).map((x) => <option key={x.key} value={x.key}>{x.name} 1</option>)}
            {Object.values(sheet.custom).filter((d) => d.kind === 'class' && !sheet.classes.some((y) => y.classRef === customRef(d.id))).map((d) => <option key={d.id} value={customRef(d.id)}>{d.name} 1 (user-created)</option>)}
          </optgroup>
        </select>
      </label>
      {idx < 0 && <p className="text-sm text-ink-soft">Multiclassing has prerequisites and proficiency rules: check your class’s “As a Multiclass Character” text, then add any extra training on the Edit page.</p>}

      <section className="card space-y-2 p-3" aria-labelledby="hp-h">
        <h2 id="hp-h" className="font-display text-lg font-semibold">Hit points</h2>
        {isCustom ? <p className="text-sm">User-created class: HP per level comes from its definition.</p> : (
          <p>Fixed value: <strong>{p.hpFixed ?? '—'}</strong> {p.hpFixed !== null && <span className="text-sm text-ink-soft">(class fixed value + Con modifier {p.conMod >= 0 ? '+' : ''}{p.conMod}, minimum 1)</span>}</p>
        )}
        {rolled ? (
          <label className="block"><span className="label">Your d{p.hitDie ?? '?'} roll (before Con)</span>
            <input className="field w-28 text-center text-xl" inputMode="numeric" value={roll} onChange={(e) => setRoll(e.target.value.replace(/\D/g, ''))} />
          </label>
        ) : <p className="text-sm text-ink-soft">This character uses fixed HP. Switch to rolled HP on the Edit page.</p>}
        <p className="text-sm">Hit Point Dice: +1 d{p.hitDie ?? '?'}</p>
      </section>

      <section className="card space-y-2 p-3" aria-labelledby="ch-h">
        <h2 id="ch-h" className="font-display text-lg font-semibold">What changes</h2>
        {p.profBonus.from !== p.profBonus.to && <p>Proficiency Bonus: +{p.profBonus.from} → <strong>+{p.profBonus.to}</strong></p>}
        {p.columns.map((col) => <p key={col.label}>{col.label}: {col.from ?? '—'} → <strong>{col.to ?? '—'}</strong></p>)}
        {p.slots && p.slots.to.some((n, i) => n !== (p.slots!.from[i] ?? 0)) && (
          <p>Spell slots: {p.slots.to.map((n, i) => (n ? `L${i + 1}: ${n}` : null)).filter(Boolean).join(' · ')}</p>
        )}
        {p.pact?.to && <p>Pact Magic: {p.pact.to.count} slot(s) of level {p.pact.to.slotLevel}</p>}
        {[...p.features, ...p.subclassFeatures].length === 0 && !isCustom && <p className="text-ink-soft">No new features listed at this level.</p>}
        {isCustom && <p className="text-ink-soft">Add new features for your user-created class on the Features page.</p>}
        {[...p.features, ...p.subclassFeatures].map((f) => (
          <details key={f.key} className="rounded-lg border border-rule p-2">
            <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">{f.name}</summary>
            <Markdown text={f.desc} className="prose-srd" />
          </details>
        ))}
        {[...p.features].some((f) => /Ability Score Improvement/.test(f.name)) && (
          <p className="text-sm">Record your feat (such as Ability Score Improvement) on the <Link className="underline" to="../features">Features</Link> page after levelling up.</p>
        )}
      </section>

      {(p.choosesSubclass || (idx >= 0 && info && !sheet.classes[idx]?.subclassRef && (info.subclassLevel ?? 99) <= p.toClassLevel)) && (
        <label className="card block p-3"><span className="label">Choose a subclass</span>
          <select className="field" value={subclass} onChange={(e) => setSubclass(e.target.value)}>
            <option value="">Later</option>
            {info?.subclasses.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
            {customSubs.map((s) => <option key={s.id} value={customRef(s.id)}>{s.name} (user-created)</option>)}
          </select>
        </label>
      )}

      <div className="flex gap-2">
        <Link className="btn" to="../sheet">Cancel</Link>
        <button className="btn btn-primary flex-1" onClick={apply} disabled={rolled && !Number.isFinite(rollN)}>Level up to {totalLevel + 1}</button>
      </div>
    </div>
  );
}
