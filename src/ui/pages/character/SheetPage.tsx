import { Link } from 'react-router-dom';
import type { Ability } from '@/data/srd';
import { ABILITY_KEYS } from '@/data/srd';
import { setIn, type ProfLevel } from '@/model/sheet';
import { signed } from '@/rules/stat';
import { abilityName } from '@/ui/components/CustomEntryEditor';
import { StatButton } from '@/ui/components/OverrideEditor';
import { PageHeader } from '@/ui/components/PageHeader';
import { useChar } from '@/ui/hooks/CharacterContext';

const NEXT_PROF: Record<ProfLevel, ProfLevel> = { none: 'proficient', proficient: 'expertise', expertise: 'none' };
const PROF_MARK: Record<ProfLevel, string> = { none: '○', proficient: '●', expertise: '◆' };
const PROF_LABEL: Record<ProfLevel, string> = { none: 'Not proficient', proficient: 'Proficient', expertise: 'Expertise' };

export function CharacterSubtitle() {
  const { computed: c } = useChar();
  const classes = c.classes.map((x) => `${x.name}${x.subclassName ? ` (${x.subclassName})` : ''} ${x.level}`).join(' / ');
  return <>{[c.speciesName, c.backgroundName, classes || 'No class'].filter(Boolean).join(' · ')}</>;
}

function Section({ title, children, id, actions }: { title: string; children: React.ReactNode; id: string; actions?: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="card p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 id={id} className="font-display text-lg font-semibold">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

export default function SheetPage() {
  const { sheet, computed: c, update } = useChar();
  const R = c;

  const cycleSkill = (key: string) => {
    const cur = sheet.skills[key] ?? 'none';
    void update([setIn('skills', key, NEXT_PROF[cur])]);
  };
  const toggleSave = (a: Ability) => {
    const explicit = sheet.saves[a];
    void update([setIn('saves', a, !(explicit ?? c.saves[a].proficient))]);
  };

  return (
    <div className="space-y-3">
      <PageHeader title={sheet.name} subtitle={<CharacterSubtitle />}
        actions={<Link className="btn" to="../edit">Edit details</Link>} />

      {c.warnings.length > 0 && (
        <div role="note" className="card border-l-4 border-l-warn p-3 text-sm">
          <ul className="list-disc pl-5">{c.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      )}

      <p className="text-sm text-ink-soft">Tap any number to see how it’s calculated or to override it. Overridden values are outlined.</p>

      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        <StatButton stat={c.ac} label="AC" format="plain" size="lg" />
        <StatButton stat={c.initiative} label="Initiative" size="lg" />
        <StatButton stat={c.speed} label="Speed" format="plain" sublabel="ft" />
        <StatButton stat={c.profBonus} label="Prof. bonus" />
        <StatButton stat={c.hpMax} label="HP max" format="plain" />
        <StatButton stat={c.passivePerception} label="Passive Perc." format="plain" />
      </div>
      {c.acNotes.length > 0 && <p className="text-sm text-ink-soft">AC: {c.acNotes.join(' · ')}</p>}

      <Section title="Abilities and saving throws" id="ab-h">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {ABILITY_KEYS.map((a) => {
            const ab = c.abilities[a];
            const sv = c.saves[a];
            return (
              <div key={a} className="flex flex-col gap-1 rounded-xl border border-rule p-1.5">
                <StatButton stat={ab.score} label={abilityName(a)} format="plain" sublabel={`mod ${signed(ab.mod)}`} />
                <div className="flex items-stretch gap-1">
                  <button type="button" onClick={() => toggleSave(a)} aria-pressed={sv.proficient}
                    aria-label={`${abilityName(a)} save proficiency: ${sv.proficient ? 'proficient' : 'not proficient'}. Tap to toggle.`}
                    className="min-h-[44px] w-11 shrink-0 rounded-lg border border-rule text-lg">{sv.proficient ? '●' : '○'}</button>
                  <StatButton stat={sv.stat} label={`${a.toUpperCase()} save`} size="sm" className="flex-1" />
                </div>
              </div>
            );
          })}
        </div>
      </Section>

      <Section title="Skills" id="sk-h">
        <p className="mb-2 text-xs text-ink-soft">Circle button cycles: ○ none → ● proficient → ◆ expertise.</p>
        <ul className="grid gap-1 sm:grid-cols-2">
          {Object.entries(R.skills).map(([key, s]) => (
            <li key={key} className="flex items-stretch gap-1">
              <button type="button" onClick={() => cycleSkill(key)} className="min-h-[44px] w-11 shrink-0 rounded-lg border border-rule text-lg"
                aria-label={`${s.name}: ${PROF_LABEL[s.prof]}. Tap to change.`}>{PROF_MARK[s.prof]}</button>
              <StatButtonRow name={s.name} ability={s.ability} stat={s.stat} notes={s.notes} />
            </li>
          ))}
        </ul>
      </Section>

      {c.spellcasting.length > 0 && (
        <Section title="Spellcasting" id="sc-h" actions={<Link to="../spells" className="btn btn-ghost">Spells →</Link>}>
          <div className="space-y-2">
            {c.spellcasting.map((s) => (
              <div key={s.id} className="grid grid-cols-[1fr_auto_auto] items-center gap-2">
                <div><p className="font-semibold">{s.label}</p><p className="text-sm text-ink-soft">{abilityName(s.ability)}</p></div>
                <StatButton stat={s.dc} label="Save DC" format="plain" size="sm" />
                <StatButton stat={s.attack} label="Attack" size="sm" />
              </div>
            ))}
          </div>
        </Section>
      )}

      <Section title="Weapons" id="wp-h" actions={<Link to="../gear" className="btn btn-ghost">Gear →</Link>}>
        {c.attacks.length === 0 ? <p className="text-ink-soft">No weapons in inventory.</p> : (
          <ul className="space-y-2">
            {c.attacks.map((a) => (
              <li key={a.id} className={`grid grid-cols-[1fr_auto_auto] items-center gap-2 ${a.equipped ? '' : 'opacity-75'}`}>
                <div className="min-w-0">
                  <p className="font-semibold">{a.name}{!a.equipped && <span className="ml-1 text-xs text-ink-soft">(not equipped)</span>}</p>
                  <p className="text-sm text-ink-soft">{a.damageDice} {a.damageType}{a.range ? ` · ${a.range} ft` : ''}{a.mastery ? ` · Mastery: ${a.mastery}` : ''}{!a.proficient ? ' · not proficient' : ''}</p>
                  {a.properties.length > 0 && <p className="text-xs text-ink-soft">{a.properties.join(', ')}</p>}
                </div>
                <StatButton stat={a.hit} label="To hit" size="sm" />
                <StatButton stat={a.damage} label="Dmg bonus" size="sm" />
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Proficiencies and languages" id="pr-h" actions={<Link to="../edit" className="btn btn-ghost">Edit</Link>}>
        <dl className="grid gap-1 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-3">
          <dt className="font-semibold">Armor</dt><dd>{c.proficiencies.armor.join(', ') || '—'}</dd>
          <dt className="font-semibold">Weapons</dt><dd>{c.proficiencies.weapons.join(', ') || '—'}</dd>
          <dt className="font-semibold">Tools</dt><dd>{c.proficiencies.tools.join(', ') || '—'}</dd>
          <dt className="font-semibold">Languages</dt><dd>{c.proficiencies.languages.join(', ') || '—'}</dd>
          {sheet.otherProficiencies && <><dt className="font-semibold">Other</dt><dd>{sheet.otherProficiencies}</dd></>}
        </dl>
      </Section>

      <Section title="Carrying" id="ca-h">
        <div className="flex items-center gap-3">
          <p>Carried: <strong>{Math.round(c.carried.weight * 100) / 100} lb</strong></p>
          {c.carried.capacity
            ? <StatButton stat={c.carried.capacity} label="Capacity" format="plain" size="sm" sublabel="lb" />
            : <p className="text-sm text-ink-soft">Set your carrying capacity on the Edit page (rule not in the SRD snapshot).</p>}
        </div>
      </Section>
    </div>
  );
}

function StatButtonRow({ name, ability, stat, notes }: { name: string; ability: Ability; stat: Parameters<typeof StatButton>[0]['stat']; notes: string[] }) {
  return (
    <StatButton stat={stat} label={`${name} (${ability.toUpperCase()})`} size="sm" className="flex-1 !flex-row !justify-between gap-2 px-3"
      sublabel={notes.length ? notes.join('; ') : undefined} />
  );
}
