import { ABILITY_KEYS } from '@/data/srd';
import { signed } from '@/rules/stat';
import { abilityName } from '@/ui/components/CustomEntryEditor';
import { resolveItem } from '@/rules/compute';
import { useChar } from '@/ui/hooks/CharacterContext';
import { CharacterSubtitle } from './SheetPage';

const Box = ({ label, value }: { label: string; value: string | number }) => (
  <div className="rounded border border-rule p-1 text-center">
    <div className="text-[0.65rem] font-bold uppercase tracking-wider">{label}</div>
    <div className="font-display text-xl font-bold">{value}</div>
  </div>
);

/** Static, ink-friendly layout. Overridden values print with an asterisk. */
export default function PrintPage() {
  const { sheet, data, computed: c } = useChar();
  const mark = (s: { override?: unknown }) => (s.override ? '*' : '');
  const items = Object.values(sheet.inventory).sort((a, b) => a.order - b.order);
  const spells = Object.values(sheet.spells).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  return (
    <article className="mx-auto max-w-4xl space-y-3 text-[0.95rem]">
      <div className="no-print flex gap-2">
        <button className="btn btn-primary" onClick={() => window.print()}>Print or save as PDF</button>
        <p className="self-center text-sm text-ink-soft">Values marked * are overridden.</p>
      </div>
      <header className="border-b-2 border-ink pb-1">
        <h1 className="font-display text-3xl font-bold">{sheet.name}</h1>
        <p><CharacterSubtitle /> · Level {c.level}{sheet.player ? ` · Player: ${sheet.player}` : ''}{sheet.alignment ? ` · ${sheet.alignment}` : ''}</p>
      </header>

      <div className="grid grid-cols-4 gap-1 sm:grid-cols-8">
        <Box label="AC" value={`${c.ac.value}${mark(c.ac)}`} />
        <Box label="Initiative" value={`${signed(c.initiative.value)}${mark(c.initiative)}`} />
        <Box label="Speed" value={`${c.speed.value}${mark(c.speed)}`} />
        <Box label="Prof." value={`${signed(c.profBonus.value)}${mark(c.profBonus)}`} />
        <Box label="HP max" value={`${c.hpMax.value}${mark(c.hpMax)}`} />
        <Box label="HP now" value={`${c.hp.current}${c.hp.temp ? ` +${c.hp.temp}` : ''}`} />
        <Box label="Hit dice" value={c.hitDice.map((h) => `${h.total - h.used}d${h.die}`).join(' ') || '—'} />
        <Box label="Passive Perc." value={`${c.passivePerception.value}${mark(c.passivePerception)}`} />
      </div>

      <div className="grid gap-3 sm:grid-cols-[14rem_1fr]">
        <section>
          <h2 className="font-display font-semibold">Abilities</h2>
          <table className="w-full text-sm"><thead><tr><th className="text-left">Ability</th><th>Score</th><th>Mod</th><th>Save</th></tr></thead>
            <tbody>{ABILITY_KEYS.map((a) => (
              <tr key={a} className="border-t border-rule"><td>{abilityName(a)}</td><td className="text-center">{c.abilities[a].score.value}{mark(c.abilities[a].score)}</td>
                <td className="text-center">{signed(c.abilities[a].mod)}</td><td className="text-center">{c.saves[a].proficient ? '● ' : ''}{signed(c.saves[a].stat.value)}{mark(c.saves[a].stat)}</td></tr>
            ))}</tbody></table>
          <h2 className="font-display mt-2 font-semibold">Skills</h2>
          <ul className="text-sm">{Object.values(c.skills).map((s) => (
            <li key={s.name} className="flex justify-between border-t border-rule"><span>{s.prof === 'expertise' ? '◆' : s.prof === 'proficient' ? '●' : '○'} {s.name}</span><span>{signed(s.stat.value)}{mark(s.stat)}</span></li>
          ))}</ul>
        </section>
        <section className="space-y-2">
          <div>
            <h2 className="font-display font-semibold">Weapons</h2>
            <table className="w-full text-sm"><tbody>{c.attacks.map((a) => (
              <tr key={a.id} className="border-t border-rule"><td>{a.name}</td><td>{signed(a.hit.value)}{mark(a.hit)}</td><td>{a.damageDice}{a.damage.value ? signed(a.damage.value) : ''} {a.damageType}</td><td>{a.mastery ?? ''}</td></tr>
            ))}</tbody></table>
          </div>
          {c.spellcasting.length > 0 && <p className="text-sm">{c.spellcasting.map((s) => `${s.label}: DC ${s.dc.value}${mark(s.dc)}, attack ${signed(s.attack.value)}${mark(s.attack)}`).join(' · ')}</p>}
          {c.slots.some((s) => s.max) && <p className="text-sm">Slots: {c.slots.filter((s) => s.max).map((s) => `L${s.level} ${s.max}`).join(' · ')}{c.pact ? ` · Pact ${c.pact.count}×L${c.pact.slotLevel}` : ''}</p>}
          {c.resources.length > 0 && <p className="text-sm">Uses: {c.resources.map((r) => `${r.label} ${r.max - r.used}/${r.max}`).join(' · ')}</p>}
          <p className="text-sm"><strong>Armor:</strong> {c.proficiencies.armor.join(', ') || '—'} · <strong>Weapons:</strong> {c.proficiencies.weapons.join(', ') || '—'} · <strong>Tools:</strong> {c.proficiencies.tools.join(', ') || '—'} · <strong>Languages:</strong> {c.proficiencies.languages.join(', ') || '—'}</p>
          <div>
            <h2 className="font-display font-semibold">Features</h2>
            <ul className="columns-1 text-sm sm:columns-2">{c.features.map((f) => <li key={`${f.source}:${f.key}`}>{f.name} <span className="text-ink-soft">({f.source})</span></li>)}</ul>
          </div>
        </section>
      </div>

      <section className="grid gap-3 sm:grid-cols-2">
        <div>
          <h2 className="font-display font-semibold">Equipment</h2>
          <ul className="text-sm">{items.map((i) => <li key={i.id}>{i.qty > 1 ? `${i.qty}× ` : ''}{resolveItem(i, sheet, data).name}{i.equipped ? ' (equipped)' : ''}{i.attuned ? ' (attuned)' : ''}</li>)}</ul>
          <p className="mt-1 text-sm">{sheet.currency.map((r) => `${r.amount} ${r.label}`).join(' · ')} · Carried {c.carried.weight} lb</p>
        </div>
        <div>
          <h2 className="font-display font-semibold">Spells</h2>
          <ul className="text-sm">{spells.map((s) => <li key={s.id}>{s.level === 0 ? 'C' : s.level} · {s.name}{s.prepared && s.level > 0 ? ' (P)' : ''}</li>)}</ul>
        </div>
      </section>
      {(sheet.notes.personality || sheet.notes.backstory || sheet.notes.notes) && (
        <section className="text-sm">
          <h2 className="font-display font-semibold">Notes</h2>
          {sheet.notes.personality && <p className="whitespace-pre-wrap">{sheet.notes.personality}</p>}
          {sheet.notes.backstory && <p className="whitespace-pre-wrap">{sheet.notes.backstory}</p>}
          {sheet.notes.notes && <p className="whitespace-pre-wrap">{sheet.notes.notes}</p>}
        </section>
      )}
    </article>
  );
}
