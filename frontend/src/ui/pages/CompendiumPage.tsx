import { createContext, Fragment, type ReactNode, useContext, useDeferredValue, useId, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { del, post, useMutation, useQuery } from '@/api/client';
import type { Bookmark, BookmarkKind, CompendiumFilters, HomebrewEntry, ConditionRow, CreatureDetail, CreatureRow, ItemDetail, ItemKind, ItemRow, Npc, PacksStatus, PotionRow, StatblockEntry, SpellDetail, SpellRow, WeaponDetail, WeaponRow } from '@/api/types';
import { useAuth } from '@/ui/auth';
import { cap, ErrorText, Loading, Section, Tabs } from '@/ui/components/common';
import { API_BASE } from '@/config';
import { Icon } from '@/ui/components/Icon';
import { Markdown } from '@/ui/components/Markdown';
import { PageHeader } from '@/ui/components/PageHeader';
import { HOMEBREW_KINDS } from './HomebrewEditorPage';

type Tab = 'creatures' | 'spells' | 'weapons' | 'items' | 'potions' | 'food' | 'homebrew' | 'conditions' | 'rules';
const TABS: { id: Tab; label: string }[] = [
  { id: 'creatures', label: 'Creatures' }, { id: 'spells', label: 'Spells' }, { id: 'weapons', label: 'Weapons' },
  { id: 'items', label: 'Items' }, { id: 'potions', label: 'Potions' }, { id: 'food', label: 'Food' },
  { id: 'rules', label: 'Rules' }, { id: 'homebrew', label: 'My homebrew' },
];
/** Not a tab any more, but bookmarks and old links still open it. */
const HIDDEN_TABS: Tab[] = ['conditions'];

function qs(params: Record<string, string | number | boolean | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

function levelLabel(n: number) {
  return n === 0 ? 'Cantrip' : `Level ${n}`;
}

/** Packs and homebrew are labelled User-created next to the name. App-made (the built-in food) has no badge, by the
 * owner's choice: it is a tag you filter by (Source › App-made), and the entry's details still say where it came from. */
function SourceBadge({ source, user }: { source: string; user: boolean }) {
  if (!user) return null;
  return <span className="chip text-xs" title={source.startsWith('Homebrew') ? 'Made in the Library (My homebrew)' : `From your content pack “${source}”`}>User-created · {source}</span>;
}

/** A labelled select whose first option means "any". */
function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  const id = useId();
  return (
    <div className="min-w-[9rem]">
      <label className="label" htmlFor={id}>{label}</label>
      <select id={id} className="field mt-1" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Any</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

function Search({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const id = useId();
  return (
    <div className="min-w-[12rem] flex-1">
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} type="search" className="field mt-1" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Name…" />
    </div>
  );
}

const yesNo = [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }];

export default function CompendiumPage() {
  const { tab = 'creatures' } = useParams();
  const nav = useNavigate();
  const filters = useQuery<CompendiumFilters>('/api/compendium/filters').data;
  const current: Tab = TABS.find((t) => t.id === tab)?.id ?? HIDDEN_TABS.find((t) => t === tab) ?? 'creatures';
  const marks = useBookmarks().data;
  return (
    <Marks.Provider value={marks}>
    <div className="space-y-4">
      <PageHeader title="Library" subtitle="Creatures, spells, weapons, items (mundane and wondrous), potions, food and rules from the 2024 SRD (SRD 5.2.1), the app’s own food and drink, plus your own content packs and homebrew."
        actions={current !== 'rules' && <Link className="btn btn-primary" to={`/compendium/homebrew/new?kind=${newKind(current)}`}>New homebrew</Link>} />
      <Tabs label="Library sections" tabs={TABS} value={current} onChange={(t) => nav(`/compendium/${t}`)} />
      {current === 'rules' ? <QuickRules /> : !filters ? <Loading /> : current === 'spells' ? <Spells f={filters} /> : current === 'weapons' ? <Weapons f={filters} />
        : current === 'creatures' ? <Creatures f={filters} />
        : current === 'items' ? <Items f={filters} />
        : current === 'food' ? <Food f={filters} />
        : current === 'homebrew' ? <MyHomebrew />
        : current === 'potions' ? <Potions f={filters} /> : <Conditions />}
      {current !== 'rules' && <Packs />}
    </div>
    </Marks.Provider>
  );
}

type QuickRule = { name: string; group: string; body: string; source: string; keywords: string };

function QuickRules() {
  const { data, error } = useQuery<QuickRule[]>('/api/compendium/rules');
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  const words = query.toLowerCase().trim().split(/\s+/);
  const rows = data.filter(rule => (!group || rule.group === group)
    && words.every(word => [rule.name, rule.keywords, rule.body].some(value => value.toLowerCase().includes(word))));
  const groups = [...new Set(data.map(r => r.group))];
  return (
    <Section title="Rules quick reference">
      <div className="mb-3 flex flex-wrap gap-3">
        <label className="min-w-48 flex-1">
          <span className="label">Search rules</span>
          <input className="field mt-1" type="search" placeholder="Running, initiative, Help action..." value={query} onChange={e => setQuery(e.target.value)} />
        </label>
        <Pick label="Topic" value={group} onChange={setGroup} options={groups.map(value => ({ value, label: value }))} />
      </div>
      {!rows.length && <p role="status">No matching rules. Try a shorter search or choose Any topic.</p>}
      {rows.map(r => (
        <details key={r.name} className="border-t border-rule">
          <summary className="cursor-pointer py-3 font-semibold text-accent">
            {r.name}{r.name === 'Dash' ? ' (running)' : r.name === 'Help' ? ' action' : ''}
            <span className="float-right text-sm font-normal text-ink-soft">{r.group}</span>
          </summary>
          <Markdown text={r.body} />
          <p className="my-3 text-sm text-ink-soft">SRD 5.2.1 ? {r.source}</p>
        </details>
      ))}
    </Section>
  );
}

/** Which homebrew kind a Library tab makes: potions and food are items. */
function newKind(tab: Tab) {
  return tab === 'creatures' || tab === 'spells' || tab === 'weapons' ? tab : 'items';
}

/** Library › My homebrew: everything this account made, with links to edit, and buttons to start a new one. */
function MyHomebrew() {
  const q = useQuery<HomebrewEntry[]>('/api/homebrew');
  return (
    <Section title={`My homebrew${q.data ? ` (${q.data.length})` : ''}`} actions={HOMEBREW_KINDS.map((k) => (
      <Link key={k.id} className="btn" to={`/compendium/homebrew/new?kind=${k.id}`}>New {k.one}</Link>
    ))}>
      <p className="mb-3 text-sm text-ink-soft">
        Make your own creatures, spells, weapons and items, blank or by copying any Library entry (open an entry and press “Copy as homebrew”).
        Homebrew is labelled User-created. You, the people in your campaigns (your DM and fellow players) and your friends see it in the Library; only you can change it.
        It stays in this app’s database on the computer running it.
      </p>
      {q.error && <ErrorText>{q.error}</ErrorText>}
      {!q.data ? <Loading /> : !q.data.length ? <p className="text-ink-soft">You haven’t made any homebrew yet.</p> : (
        <ul className="divide-y divide-rule" aria-label="My homebrew">
          {q.data.map((e) => (
            <li key={e.id} className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 py-2">
              <span><strong>{e.name}</strong> <span className="text-sm text-ink-soft">{HOMEBREW_KINDS.find((k) => k.id === e.kind)?.one}</span></span>
              <span className="flex gap-2">
                <Link className="btn" to={`/compendium/${e.kind}`}>View in Library</Link>
                <Link className="btn btn-primary" to={`/compendium/homebrew/${e.id}`} aria-label={`Edit ${e.name}`}>Edit</Link>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// --- Library tables: one column per attribute, a Sort by menu and sortable column headers, and a Source filter. ---

/** Fields every Library row has. */
interface LibRow { key: string; name: string; source: string; user_created: boolean }

/** One column. `sort` names the back end's sort key (sort=<key> is low to high, sort=-<key> high to low) and `order`
 * says how the two directions read in the Sort by menu. Columns without `phone` are hidden on phones. */
interface Col<R> { id: string; label: string; cell: (r: R) => ReactNode; sort?: string; order?: [string, string]; phone?: boolean; num?: boolean }

const AZ: [string, string] = ['A to Z', 'Z to A'];
const LOW: [string, string] = ['low to high', 'high to low'];
const LIGHT: [string, string] = ['lightest first', 'heaviest first'];
const gp = (v: number | null | undefined) => (v != null ? `${v} GP` : '—');
const lb = (v: number | null | undefined) => (v != null ? `${v} lb.` : '—');
const dash = (v: ReactNode) => (v === '' || v == null || v === false ? '—' : v);
const valueCol = <R extends { cost_gp: number | null }>(phone = true): Col<R> => ({ id: 'value', label: 'Value', sort: 'value', order: LOW, phone, num: true, cell: (r) => gp(r.cost_gp) });
const weightCol = <R extends { weight: number | null }>(phone = true): Col<R> => ({ id: 'weight', label: 'Weight', sort: 'weight', order: LIGHT, phone, num: true, cell: (r) => lb(r.weight) });

/** The Sort by menu: every sortable column, both ways. Always shown, so phones (where some columns are hidden) can
 * sort by them too. */
function SortBy<R>({ cols, value, onChange }: { cols: Col<R>[]; value: string; onChange: (v: string) => void }) {
  const id = useId();
  const all: Col<R>[] = [{ id: 'name', label: 'Name', sort: 'name', order: AZ, cell: () => null }, ...cols];
  return (
    <div className="min-w-[11rem]">
      <label className="label" htmlFor={id}>Sort by</label>
      <select id={id} className="field mt-1" value={value} onChange={(e) => onChange(e.target.value)}>
        {all.filter((c) => c.sort).flatMap((c) => [
          <option key={c.sort} value={c.sort}>{c.label} ({c.order![0]})</option>,
          <option key={`-${c.sort}`} value={`-${c.sort}`}>{c.label} ({c.order![1]})</option>,
        ])}
      </select>
    </div>
  );
}

/** Source filter: SRD 5.2.1, App-made (only where there is any), User-created (all of it) or one pack or homebrew
 * source. Values starting "o:" are an origin; the rest are a source name. */
function SourcePick({ f, value, onChange, app }: { f: CompendiumFilters; value: string; onChange: (v: string) => void; app?: boolean }) {
  const own = f.sources.filter((s) => s !== 'SRD 5.2.1');
  return <Pick label="Source" value={value} onChange={onChange} options={[
    { value: 'o:srd', label: 'SRD 5.2.1' },
    ...(app ? [{ value: 'o:app', label: 'App-made' }] : []),
    { value: 'o:custom', label: 'User-created (all)' },
    ...own.map((s) => ({ value: s, label: `User-created: ${s}` })),
  ]} />;
}

/** The query parameters for a Source filter value. */
function sourceParams(v: string) {
  return v.startsWith('o:') ? { origin: v.slice(2) } : { source: v };
}

function SortHeader<R>({ c, sort, onSort, className }: { c: Col<R>; sort: string; onSort: (v: string) => void; className: string }) {
  const on = sort === c.sort ? 'ascending' : sort === `-${c.sort}` ? 'descending' : undefined;
  if (!c.sort) return <th scope="col" className={`${className} px-2 py-2`}>{c.label}</th>;
  return (
    <th scope="col" className={className} aria-sort={on ?? 'none'}>
      <button type="button" className={`flex min-h-[44px] w-full items-center gap-1 ${c.id === 'name' ? 'pr-2' : 'justify-center px-2'} ${on ? 'text-ink' : ''}`}
        onClick={() => onSort(on === 'ascending' ? `-${c.sort}` : c.sort!)}
        title={`Sort by ${c.label.toLowerCase()} (${(on === 'ascending' ? c.order![1] : c.order![0])})`}>
        {c.label}<span aria-hidden="true" className="w-3 text-xs">{on === 'ascending' ? '▲' : on === 'descending' ? '▼' : ''}</span>
      </button>
    </th>
  );
}

/** A Library list as a table: the name (opens the full entry in place), one column per attribute, and a bookmark star. */
function LibraryTable<R extends LibRow>({ label, kind, rows, cols, sort, onSort, mark, group }: {
  label: string; kind: BookmarkKind; rows: R[]; cols: Col<R>[]; sort: string; onSort: (v: string) => void;
  /** Something to show right after the name, such as the spell concentration mark. */
  mark?: (r: R) => ReactNode;
  /** When given, a heading row starts each run of rows with the same group (the rows come sorted by it). */
  group?: (r: R) => string;
}) {
  const nameCol: Col<R> = { id: 'name', label: 'Name', sort: 'name', order: AZ, phone: true, cell: () => null };
  const hide = (c: Col<R>) => (c.phone ? '' : 'hidden md:table-cell');
  // Headings only once the rows really come in group order (not while the previous sort's rows still show).
  const runs = group ? rows.filter((r, i) => i === 0 || group(rows[i - 1]!) !== group(r)).length : 0;
  const grouped = group && runs === new Set(rows.map(group)).size ? group : undefined;
  return (
    <div className="-mx-3 overflow-x-auto px-3 md:mx-0 md:px-0">
      <table className="w-full border-collapse text-sm" aria-label={label}>
        <thead className="text-left text-xs font-semibold text-ink-soft">
          <tr className="border-b border-rule">
            <SortHeader c={nameCol} sort={sort} onSort={onSort} className="" />
            {cols.map((c) => <SortHeader key={c.id} c={c} sort={sort} onSort={onSort} className={`${hide(c)} text-center`} />)}
            <th scope="col" className="w-11"><span className="sr-only">Bookmark</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const g = grouped?.(r);
            const head = grouped && (i === 0 || grouped(rows[i - 1]!) !== g);
            return (
              <Fragment key={r.key}>
                {head && (
                  <tr className="border-b border-rule bg-paper-2/60">
                    <th scope="rowgroup" colSpan={cols.length + 2} className="px-2 py-2 text-left text-xs font-semibold uppercase tracking-wide text-ink-soft">
                      {g || 'No type'} <span className="font-normal normal-case">({rows.filter((x) => grouped!(x) === g).length})</span>
                    </th>
                  </tr>
                )}
                <TableRow kind={kind} r={r} cols={cols} hide={hide} mark={mark} />
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function TableRow<R extends LibRow>({ kind, r, cols, hide, mark }: { kind: BookmarkKind; r: R; cols: Col<R>[]; hide: (c: Col<R>) => string; mark?: (r: R) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const marks = useContext(Marks);
  return (
    <>
      <tr className={`align-middle ${open ? '' : 'border-b border-rule'}`}>
        <th scope="row" className="py-0 pr-2 text-left font-normal">
          <button className="min-h-[44px] w-full py-2 text-left font-semibold" aria-expanded={open} onClick={() => setOpen(!open)}>
            {r.name}{mark?.(r)} <SourceBadge source={r.source} user={r.user_created} />
          </button>
        </th>
        {cols.map((c) => <td key={c.id} className={`px-2 py-2 text-center ${hide(c)} ${c.num ? 'whitespace-nowrap tabular-nums' : ''}`}>{dash(c.cell(r))}</td>)}
        <td className="w-11 p-0"><BookmarkButton kind={kind} k={r.key} name={r.name} marks={marks} /></td>
      </tr>
      {open && (
        <tr className="border-b border-rule">
          <td colSpan={cols.length + 2} className="pb-3">
            <div className={kind === 'creatures' ? 'py-2 text-sm' : 'rounded-lg border border-rule bg-paper-2/40 p-3 text-sm'}><EntryDetail kind={kind} k={r.key} /></div>
          </td>
        </tr>
      )}
    </>
  );
}

const SPELL_COLS: Col<SpellRow>[] = [
  { id: 'level', label: 'Level', sort: 'level', order: LOW, phone: true, cell: (s) => levelLabel(s.level) },
  { id: 'school', label: 'School', phone: true, cell: (s) => s.school },
  { id: 'time', label: 'Casting time', cell: (s) => s.casting_time },
  { id: 'range', label: 'Range', cell: (s) => s.range },
  { id: 'duration', label: 'Duration', cell: (s) => s.duration },
  { id: 'ritual', label: 'Ritual', cell: (s) => (s.ritual ? 'Ritual' : '') },
];

/** The concentration mark after a spell's name (the owner's choice, in place of a Concentration column). */
function ConcentrationMark() {
  return (
    <span className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded-full border border-current align-middle text-[0.7rem] font-bold leading-none text-accent" title="Concentration">
      <span aria-hidden="true">C</span><span className="sr-only">(Concentration)</span>
    </span>
  );
}

function Spells({ f }: { f: CompendiumFilters }) {
  const [q, setQ] = useState('');
  const [level, setLevel] = useState('');
  const [school, setSchool] = useState('');
  const [cls, setCls] = useState('');
  const [conc, setConc] = useState('');
  const [ritual, setRitual] = useState('');
  const [source, setSource] = useState('');
  const [sort, setSort] = useState('name');
  const query = useDeferredValue(qs({ q, level, school, cls, concentration: conc, ritual, ...sourceParams(source), sort }));
  const rows = useQuery<SpellRow[]>(`/api/compendium/spells${query}`);
  return (
    <Section title={`Spells${rows.data ? ` (${rows.data.length})` : ''}`}>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Search label="Search spells" value={q} onChange={setQ} />
        <Pick label="Level" value={level} onChange={setLevel} options={f.spell_levels.map((n) => ({ value: String(n), label: levelLabel(n) }))} />
        <Pick label="School" value={school} onChange={setSchool} options={f.schools.map((s) => ({ value: s, label: s }))} />
        <Pick label="Class" value={cls} onChange={setCls} options={f.classes.map((s) => ({ value: s, label: s }))} />
        <Pick label="Concentration" value={conc} onChange={setConc} options={yesNo} />
        <Pick label="Ritual" value={ritual} onChange={setRitual} options={yesNo} />
        <SourcePick f={f} value={source} onChange={setSource} />
        <SortBy cols={SPELL_COLS} value={sort} onChange={setSort} />
      </div>
      {rows.error && <ErrorText>{rows.error}</ErrorText>}
      {!rows.data ? <Loading /> : !rows.data.length ? <p className="text-ink-soft">No spells match.</p>
        : <>
          <p className="mb-1 text-xs text-ink-soft"><ConcentrationMark /> after a name means the spell needs Concentration.</p>
          <LibraryTable label="Spells" kind="spells" rows={rows.data} cols={SPELL_COLS} sort={sort} onSort={setSort} mark={(r) => r.concentration && <ConcentrationMark />} />
        </>}
    </Section>
  );
}

const WEAPON_COLS: Col<WeaponRow>[] = [
  { id: 'damage', label: 'Damage', phone: true, cell: (w) => `${w.damage} ${w.damage_type}`.trim() },
  { id: 'category', label: 'Category', cell: (w) => w.category },
  { id: 'mastery', label: 'Mastery', cell: (w) => w.mastery },
  { id: 'properties', label: 'Properties', cell: (w) => w.properties.join(', ') },
  valueCol<WeaponRow>(), weightCol<WeaponRow>(false),
];

function Weapons({ f }: { f: CompendiumFilters }) {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [prop, setProp] = useState('');
  const [mastery, setMastery] = useState('');
  const [source, setSource] = useState('');
  const [sort, setSort] = useState('name');
  const query = useDeferredValue(qs({ q, category, prop, mastery, ...sourceParams(source), sort }));
  const rows = useQuery<WeaponRow[]>(`/api/compendium/weapons${query}`);
  return (
    <Section title={`Weapons${rows.data ? ` (${rows.data.length})` : ''}`}>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Search label="Search weapons" value={q} onChange={setQ} />
        <Pick label="Category" value={category} onChange={setCategory} options={[{ value: 'Simple', label: 'Simple' }, { value: 'Martial', label: 'Martial' }]} />
        <Pick label="Property" value={prop} onChange={setProp} options={f.weapon_properties.map((p) => ({ value: p, label: p }))} />
        <Pick label="Mastery" value={mastery} onChange={setMastery} options={f.masteries.map((p) => ({ value: p, label: p }))} />
        <SourcePick f={f} value={source} onChange={setSource} />
        <SortBy cols={WEAPON_COLS} value={sort} onChange={setSort} />
      </div>
      {rows.error && <ErrorText>{rows.error}</ErrorText>}
      {!rows.data ? <Loading /> : !rows.data.length ? <p className="text-ink-soft">No weapons match.</p>
        : <LibraryTable label="Weapons" kind="weapons" rows={rows.data} cols={WEAPON_COLS} sort={sort} onSort={setSort} />}
    </Section>
  );
}

const CREATURE_COLS: Col<CreatureRow>[] = [
  { id: 'cr', label: 'CR', sort: 'cr', order: LOW, phone: true, num: true, cell: (c) => c.cr },
  { id: 'type', label: 'Type', sort: 'type', order: AZ, cell: (c) => c.type },
  { id: 'size', label: 'Size', cell: (c) => c.size },
  { id: 'ac', label: 'AC', sort: 'ac', order: LOW, phone: true, num: true, cell: (c) => c.armor_class },
  { id: 'hp', label: 'HP', sort: 'hp', order: LOW, phone: true, num: true, cell: (c) => c.hit_points },
];

function Creatures({ f }: { f: CompendiumFilters }) {
  const [q, setQ] = useState('');
  const [crMin, setCrMin] = useState('');
  const [crMax, setCrMax] = useState('');
  const [type, setType] = useState('');
  const [size, setSize] = useState('');
  const [source, setSource] = useState('');
  const [sort, setSort] = useState('name');
  const query = useDeferredValue(qs({ q, cr_min: crMin, cr_max: crMax, type, size, ...sourceParams(source), sort }));
  const rows = useQuery<CreatureRow[]>(`/api/compendium/creatures${query}`);
  const crs = f.challenge_ratings.map((c) => ({ value: c, label: c }));
  return (
    <Section title={`Creatures${rows.data ? ` (${rows.data.length})` : ''}`}>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Search label="Search creatures" value={q} onChange={setQ} />
        <Pick label="CR from" value={crMin} onChange={setCrMin} options={crs} />
        <Pick label="CR to" value={crMax} onChange={setCrMax} options={crs} />
        <Pick label="Type" value={type} onChange={setType} options={f.creature_types.map((t) => ({ value: t, label: t }))} />
        <Pick label="Size" value={size} onChange={setSize} options={f.sizes.map((t) => ({ value: t, label: t }))} />
        <SourcePick f={f} value={source} onChange={setSource} />
        <SortBy cols={CREATURE_COLS} value={sort} onChange={setSort} />
      </div>
      {rows.error && <ErrorText>{rows.error}</ErrorText>}
      {!rows.data ? <Loading /> : !rows.data.length ? <p className="text-ink-soft">{f.creature_types.length ? 'No creatures match.' : 'No creatures yet.'}</p>
        : <LibraryTable label="Creatures" kind="creatures" rows={rows.data} cols={CREATURE_COLS} sort={sort} onSort={setSort}
            group={sort.replace(/^-/, '') === 'type' ? (c) => c.type : undefined} />}
    </Section>
  );
}

function Line({ label, value }: { label: string; value: string | number | null | undefined }) {
  if (value === '' || value == null) return null;
  return <p><strong>{label}</strong> {value}</p>;
}

function Entries({ title, items }: { title: string; items: StatblockEntry[] }) {
  if (!items.length) return null;
  return (
    <section className="mt-3">
      <h4 className="border-b border-rule font-display text-base font-semibold">{title}</h4>
      <ul className="mt-1 space-y-2">
        {items.map((e, i) => (
          <li key={e.name + i}>
            <strong><em>{e.name}{e.usage && ` (${e.usage})`}.</em></strong>{' '}
            <Markdown className="inline [&>*:first-child]:inline" text={e.desc} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A full stat block, laid out like the SRD 5.2.1 ones. All numbers come from the back end. */
/** Item artwork from a content pack. */
function PackPicture({ src, alt }: { src: string; alt: string }) {
  return <img src={`${API_BASE}${src}`} alt={alt} loading="lazy" className="mb-2 max-h-64 max-w-full rounded-lg border border-rule object-contain" />;
}

function StatblockView({ d }: { d: CreatureDetail }) {
  const xp = d.experience_points != null ? `XP ${d.experience_points.toLocaleString()}; ` : '';
  const senses = [d.senses, d.passive_perception != null && `Passive Perception ${d.passive_perception}`].filter(Boolean).join('; ');
  return (
    <article className="flow-root" aria-label={`${d.name} stat block`}>
      {d.portrait && (
        <img src={`${API_BASE}${d.portrait}`} alt={`Portrait of ${d.name}`} loading="lazy"
          className="float-right mb-2 ml-[4%] max-h-36 w-[38%] object-contain sm:max-h-80 sm:w-[46%]" />
      )}
      <p className="italic">{[`${d.size} ${d.type}`, d.alignment && cap(d.alignment)].filter(Boolean).join(', ')}</p>
      <div className="mt-2 space-y-0.5">
        <p><strong>AC</strong> {d.armor_class}{d.armor_detail && ` (${d.armor_detail})`} <strong className="ml-3">Initiative</strong> {d.initiative}</p>
        <p><strong>HP</strong> {d.hit_points}{d.hit_dice && ` (${d.hit_dice})`}</p>
        <p><strong>Speed</strong> {d.speed}</p>
      </div>
      <table className={`mt-2 w-full max-w-md text-center tabular-nums ${d.portrait ? 'clear-right sm:clear-none sm:w-1/2' : ''}`}>
        <caption className="sr-only">Ability scores, modifiers and saving throws</caption>
        <thead><tr className="text-xs text-ink-soft"><th scope="col" className="text-left">Ability</th><th scope="col">Score</th><th scope="col">Mod</th><th scope="col">Save</th></tr></thead>
        <tbody>
          {d.abilities.map((a) => (
            <tr key={a.ability} className="border-t border-rule">
              <th scope="row" className="text-left font-semibold"><abbr title={cap(a.ability)}>{a.abbr}</abbr></th>
              <td>{a.score}</td><td>{a.mod}</td><td>{a.save}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 space-y-0.5">
        <Line label="Skills" value={d.skills.join(', ')} />
        <Line label="Vulnerabilities" value={d.vulnerabilities} />
        <Line label="Resistances" value={d.resistances} />
        <Line label="Immunities" value={d.immunities} />
        <Line label="Senses" value={senses} />
        <Line label="Languages" value={d.languages || 'None'} />
        <Line label="CR" value={`${d.cr} (${xp}PB ${d.proficiency_bonus})`} />
        <Line label="Source" value={d.user_created ? `User-created (${d.source})` : d.source} />
      </div>
      <div className="clear-right" />
      <Entries title="Traits" items={d.traits} />
      <Entries title="Actions" items={d.actions} />
      <Entries title="Bonus Actions" items={d.bonus_actions} />
      <Entries title="Reactions" items={d.reactions} />
      <Entries title="Legendary Actions" items={d.legendary_actions} />
    </article>
  );
}

/** DMs can drop a compendium creature into one of their campaigns as an NPC (hostile by default). */
function AddToCampaign({ c }: { c: CreatureDetail }) {
  const { me } = useAuth();
  const campaigns = (me?.campaigns ?? []).filter((x) => x.role === 'dm');
  const [cid, setCid] = useState('');
  const [added, setAdded] = useState('');
  const m = useMutation();
  const id = useId();
  const first = campaigns[0];
  if (!first) return null;
  const target = cid || String(first.id);
  const add = async () => {
    const npc = await m.run(() => post<Npc>(`/api/campaigns/${target}/npcs/from-statblock`, { statblock_key: c.key }));
    if (npc) setAdded(`Added ${npc.name} to ${campaigns.find((x) => String(x.id) === target)?.name ?? 'the campaign'} as an NPC.`);
  };
  return (
    <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-rule pt-3">
      {campaigns.length > 1 && (
        <div className="min-w-[10rem]">
          <label className="label" htmlFor={id}>Campaign</label>
          <select id={id} className="field mt-1" value={target} onChange={(e) => { setCid(e.target.value); setAdded(''); }}>
            {campaigns.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </div>
      )}
      <button className="btn" disabled={m.busy} onClick={() => void add()}>
        Add to {campaigns.length > 1 ? 'campaign' : first.name} as NPC
      </button>
      <p role="status" className="text-sm">{added}</p>
      <ErrorText>{m.error}</ErrorText>
    </div>
  );
}

const KIND_SHORT: Record<ItemKind, string> = { mundane: 'Mundane', wondrous: 'Wondrous', magic: 'Magic' };
const ITEM_COLS: Col<ItemRow>[] = [
  { id: 'kind', label: 'Kind', cell: (i) => KIND_SHORT[i.kind] },
  { id: 'category', label: 'Category', cell: (i) => (i.category !== 'Wondrous Item' ? i.category : '') },
  { id: 'rarity', label: 'Rarity', cell: (i) => i.rarity },
  valueCol<ItemRow>(), weightCol<ItemRow>(),
  { id: 'attune', label: 'Attunement', cell: (i) => (i.requires_attunement ? 'Required' : '') },
];

/** Items: mundane equipment, wondrous items and other magic items, with quick buttons for the kind. */
function Items({ f }: { f: CompendiumFilters }) {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [category, setCategory] = useState('');
  const [rarity, setRarity] = useState('');
  const [source, setSource] = useState('');
  const [sort, setSort] = useState('name');
  const query = useDeferredValue(qs({ q, kind, category, rarity: kind === 'mundane' ? '' : rarity, ...sourceParams(source), sort }));
  const rows = useQuery<ItemRow[]>(`/api/compendium/items${query}`);
  const shown = rows.data?.slice(0, 300);
  return (
    <Section title={`Items${rows.data ? ` (${rows.data.length})` : ''}`}>
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Kind of item">
        {[{ value: '', label: 'All items' }, ...f.item_kinds].map((k) => (
          <button key={k.value} type="button" className={`btn ${kind === k.value ? 'btn-primary' : ''}`} aria-pressed={kind === k.value}
            onClick={() => { setKind(k.value); setCategory(''); }}>{k.label === 'Wondrous item' ? 'Wondrous' : k.label}</button>
        ))}
      </div>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Search label="Search items" value={q} onChange={setQ} />
        <Pick label="Category" value={category} onChange={setCategory} options={f.item_categories.map((c) => ({ value: c, label: c }))} />
        {kind !== 'mundane' && <Pick label="Rarity" value={rarity} onChange={setRarity} options={f.item_rarities.map((r) => ({ value: r, label: r }))} />}
        <SourcePick f={f} value={source} onChange={setSource} app />
        <SortBy cols={ITEM_COLS} value={sort} onChange={setSort} />
      </div>
      {rows.error && <ErrorText>{rows.error}</ErrorText>}
      {!shown ? <Loading /> : !shown.length ? <p className="text-ink-soft">No items match.</p> : (
        <>
          <LibraryTable label="Items" kind="items" rows={shown} cols={ITEM_COLS} sort={sort} onSort={setSort} />
          {rows.data!.length > shown.length && <p className="mt-2 text-sm text-ink-soft">Showing the first {shown.length}. Search or filter to narrow the list.</p>}
        </>
      )}
    </Section>
  );
}

const FOOD_COLS: Col<ItemRow>[] = [
  { id: 'type', label: 'Food or drink', cell: (i) => i.category },
  { id: 'value', label: 'Value', sort: 'value', order: LOW, phone: true, num: true, cell: (i) => i.food?.price ?? gp(i.cost_gp) },
  weightCol<ItemRow>(),
  { id: 'keeps', label: 'Keeps', sort: 'keeps', order: ['longest first', 'shortest first'], phone: true, cell: (i) => i.food?.storage_label },
  { id: 'tags', label: 'Attributes', cell: (i) => i.food?.tags.join(', ') },
];

/** Library › Food: SRD Rations, the app's own food and drink (App-made, not SRD) and food or drink from your content packs. */
function Food({ f }: { f: CompendiumFilters }) {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [storage, setStorage] = useState('');
  const [tag, setTag] = useState('');
  const [source, setSource] = useState('');
  const [sort, setSort] = useState('name');
  const query = useDeferredValue(qs({ q, food: true, category, storage, tag, ...sourceParams(source), sort }));
  const rows = useQuery<ItemRow[]>(`/api/compendium/items${query}`);
  return (
    <Section title={`Food and drink${rows.data ? ` (${rows.data.length})` : ''}`}>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Search label="Search food" value={q} onChange={setQ} />
        <Pick label="Food or drink" value={category} onChange={setCategory} options={[{ value: 'Food', label: 'Food' }, { value: 'Drink', label: 'Drink' }]} />
        <Pick label="Keeps" value={storage} onChange={setStorage} options={f.food_storage.map((s) => ({ value: s.id, label: s.name }))} />
        <Pick label="Attribute" value={tag} onChange={setTag} options={f.food_tags.map((t) => ({ value: t.name, label: t.name }))} />
        <SourcePick f={f} value={source} onChange={setSource} app />
        <SortBy cols={FOOD_COLS} value={sort} onChange={setSort} />
      </div>
      {rows.error && <ErrorText>{rows.error}</ErrorText>}
      {!rows.data ? <Loading /> : !rows.data.length ? <p className="text-ink-soft">No food matches.</p>
        : <LibraryTable label="Food" kind="items" rows={rows.data} cols={FOOD_COLS} sort={sort} onSort={setSort} />}
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm text-ink-soft">
        {f.food_storage.map((s) => <Fragment key={s.id}><dt className="font-semibold">{s.name}</dt><dd>{s.description}</dd></Fragment>)}
      </dl>
      <p className="mt-2 text-sm text-ink-soft">Rations are SRD 5.2.1. The rest of the built-in food and drink was written for this app (Source › App-made finds it): the prices of ale, bread, cheese, meals and wine come from the SRD 5.2.1 Food, Drink, and Lodging table, the rest are house prices. Add more as homebrew (<Link className="underline" to="/compendium/homebrew/new?kind=items">New homebrew</Link>, type Food or Drink) or in a content pack; they show here, labelled User-created.</p>
    </Section>
  );
}

const POTION_COLS: Col<PotionRow>[] = [
  { id: 'rarity', label: 'Rarity', phone: true, cell: (p) => p.rarity },
  valueCol<PotionRow>(), weightCol<PotionRow>(false),
  { id: 'attune', label: 'Attunement', cell: (p) => (p.requires_attunement ? 'Required' : '') },
];

function Potions({ f }: { f: CompendiumFilters }) {
  const [q, setQ] = useState('');
  const [rarity, setRarity] = useState('');
  const [source, setSource] = useState('');
  const [sort, setSort] = useState('name');
  const query = useDeferredValue(qs({ q, rarity, ...sourceParams(source), sort }));
  const rows = useQuery<PotionRow[]>(`/api/compendium/potions${query}`);
  return (
    <Section title={`Potions${rows.data ? ` (${rows.data.length})` : ''}`}>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Search label="Search potions" value={q} onChange={setQ} />
        <Pick label="Rarity" value={rarity} onChange={setRarity} options={f.potion_rarities.map((r) => ({ value: r, label: r }))} />
        <SourcePick f={f} value={source} onChange={setSource} />
        <SortBy cols={POTION_COLS} value={sort} onChange={setSort} />
      </div>
      {rows.error && <ErrorText>{rows.error}</ErrorText>}
      {!rows.data ? <Loading /> : !rows.data.length ? <p className="text-ink-soft">No potions match.</p>
        : <LibraryTable label="Potions" kind="potions" rows={rows.data} cols={POTION_COLS} sort={sort} onSort={setSort} />}
    </Section>
  );
}

function Conditions() {
  const [q, setQ] = useState('');
  const query = useDeferredValue(qs({ q }));
  const rows = useQuery<ConditionRow[]>(`/api/compendium/conditions${query}`);
  return (
    <Section title={`Conditions${rows.data ? ` (${rows.data.length})` : ''}`}>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Search label="Search conditions" value={q} onChange={setQ} />
      </div>
      {rows.error && <ErrorText>{rows.error}</ErrorText>}
      {!rows.data ? <Loading /> : !rows.data.length ? <p className="text-ink-soft">No conditions match.</p> : (
        <ul className="divide-y divide-rule" aria-label="Conditions">
          {rows.data.map((c) => <EntryRow key={c.key} kind="conditions" k={c.key} name={c.name} />)}
        </ul>
      )}
    </Section>
  );
}

const KIND_LABELS: Record<BookmarkKind, string> = { spells: 'Spells', weapons: 'Weapons', creatures: 'Creatures', items: 'Items', potions: 'Potions', conditions: 'Conditions' };

/** The signed-in account's compendium bookmarks (any kind of entry). They're listed in the Bookmarks tab of Notes. */
function useBookmarks() {
  return useQuery<Bookmark[]>('/api/compendium/bookmarks');
}

/** Fetched once per page and shared by every row (the query layer has no cache). */
const Marks = createContext<Bookmark[] | undefined>(undefined);

function BookmarkButton({ kind, k, name, marks }: { kind: BookmarkKind; k: string; name: string; marks?: Bookmark[] }) {
  const m = useMutation();
  const on = !!marks?.some((b) => b.kind === kind && b.key === k);
  const toggle = () => void m.run(() => on
    ? del(`/api/compendium/bookmarks/${kind}/${encodeURIComponent(k)}`)
    : post('/api/compendium/bookmarks', { kind, key: k }));
  return (
    <button type="button" className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${on ? 'text-accent' : 'text-ink-soft hover:text-ink'}`}
      aria-pressed={on} aria-label={`Bookmark ${name}`} title={m.error || (on ? 'Bookmarked (in Notes › Bookmarks)' : 'Bookmark')} disabled={m.busy || !marks} onClick={toggle}>
      <Icon name="star" className={on ? 'fill-current' : ''} />
    </button>
  );
}

/** One compendium entry: a row that opens to show the full entry, with a bookmark button. */
function EntryRow({ kind, k, name, badge, summary }: { kind: BookmarkKind; k: string; name: string; badge?: ReactNode; summary?: string }) {
  const [open, setOpen] = useState(false);
  const marks = useContext(Marks);
  return (
    <li>
      <div className="flex items-center gap-1">
        <button className="flex min-h-[44px] flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="font-semibold">{name} {badge}</span>
          {summary && <span className="text-sm text-ink-soft">{summary}</span>}
        </button>
        <BookmarkButton kind={kind} k={k} name={name} marks={marks} />
      </div>
      {open && <div className="mb-3 rounded-lg border border-rule bg-paper-2/40 p-3 text-sm"><EntryDetail kind={kind} k={k} /></div>}
    </li>
  );
}

function Source({ d }: { d: { source: string; user_created?: boolean } }) {
  return <><dt className="font-semibold">Source</dt><dd>{d.user_created ? `User-created (${d.source})` : d.source}</dd></>;
}

/** "Copy as homebrew" on every entry (but conditions), and "Edit" on your own homebrew. */
function HomebrewActions({ kind, k, d }: { kind: BookmarkKind; k: string; d: { mine?: boolean; homebrew_id?: number | null } }) {
  if (kind === 'conditions') return null;
  const target = kind === 'potions' ? 'items' : kind;
  const src = kind === 'potions' ? '&src=potions' : '';
  return (
    <div className="mt-3 flex flex-wrap gap-2 border-t border-rule pt-3">
      <Link className="btn" to={`/compendium/homebrew/new?kind=${target}&from=${encodeURIComponent(k)}${src}`}>Copy as homebrew</Link>
      {d.mine && d.homebrew_id != null && <Link className="btn btn-primary" to={`/compendium/homebrew/${d.homebrew_id}`}>Edit</Link>}
    </div>
  );
}

/** The full text of one entry, fetched when opened, with the homebrew buttons under it. */
function EntryDetail({ kind, k }: { kind: BookmarkKind; k: string }) {
  const q = useQuery<{ mine?: boolean; homebrew_id?: number | null }>(`/api/compendium/${kind}/${encodeURIComponent(k)}`);
  return <><EntryText kind={kind} k={k} />{q.data && <HomebrewActions kind={kind} k={k} d={q.data} />}</>;
}

function EntryText({ kind, k }: { kind: BookmarkKind; k: string }) {
  const q = useQuery<SpellDetail & WeaponDetail & CreatureDetail & ItemDetail & ConditionRow>(`/api/compendium/${kind}/${encodeURIComponent(k)}`);
  const d = q.data;
  if (q.error) return <ErrorText>{q.error}</ErrorText>;
  if (!d) return <Loading />;
  if (kind === 'creatures') return <><StatblockView d={d} /><AddToCampaign c={d} /></>;
  if (kind === 'conditions') return <><Markdown text={d.description} /><p className="mt-2 text-ink-soft">Source: {d.source}</p></>;
  if (kind === 'spells') return (
    <>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="font-semibold">Casting time</dt><dd>{d.casting_time || '—'}</dd>
        <dt className="font-semibold">Range</dt><dd>{d.range || '—'}</dd>
        <dt className="font-semibold">Components</dt><dd>{d.components || '—'}</dd>
        <dt className="font-semibold">Duration</dt><dd>{[d.concentration && 'Concentration,', d.duration].filter(Boolean).join(' ') || '—'}</dd>
        {d.classes.length > 0 && <><dt className="font-semibold">Classes</dt><dd>{d.classes.join(', ')}</dd></>}
        {d.saving_throw && <><dt className="font-semibold">Save</dt><dd>{d.saving_throw}</dd></>}
        {d.damage && <><dt className="font-semibold">Damage</dt><dd>{d.damage} {d.damage_types.join(', ')}</dd></>}
        <Source d={d} />
      </dl>
      <Markdown className="mt-2" text={d.description} />
      {d.higher_levels && <p className="mt-2"><strong>Using a higher-level spell slot.</strong> {d.higher_levels}</p>}
    </>
  );
  if (kind === 'weapons') return (
    <>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt className="font-semibold">Damage</dt><dd>{d.damage} {d.damage_type}</dd>
        {d.range && <><dt className="font-semibold">Range</dt><dd>{d.range} ft.</dd></>}
        <dt className="font-semibold">Cost</dt><dd>{d.cost_gp != null ? `${d.cost_gp} GP` : '—'}</dd>
        <dt className="font-semibold">Weight</dt><dd>{d.weight != null ? `${d.weight} lb.` : '—'}</dd>
        <Source d={d} />
      </dl>
      {d.description && <Markdown className="mt-2" text={d.description} />}
      <ul className="mt-2 space-y-1">
        {d.property_details.map((p) => (
          <li key={p.name + p.detail}>
            <strong>{p.mastery ? `Mastery: ${p.name}` : p.name}{p.detail && ` (${p.detail})`}.</strong> {p.desc}
          </li>
        ))}
      </ul>
    </>
  );
  return (
    <>
      {d.picture && <PackPicture src={d.picture} alt={`Picture of ${d.name}`} />}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {d.kind_label && <><dt className="font-semibold">Kind</dt><dd>{d.kind_label}</dd></>}
        {d.category && <><dt className="font-semibold">Category</dt><dd>{d.category}</dd></>}
        {d.rarity && <><dt className="font-semibold">Rarity</dt><dd>{d.rarity}</dd></>}
        {d.requires_attunement && <><dt className="font-semibold">Attunement</dt><dd>Required{d.attunement_detail && ` (${d.attunement_detail})`}</dd></>}
        {d.cost_gp != null && <><dt className="font-semibold">Cost</dt><dd>{d.cost_gp} GP</dd></>}
        {d.weight != null && <><dt className="font-semibold">Weight</dt><dd>{d.weight} lb.</dd></>}
        {d.food && <><dt className="font-semibold">Keeps</dt><dd>{d.food.storage_label}{d.storage_detail && `: ${d.storage_detail}`}</dd></>}
        {d.food && d.food.tags.length > 0 && <><dt className="font-semibold">Attributes</dt><dd>{d.food.tags.join(', ')}</dd></>}
        {d.price_basis && <><dt className="font-semibold">Price from</dt><dd>{d.price_basis}</dd></>}
        <Source d={d} />
      </dl>
      <Markdown className="mt-2" text={d.description} />
    </>
  );
}

/** The Bookmarks tab of Notes: every bookmarked compendium entry, grouped by kind, opening in place. */
export function BookmarksList() {
  const q = useBookmarks();
  const marks = q.data;
  if (q.error) return <ErrorText>{q.error}</ErrorText>;
  if (!marks) return <Loading />;
  if (!marks.length) return (
    <Section title="Bookmarks">
      <p className="text-ink-soft">Nothing bookmarked yet. In the <Link className="underline" to="/compendium">Compendium</Link>, press the star next to any spell, weapon, creature, potion or condition to keep it here.</p>
    </Section>
  );
  const kinds = (Object.keys(KIND_LABELS) as BookmarkKind[]).filter((kind) => marks.some((b) => b.kind === kind));
  return (
    <Marks.Provider value={marks}>
    <div className="space-y-3">
      {kinds.map((kind) => (
        <Section key={kind} title={KIND_LABELS[kind]}>
          <ul className="divide-y divide-rule" aria-label={`Bookmarked ${KIND_LABELS[kind].toLowerCase()}`}>
            {marks.filter((b) => b.kind === kind).map((b) => <EntryRow key={b.key} kind={kind} k={b.key} name={b.name} />)}
          </ul>
        </Section>
      ))}
    </div>
    </Marks.Provider>
  );
}

function packSummary(c: Record<string, number>) {
  const labels: [string, string][] = [['spells', 'spells'], ['weapons', 'weapons'], ['items', 'items'], ['creatures', 'creatures'],
    ['calendars', 'calendars'], ['maps', 'maps'], ['trackers', 'trackers'], ['factions', 'factions'], ['commission_menus', 'commission menus'], ['bastion_rules', 'bastion rules'],
    ['creature_pictures', 'creature pictures']];
  return labels.filter(([k]) => c[k]).map(([k, l]) => `${c[k]} ${l}`).join(', ') || 'empty';
}

/** Personal content packs loaded on this server, any problems with them, and (for DMs) a reload button. */
function Packs() {
  const status = useQuery<PacksStatus>('/api/compendium/packs');
  const { isAnyDm } = useAuth();
  const m = useMutation();
  const data = status.data;
  if (!data) return null;
  return (
    <Section title="Your content packs" actions={isAnyDm && (
      <div className="flex flex-wrap gap-2">
        <Link className="btn" to="/account">Import a pack…</Link>
        <button className="btn" disabled={m.busy} onClick={() => void m.run(() => post('/api/compendium/packs/reload'))}>Reload packs</button>
      </div>
    )}>
      {!data.packs.length && !data.errors.length && (
        <p className="text-sm text-ink-soft">
          None loaded. To add your own spells, weapons, items, creatures, calendars, maps and factions (for example from books you own),
          import a <code>.tabletpack</code> file in Account settings › Import &amp; export, or put a pack file in <code>backend/var/packs/</code> on the computer running the app.
          See <code>content-packs.example/README.md</code> for the format.
        </p>
      )}
      <p className="text-sm text-ink-soft">Packs stay on the computer running the app and are never uploaded anywhere else.</p>
      <ul className="mt-2 space-y-1 text-sm">
        {data.packs.map((p) => (
          <li key={p.key} className="flex flex-wrap items-center gap-2">
            <span><strong>{p.name}</strong> ({p.file}): {packSummary(p.counts)}</span>
            {isAnyDm && <button className="btn btn-ghost text-bad" disabled={m.busy} onClick={() => {
              if (confirm(`Remove the pack “${p.name}” from this server? This deletes ${p.file}.`)) void m.run(() => del(`/api/compendium/packs/${p.key}`));
            }}>Remove</button>}
          </li>
        ))}
      </ul>
      {data.errors.map((e) => (
        <div key={e.file} role="alert" className="mt-2 text-sm">
          <p className="font-semibold text-bad">{e.file} didn’t load:</p>
          <pre className="whitespace-pre-wrap text-xs">{e.error}</pre>
        </div>
      ))}
      <ErrorText>{m.error}</ErrorText>
    </Section>
  );
}
