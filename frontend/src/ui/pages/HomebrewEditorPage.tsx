import { useDeferredValue, useId, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { del, post, put, useMutation, useQuery } from '@/api/client';
import type { HomebrewEntry, HomebrewKind, HomebrewTemplate } from '@/api/types';
import { ABILITIES } from '@/api/types';
import { cap, ErrorText, Loading, Section } from '@/ui/components/common';
import { useSkills } from '@/ui/components/editors';
import { PageHeader } from '@/ui/components/PageHeader';

/** Library › My homebrew › new or edit. Fields are the content-pack format; the back end checks and converts them. */

type Data = Record<string, unknown>;
type SetField = (k: string, v: unknown) => void;

export const HOMEBREW_KINDS: { id: HomebrewKind; label: string; one: string }[] = [
  { id: 'creatures', label: 'Creatures', one: 'creature' }, { id: 'spells', label: 'Spells', one: 'spell' },
  { id: 'weapons', label: 'Weapons', one: 'weapon' }, { id: 'items', label: 'Items (also potions and food)', one: 'item' },
];
const SIZES = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];
const SPEEDS = ['walk', 'burrow', 'climb', 'fly', 'swim'];
const SENSES = ['blindsight', 'darkvision', 'tremorsense', 'truesight'];
const ACTION_KINDS = [
  { value: 'action', label: 'Action' }, { value: 'bonus_action', label: 'Bonus Action' },
  { value: 'reaction', label: 'Reaction' }, { value: 'legendary_action', label: 'Legendary Action' },
];
const ITEM_TYPES = ['Gear', 'Food', 'Drink', 'Potion', 'Wondrous Item', 'Armor', 'Ring', 'Rod', 'Scroll', 'Staff', 'Wand', 'Tool', 'Treasure'];
const RARITIES = ['', 'Common', 'Uncommon', 'Rare', 'Very Rare', 'Legendary', 'Artifact'];
const CRS = ['0', '1/8', '1/4', '1/2', ...Array.from({ length: 30 }, (_, i) => String(i + 1))];

const str = (v: unknown) => (v == null ? '' : String(v));
const rec = (v: unknown) => (v && typeof v === 'object' ? v as Record<string, number> : {});

function Text({ label, value, onChange, wide, placeholder }: { label: string; value: unknown; onChange: (v: string) => void; wide?: boolean; placeholder?: string }) {
  const id = useId();
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} className="field mt-1" value={str(value)} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function Num({ label, value, onChange, step = 1, min, max, blank }: { label: string; value: unknown; onChange: (v: number | null) => void; step?: number; min?: number; max?: number; blank?: boolean }) {
  const id = useId();
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} type="number" inputMode="decimal" className="field mt-1" step={step} min={min} max={max}
        value={value == null ? '' : str(value)} onChange={(e) => onChange(e.target.value === '' ? (blank ? null : 0) : Number(e.target.value))} />
    </div>
  );
}

function Check({ label, value, onChange }: { label: string; value: unknown; onChange: (v: boolean) => void }) {
  return (
    <label className="flex min-h-[44px] items-center gap-2">
      <input type="checkbox" className="h-5 w-5" checked={!!value} onChange={(e) => onChange(e.target.checked)} /> {label}
    </label>
  );
}

function Choice({ label, value, onChange, options }: { label: string; value: unknown; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  const id = useId();
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <select id={id} className="field mt-1" value={str(value)} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

function Long({ label, value, onChange, rows = 5 }: { label: string; value: unknown; onChange: (v: string) => void; rows?: number }) {
  const id = useId();
  return (
    <div className="sm:col-span-2">
      <label className="label" htmlFor={id}>{label}</label>
      <textarea id={id} className="field mt-1" rows={rows} value={str(value)} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** A comma-separated list of names, kept as an array. */
function List({ label, value, onChange, hint }: { label: string; value: unknown; onChange: (v: string[]) => void; hint?: string }) {
  const [text, setText] = useState(((value as string[]) ?? []).join(', '));
  return <Text label={label} value={text} placeholder={hint} wide onChange={(t) => { setText(t); onChange(t.split(',').map((s) => s.trim()).filter(Boolean)); }} />;
}

/** Numbers for a fixed set of names (speeds, senses, saving throws); blank leaves the name out. */
function NumberMap({ legend, names, value, onChange, label = cap }: { legend: string; names: string[]; value: unknown; onChange: (v: Record<string, number>) => void; label?: (n: string) => string }) {
  const m = rec(value);
  return (
    <fieldset className="sm:col-span-2">
      <legend className="label">{legend}</legend>
      <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {names.map((n) => (
          <Num key={n} label={label(n)} value={m[n] ?? null} blank onChange={(v) => {
            const next = { ...m };
            if (v == null) delete next[n]; else next[n] = v;
            onChange(next);
          }} />
        ))}
      </div>
    </fieldset>
  );
}

type Named = { name: string; description: string; kind?: string };

/** Traits or actions: a list of named entries with text. */
function Entries({ legend, value, onChange, withKind }: { legend: string; value: unknown; onChange: (v: Named[]) => void; withKind?: boolean }) {
  const list = (value as Named[]) ?? [];
  const set = (i: number, patch: Partial<Named>) => onChange(list.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  return (
    <fieldset className="sm:col-span-2">
      <legend className="label">{legend}</legend>
      <ul className="mt-1 space-y-3">
        {list.map((e, i) => (
          <li key={i} className="rounded-lg border border-rule p-2">
            <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
              <Text label="Name" value={e.name} onChange={(v) => set(i, { name: v })} />
              {withKind && <Choice label="Kind" value={e.kind ?? 'action'} options={ACTION_KINDS} onChange={(v) => set(i, { kind: v })} />}
              <Long label="Text" rows={3} value={e.description} onChange={(v) => set(i, { description: v })} />
            </div>
            <button type="button" className="btn btn-ghost mt-1 text-bad" onClick={() => onChange(list.filter((_, j) => j !== i))}>Remove {e.name || 'entry'}</button>
          </li>
        ))}
      </ul>
      <button type="button" className="btn mt-2" onClick={() => onChange([...list, withKind ? { name: '', description: '', kind: 'action' } : { name: '', description: '' }])}>
        Add {legend.toLowerCase().replace(/s$/, '')}
      </button>
    </fieldset>
  );
}

function Grid({ children }: { children: ReactNode }) {
  return <div className="grid gap-3 sm:grid-cols-2">{children}</div>;
}

function CreatureFields({ d, set }: { d: Data; set: SetField }) {
  const skills = useSkills();
  const abilities = rec(d.abilities);
  return (
    <div className="space-y-4">
      <Grid>
        <Text label="Name" value={d.name} onChange={(v) => set('name', v)} />
        <Choice label="Size" value={d.size} onChange={(v) => set('size', v)} options={SIZES.map((s) => ({ value: s, label: cap(s) }))} />
        <Text label="Type" value={d.type} onChange={(v) => set('type', v)} placeholder="Humanoid" />
        <Text label="Alignment" value={d.alignment} onChange={(v) => set('alignment', v)} />
        <Num label="Armor Class" value={d.armor_class} min={0} max={40} onChange={(v) => set('armor_class', v ?? 0)} />
        <Text label="Armor detail" value={d.armor_detail} onChange={(v) => set('armor_detail', v)} placeholder="natural armor" />
        <Num label="Hit Points" value={d.hit_points} min={1} onChange={(v) => set('hit_points', v ?? 1)} />
        <Text label="Hit dice" value={d.hit_dice} onChange={(v) => set('hit_dice', v)} placeholder="3d6" />
        <Choice label="Challenge rating" value={d.challenge_rating} onChange={(v) => set('challenge_rating', v)} options={CRS.map((c) => ({ value: c, label: c }))} />
        <Num label="XP (blank: from CR)" value={d.experience_points} blank min={0} onChange={(v) => set('experience_points', v)} />
        <Num label="Initiative bonus (blank: Dex modifier)" value={d.initiative} blank onChange={(v) => set('initiative', v)} />
        <Check label="Hovers" value={d.hover} onChange={(v) => set('hover', v)} />
        <NumberMap legend="Ability scores" names={[...ABILITIES]} value={abilities} onChange={(v) => set('abilities', { ...abilities, ...v })} />
        <NumberMap legend="Speed (ft.)" names={SPEEDS} value={d.speed} onChange={(v) => set('speed', v)} />
        <NumberMap legend="Saving throw totals (blank: ability modifier)" names={[...ABILITIES]} value={d.saving_throws} onChange={(v) => set('saving_throws', v)} />
        <NumberMap legend="Skill totals (blank: not proficient)" names={skills.map((s) => s.key)} label={(k) => skills.find((s) => s.key === k)?.name ?? k}
          value={d.skills} onChange={(v) => set('skills', v)} />
        <NumberMap legend="Senses (ft.)" names={SENSES} value={d.senses} onChange={(v) => set('senses', v)} />
        <Text label="Languages" value={d.languages} onChange={(v) => set('languages', v)} wide />
        <Text label="Vulnerabilities" value={d.damage_vulnerabilities} onChange={(v) => set('damage_vulnerabilities', v)} />
        <Text label="Resistances" value={d.damage_resistances} onChange={(v) => set('damage_resistances', v)} />
        <Text label="Damage immunities" value={d.damage_immunities} onChange={(v) => set('damage_immunities', v)} />
        <Text label="Condition immunities" value={d.condition_immunities} onChange={(v) => set('condition_immunities', v)} />
      </Grid>
      <Entries legend="Traits" value={d.traits} onChange={(v) => set('traits', v)} />
      <Entries legend="Actions" value={d.actions} withKind onChange={(v) => set('actions', v)} />
    </div>
  );
}

function SpellFields({ d, set }: { d: Data; set: SetField }) {
  return (
    <Grid>
      <Text label="Name" value={d.name} onChange={(v) => set('name', v)} />
      <Choice label="Level" value={str(d.level)} onChange={(v) => set('level', Number(v))}
        options={Array.from({ length: 10 }, (_, i) => ({ value: String(i), label: i ? `Level ${i}` : 'Cantrip' }))} />
      <Text label="School" value={d.school} onChange={(v) => set('school', v)} placeholder="Evocation" />
      <List label="Classes" value={d.classes} onChange={(v) => set('classes', v)} hint="Wizard, Sorcerer" />
      <Text label="Casting time" value={d.casting_time} onChange={(v) => set('casting_time', v)} placeholder="action" />
      <Text label="Range" value={d.range} onChange={(v) => set('range', v)} placeholder="60 feet" />
      <Text label="Components" value={d.components} onChange={(v) => set('components', v)} placeholder="V, S, M (a pinch of soot)" />
      <Text label="Duration" value={d.duration} onChange={(v) => set('duration', v)} placeholder="instantaneous" />
      <Check label="Concentration" value={d.concentration} onChange={(v) => set('concentration', v)} />
      <Check label="Ritual" value={d.ritual} onChange={(v) => set('ritual', v)} />
      <Text label="Damage" value={d.damage} onChange={(v) => set('damage', v)} placeholder="2d6" />
      <List label="Damage types" value={d.damage_types} onChange={(v) => set('damage_types', v)} hint="Fire" />
      <Choice label="Saving throw" value={d.saving_throw} onChange={(v) => set('saving_throw', v)}
        options={[{ value: '', label: 'None' }, ...ABILITIES.map((a) => ({ value: cap(a), label: cap(a) }))]} />
      <Check label="Uses an attack roll" value={d.attack_roll} onChange={(v) => set('attack_roll', v)} />
      <Long label="Description" rows={8} value={d.description} onChange={(v) => set('description', v)} />
      <Long label="Using a higher-level spell slot" rows={3} value={d.higher_levels} onChange={(v) => set('higher_levels', v)} />
    </Grid>
  );
}

function WeaponFields({ d, set }: { d: Data; set: SetField }) {
  return (
    <Grid>
      <Text label="Name" value={d.name} onChange={(v) => set('name', v)} />
      <Choice label="Category" value={d.category} onChange={(v) => set('category', v)} options={[{ value: 'simple', label: 'Simple' }, { value: 'martial', label: 'Martial' }]} />
      <Choice label="Melee or ranged" value={d.kind} onChange={(v) => set('kind', v)} options={[{ value: 'melee', label: 'Melee' }, { value: 'ranged', label: 'Ranged' }]} />
      <Text label="Damage dice" value={d.damage} onChange={(v) => set('damage', v)} placeholder="1d8" />
      <Text label="Damage type" value={d.damage_type} onChange={(v) => set('damage_type', v)} placeholder="Slashing" />
      <Text label="Range (ft.)" value={d.range} onChange={(v) => set('range', v)} placeholder="80/320" />
      <List label="Properties" value={d.properties} onChange={(v) => set('properties', v)} hint="Finesse, Versatile (1d10)" />
      <Text label="Mastery" value={d.mastery} onChange={(v) => set('mastery', v)} placeholder="Sap" />
      <Num label="Cost (GP)" value={d.cost_gp} step={0.01} min={0} onChange={(v) => set('cost_gp', v ?? 0)} />
      <Num label="Weight (lb.)" value={d.weight} step={0.1} min={0} onChange={(v) => set('weight', v ?? 0)} />
      <Long label="Description" value={d.description} onChange={(v) => set('description', v)} />
    </Grid>
  );
}

function ItemFields({ d, set }: { d: Data; set: SetField }) {
  const types = ITEM_TYPES.includes(str(d.type)) ? ITEM_TYPES : [str(d.type), ...ITEM_TYPES];
  return (
    <Grid>
      <Text label="Name" value={d.name} onChange={(v) => set('name', v)} />
      <Choice label="Type (Food and Drink show under Food, Potion under Potions)" value={d.type} onChange={(v) => set('type', v)} options={types.map((t) => ({ value: t, label: t }))} />
      <Choice label="Rarity (blank: mundane)" value={d.rarity} onChange={(v) => set('rarity', v)} options={RARITIES.map((r) => ({ value: r, label: r || 'None' }))} />
      <Check label="Requires attunement" value={d.requires_attunement} onChange={(v) => set('requires_attunement', v)} />
      <Num label="Cost (GP)" value={d.cost_gp} step={0.01} min={0} onChange={(v) => set('cost_gp', v ?? 0)} />
      <Num label="Weight (lb.)" value={d.weight} step={0.1} min={0} onChange={(v) => set('weight', v ?? 0)} />
      <Long label="Description" rows={8} value={d.description} onChange={(v) => set('description', v)} />
    </Grid>
  );
}

const FIELDS: Record<HomebrewKind, (p: { d: Data; set: SetField }) => ReactNode> = {
  creatures: CreatureFields, spells: SpellFields, weapons: WeaponFields, items: ItemFields,
};

/** Pick a Library entry to copy. Potions and food are items, so their lists are offered too. */
function TemplatePicker({ kind, onPick }: { kind: HomebrewKind; onPick: (key: string, sourceKind: string) => void }) {
  const [q, setQ] = useState('');
  const query = useDeferredValue(q.trim());
  const id = useId();
  const rows = useQuery<{ key: string; name: string; source: string; user_created: boolean }[]>(query.length >= 2 ? `/api/compendium/${kind}?q=${encodeURIComponent(query)}` : null);
  return (
    <div>
      <label className="label" htmlFor={id}>Copy a Library entry as a template</label>
      <input id={id} type="search" className="field mt-1" placeholder="Type at least 2 letters of a name…" value={q} onChange={(e) => setQ(e.target.value)} />
      {query.length >= 2 && rows.data && (
        <ul className="mt-2 max-h-64 divide-y divide-rule overflow-auto rounded-lg border border-rule" aria-label="Library entries to copy">
          {rows.data.slice(0, 40).map((r) => (
            <li key={r.key}>
              <button type="button" className="flex min-h-[44px] w-full items-center justify-between gap-2 px-2 text-left" onClick={() => onPick(r.key, kind)}>
                <span>{r.name}</span><span className="text-xs text-ink-soft">{r.user_created ? `User-created · ${r.source}` : r.source}</span>
              </button>
            </li>
          ))}
          {!rows.data.length && <li className="p-2 text-sm text-ink-soft">Nothing matches.</li>}
        </ul>
      )}
    </div>
  );
}

function Editor({ kind, initial, basedOn, basedOnName, entryId }: { kind: HomebrewKind; initial: Data; basedOn: string | null; basedOnName?: string; entryId?: number }) {
  const [d, setD] = useState<Data>(initial);
  const [saved, setSaved] = useState('');
  const m = useMutation();
  const nav = useNavigate();
  const set: SetField = (k, v) => { setSaved(''); setD((x) => ({ ...x, [k]: v })); };
  const Fields = FIELDS[kind];
  const one = HOMEBREW_KINDS.find((k) => k.id === kind)!.one;
  const save = async () => {
    if (entryId) {
      const out = await m.run(() => put<HomebrewEntry>(`/api/homebrew/${entryId}`, { data: d }));
      if (out) setSaved(`Saved ${out.name}.`);
    } else {
      const out = await m.run(() => post<HomebrewEntry>('/api/homebrew', { kind, data: d, based_on: basedOn }));
      if (out) nav(`/compendium/homebrew/${out.id}`, { replace: true, state: { saved: true } });
    }
  };
  const remove = async () => {
    if (!entryId || !confirm(`Delete your homebrew ${one} “${str(d.name)}”? Campaigns that use it will lose the link.`)) return;
    const ok = await m.run(() => del(`/api/homebrew/${entryId}`).then(() => true));
    if (ok) nav('/compendium/homebrew');
  };
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {basedOnName && <p className="text-sm text-ink-soft">Based on {basedOnName}. Change anything; the original stays as it is.</p>}
      <Fields d={d} set={set} />
      <div className="flex flex-wrap items-center gap-2 border-t border-rule pt-3">
        <button className="btn btn-primary" disabled={m.busy}>{entryId ? 'Save changes' : `Save ${one}`}</button>
        {entryId && <button type="button" className="btn btn-danger" disabled={m.busy} onClick={() => void remove()}>Delete</button>}
        <Link className="btn btn-ghost" to="/compendium/homebrew">Back to My homebrew</Link>
        <p role="status" className="text-sm">{saved}</p>
      </div>
      <ErrorText>{m.error}</ErrorText>
    </form>
  );
}

export default function HomebrewEditorPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  if (id && id !== 'new') return <EditExisting id={Number(id)} />;
  const kind = (HOMEBREW_KINDS.find((k) => k.id === params.get('kind'))?.id ?? 'creatures');
  const from = params.get('from') ?? '';
  const src = params.get('src') ?? '';
  const pick = (key: string, sourceKind: string) => setParams({ kind, from: key, ...(sourceKind !== kind ? { src: sourceKind } : {}) });
  return <NewEntry key={`${kind}:${src}:${from}`} kind={kind} from={from} src={src} onKind={(k) => setParams({ kind: k })} onPick={pick} onBlank={() => setParams({ kind })} />;
}

function NewEntry({ kind, from, src, onKind, onPick, onBlank }: {
  kind: HomebrewKind; from: string; src: string; onKind: (k: HomebrewKind) => void; onPick: (key: string, sourceKind: string) => void; onBlank: () => void;
}) {
  const q = useQuery<HomebrewTemplate>(`/api/homebrew/template?kind=${kind}${from ? `&key=${encodeURIComponent(from)}` : ''}${src ? `&source_kind=${src}` : ''}`);
  const one = HOMEBREW_KINDS.find((k) => k.id === kind)!.one;
  const id = useId();
  return (
    <div className="space-y-4">
      <PageHeader title={`New homebrew ${one}`} subtitle="Start blank or copy any Library entry, change what you like, and save. Homebrew is labelled User-created." />
      <Section title="Start from">
        <div className="grid gap-3 sm:grid-cols-[auto_1fr] sm:items-end">
          <div>
            <label className="label" htmlFor={id}>Kind</label>
            <select id={id} className="field mt-1" value={kind} onChange={(e) => onKind(e.target.value as HomebrewKind)}>
              {HOMEBREW_KINDS.map((k) => <option key={k.id} value={k.id}>{cap(k.one)}</option>)}
            </select>
          </div>
          <TemplatePicker kind={kind} onPick={onPick} />
        </div>
        {from && <button type="button" className="btn mt-3" onClick={onBlank}>Start blank instead</button>}
      </Section>
      <Section title={q.data?.based_on_name ? `${cap(one)} from ${q.data.based_on_name}` : `Blank ${one}`}>
        {q.error ? <ErrorText>{q.error}</ErrorText> : !q.data ? <Loading /> : (
          <Editor kind={kind} initial={q.data.data} basedOn={q.data.based_on} basedOnName={q.data.based_on_name} />
        )}
      </Section>
    </div>
  );
}

function EditExisting({ id }: { id: number }) {
  const q = useQuery<HomebrewEntry>(`/api/homebrew/${id}`);
  if (q.error) return <ErrorText>{q.error}</ErrorText>;
  if (!q.data) return <Loading />;
  const one = HOMEBREW_KINDS.find((k) => k.id === q.data!.kind)!.one;
  return (
    <div className="space-y-4">
      <PageHeader title={q.data.name} subtitle={`Your homebrew ${one} · User-created`}
        actions={<Link className="btn" to={`/compendium/${q.data.kind}`}>See it in the Library</Link>} />
      <Section title={`Edit ${one}`}>
        <Editor key={id} kind={q.data.kind} initial={q.data.data} basedOn={q.data.based_on} entryId={id} />
      </Section>
    </div>
  );
}
