import { useMemo, useState } from 'react';
import type { SrdSpell } from '@/data/srd';
import { newId } from '@/model/clock';
import { customIdFromRef, customRef, isCustomRef, type CustomDef } from '@/model/custom';
import { removeIn, setIn, type SpellEntry } from '@/model/sheet';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { CustomEntryEditor, emptyCustom } from '@/ui/components/CustomEntryEditor';
import { Markdown } from '@/ui/components/Markdown';
import { StatButton } from '@/ui/components/OverrideEditor';
import { PageHeader } from '@/ui/components/PageHeader';
import { useChar } from '@/ui/hooks/CharacterContext';
import { useSpells } from '@/ui/hooks/data';

const levelLabel = (l: number) => (l === 0 ? 'Cantrips' : `Level ${l}`);

interface SpellView {
  name: string; level: number; school?: string; castingTime?: string; range?: string; components?: string;
  duration?: string; concentration: boolean; ritual: boolean; desc: string; higher?: string; classes?: string; custom: boolean;
}

function viewOf(entry: Pick<SpellEntry, 'ref' | 'name' | 'level'>, srd: Map<string, SrdSpell> | undefined, custom: Record<string, CustomDef>): SpellView {
  if (isCustomRef(entry.ref)) {
    const d = custom[customIdFromRef(entry.ref)];
    const s = d?.spell;
    return { name: d?.name ?? entry.name, level: s?.level ?? entry.level, school: s?.school, castingTime: s?.castingTime, range: s?.range, components: s?.components,
      duration: s?.duration, concentration: !!s?.concentration, ritual: !!s?.ritual, desc: d?.description ?? '', custom: true };
  }
  const s = srd?.get(entry.ref);
  if (!s) return { name: entry.name, level: entry.level, concentration: false, ritual: false, desc: '', custom: false };
  const comps = [s.verbal && 'V', s.somatic && 'S', s.material && `M${s.material_specified ? ` (${s.material_specified})` : ''}`].filter(Boolean).join(', ');
  return {
    name: s.name, level: s.level, school: s.school.name, castingTime: s.casting_time, range: s.range_text, components: comps, duration: s.duration,
    concentration: s.concentration, ritual: s.ritual, desc: s.desc, higher: s.higher_level || undefined, classes: s.classes.map((c) => c.name).join(', '), custom: false,
  };
}

function SpellDetail({ entry, onClose }: { entry: SpellEntry; onClose: () => void }) {
  const { sheet, computed: c, act, update } = useChar();
  const spells = useSpells();
  const map = useMemo(() => (spells ? new Map(spells.map((s) => [s.key, s])) : undefined), [spells]);
  const v = viewOf(entry, map, sheet.custom);
  const slotOptions = c.slots.filter((s) => s.level >= v.level && s.max - s.used > 0);
  const pactOk = c.pact && c.pact.slotLevel >= v.level && c.pact.count - c.pact.used > 0;

  const cast = async (level: number | null, pact = false) => {
    const ops = [];
    if (level !== null) ops.push({ type: 'spendSlot' as const, level, pact });
    if (v.concentration) ops.push({ type: 'concentrate' as const, ref: entry.ref, name: v.name });
    if (ops.length) await act(ops);
    onClose();
  };

  return (
    <BottomSheet open onClose={onClose} wide title={<span>{v.name} {v.custom && <span className="tag-custom">User-created</span>}</span>}
      footer={<>
        <button className="btn btn-danger mr-auto" onClick={async () => { await update([removeIn('spells', entry.id)]); onClose(); }}>Remove</button>
        {v.level === 0
          ? (v.concentration && <button className="btn btn-primary" onClick={() => cast(null)}>Concentrate</button>)
          : <>
            {slotOptions.map((s) => <button key={s.level} className="btn btn-primary" onClick={() => cast(s.level)}>Cast (level {s.level} slot)</button>)}
            {pactOk && <button className="btn btn-primary" onClick={() => cast(c.pact!.slotLevel, true)}>Cast (Pact slot)</button>}
            {v.ritual && <button className="btn" onClick={() => cast(null)}>Cast as ritual</button>}
          </>}
      </>}>
      <p className="text-ink-soft">{v.level === 0 ? 'Cantrip' : `Level ${v.level}`}{v.school ? ` · ${v.school}` : ''}{v.ritual ? ' · Ritual' : ''}{v.concentration ? ' · Concentration' : ''}</p>
      <dl className="my-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        {v.castingTime && <><dt className="font-semibold">Casting time</dt><dd>{v.castingTime}</dd></>}
        {v.range && <><dt className="font-semibold">Range</dt><dd>{v.range}</dd></>}
        {v.components && <><dt className="font-semibold">Components</dt><dd>{v.components}</dd></>}
        {v.duration && <><dt className="font-semibold">Duration</dt><dd>{v.duration}</dd></>}
        {v.classes && <><dt className="font-semibold">Classes</dt><dd>{v.classes}</dd></>}
      </dl>
      {!map && !v.custom ? <p role="status">Loading spell text…</p> : <Markdown text={v.desc || '_No description._'} className="prose-srd" />}
      {v.higher && <><p className="mt-2 font-semibold">Using a higher-level slot</p><Markdown text={v.higher} className="prose-srd" /></>}
      {v.level > 0 && slotOptions.length === 0 && !pactOk && !v.ritual && <p className="mt-2 text-sm text-ink-soft">No spell slots of a suitable level left.</p>}
    </BottomSheet>
  );
}

function AddSpells({ onClose }: { onClose: () => void }) {
  const { sheet, computed: c, update } = useChar();
  const spells = useSpells();
  // Filter by the spell lists of classes that actually cast (spell `classes` field in the snapshot).
  const classNames = c.classes.filter((x) => !!x.info?.spellcastingAbility).map((x) => x.name);
  const [q, setQ] = useState('');
  const [onlyMine, setOnlyMine] = useState(classNames.length > 0);
  const [level, setLevel] = useState<number | 'all'>('all');
  const have = new Set(Object.values(sheet.spells).map((s) => s.ref));
  const list = (spells ?? []).filter((s) =>
    (level === 'all' || s.level === level) &&
    (!onlyMine || s.classes.some((k) => classNames.includes(k.name))) &&
    s.name.toLowerCase().includes(q.toLowerCase()));
  const source = c.spellcasting[0]?.id;

  const add = (s: SrdSpell) => {
    const id = newId();
    void update([setIn('spells', id, { id, ref: s.key, name: s.name, level: s.level, prepared: s.level === 0, ...(source ? { source } : {}) } satisfies SpellEntry)]);
  };

  return (
    <BottomSheet open onClose={onClose} wide title="Add SRD spells" footer={<button className="btn btn-primary" onClick={onClose}>Done</button>}>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <input className="field" placeholder="Search spells" aria-label="Search spells" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="field" aria-label="Spell level" value={level} onChange={(e) => setLevel(e.target.value === 'all' ? 'all' : Number(e.target.value))}>
          <option value="all">All levels</option>
          {Array.from({ length: 10 }, (_, i) => <option key={i} value={i}>{levelLabel(i)}</option>)}
        </select>
        {classNames.length > 0 && <label className="chip min-h-[44px]"><input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} /> {classNames.join('/')} list</label>}
      </div>
      {!spells ? <p role="status" className="mt-3">Loading spells…</p> : (
        <ul className="mt-2 divide-y divide-rule">
          {list.slice(0, 200).map((s) => (
            <li key={s.key} className="flex items-center gap-2 py-1.5">
              <span className="flex-1"><span className="font-semibold">{s.name}</span> <span className="text-sm text-ink-soft">{s.level === 0 ? 'Cantrip' : `L${s.level}`} · {s.school.name}{s.concentration ? ' · C' : ''}{s.ritual ? ' · R' : ''}</span></span>
              <button className="btn" disabled={have.has(s.key)} onClick={() => add(s)} aria-label={`Add ${s.name}`}>{have.has(s.key) ? 'Added' : 'Add'}</button>
            </li>
          ))}
          {list.length > 200 && <li className="py-2 text-sm text-ink-soft">Showing 200 of {list.length}. Refine the search.</li>}
          {list.length === 0 && <li className="py-2 text-ink-soft">No matches.</li>}
        </ul>
      )}
    </BottomSheet>
  );
}

export default function SpellsPage() {
  const { sheet, vitals, computed: c, update } = useChar();
  const [adding, setAdding] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
  const [editing, setEditing] = useState<CustomDef | null>(null);
  const entries = Object.values(sheet.spells).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  const byLevel = new Map<number, SpellEntry[]>();
  for (const e of entries) byLevel.set(e.level, [...(byLevel.get(e.level) ?? []), e]);
  const prepared = entries.filter((e) => e.level > 0 && e.prepared && !e.alwaysPrepared).length;
  const cantrips = entries.filter((e) => e.level === 0).length;
  const limits = c.spellcasting.reduce((a, s) => ({ cantrips: a.cantrips + (s.cantrips ?? 0), prepared: a.prepared + (s.prepared ?? 0) }), { cantrips: 0, prepared: 0 });
  const detailEntry = detail ? sheet.spells[detail] : undefined;

  const saveCustom = async (d: CustomDef) => {
    const id = newId();
    const lvl = d.spell?.level ?? 0;
    await update([setIn('custom', d.id, d), setIn('spells', id, { id, ref: customRef(d.id), name: d.name, level: lvl, prepared: lvl === 0 } satisfies SpellEntry)]);
    setEditing(null);
  };

  return (
    <div className="space-y-3">
      <PageHeader title="Spells" subtitle={sheet.name}
        actions={<>
          <button className="btn" onClick={() => setEditing({ ...emptyCustom('spell'), spell: { level: 1 } })}>+ Custom spell</button>
          <button className="btn btn-primary" onClick={() => setAdding(true)}>+ SRD spells</button>
        </>} />

      {c.spellcasting.length > 0 ? (
        <div className="card grid gap-2 p-3 sm:grid-cols-2">
          {c.spellcasting.map((s) => (
            <div key={s.id} className="flex items-center gap-2">
              <span className="flex-1 font-semibold">{s.label}</span>
              <StatButton stat={s.dc} label="Save DC" format="plain" size="sm" />
              <StatButton stat={s.attack} label="Attack" size="sm" />
            </div>
          ))}
          <p className="text-sm sm:col-span-2">
            Cantrips {cantrips}{limits.cantrips ? ` / ${limits.cantrips}` : ''} · Prepared {prepared}{limits.prepared ? ` / ${limits.prepared}` : ''}
          </p>
        </div>
      ) : <p className="card p-3 text-ink-soft">This character has no Spellcasting feature. You can still track spells here (e.g. from a feat or item).</p>}

      {c.slots.some((s) => s.max > 0) && (
        <p className="text-sm" aria-label="Spell slots left">
          Slots left: {c.slots.filter((s) => s.max > 0).map((s) => `L${s.level} ${s.max - s.used}/${s.max}`).join(' · ')}
          {c.pact ? ` · Pact ${c.pact.count - c.pact.used}/${c.pact.count}` : ''}
        </p>
      )}

      {entries.length === 0 && <p className="card p-4 text-ink-soft">No spells yet. Add from the SRD list or create your own.</p>}
      {[...byLevel.entries()].map(([lvl, list]) => (
        <section key={lvl} className="card p-3" aria-label={levelLabel(lvl)}>
          <h2 className="font-display mb-1 text-lg font-semibold">{levelLabel(lvl)}</h2>
          <ul className="divide-y divide-rule">
            {list.map((e) => (
              <li key={e.id} className="flex items-center gap-2 py-1">
                {lvl > 0 && (
                  <button className={`chip min-h-[44px] min-w-[44px] justify-center ${e.prepared || e.alwaysPrepared ? 'border-accent bg-accent text-accent-ink' : ''}`}
                    aria-pressed={e.prepared || !!e.alwaysPrepared} aria-label={`${e.name} prepared`} disabled={e.alwaysPrepared}
                    onClick={() => void update([setIn('spells', e.id, { ...e, prepared: !e.prepared })])}>{e.alwaysPrepared ? 'A' : 'P'}</button>
                )}
                <button className="flex-1 py-2 text-left min-h-[44px]" onClick={() => setDetail(e.id)}>
                  <span className="font-semibold">{e.name}</span> {isCustomRef(e.ref) && <span className="tag-custom">User-created</span>}
                  {e.source && <span className="block text-xs text-ink-soft">{c.spellcasting.find((s) => s.id === e.source)?.label ?? ''}</span>}
                </button>
                {vitals.concentration?.ref === e.ref && <span className="chip">Concentrating</span>}
              </li>
            ))}
          </ul>
        </section>
      ))}

      {adding && <AddSpells onClose={() => setAdding(false)} />}
      {detailEntry && <SpellDetail entry={detailEntry} onClose={() => setDetail(null)} />}
      {editing && <CustomEntryEditor initial={editing} onClose={() => setEditing(null)} onSave={saveCustom} />}
    </div>
  );
}
