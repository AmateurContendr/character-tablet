import { createContext, Fragment, type ReactNode, useContext, useDeferredValue, useId, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { del, post, useMutation, useQuery } from '@/api/client';
import type { Bookmark, BookmarkKind, CompendiumFilters, HomebrewEntry, ConditionRow, CreatureDetail, CreatureRow, ItemDetail, ItemRow, Npc, PacksStatus, PotionRow, StatblockEntry, SpellDetail, SpellRow, WeaponDetail, WeaponRow } from '@/api/types';
import { useAuth } from '@/ui/auth';
import { cap, ErrorText, Loading, Section, Tabs } from '@/ui/components/common';
import { API_BASE } from '@/config';
import { Icon } from '@/ui/components/Icon';
import { Markdown } from '@/ui/components/Markdown';
import { PageHeader } from '@/ui/components/PageHeader';
import { HOMEBREW_KINDS } from './HomebrewEditorPage';

type Tab = 'creatures' | 'spells' | 'weapons' | 'items' | 'potions' | 'food' | 'homebrew' | 'conditions';
const TABS: { id: Tab; label: string }[] = [
  { id: 'creatures', label: 'Creatures' }, { id: 'spells', label: 'Spells' }, { id: 'weapons', label: 'Weapons' },
  { id: 'items', label: 'Items' }, { id: 'potions', label: 'Potions' }, { id: 'food', label: 'Food' },
  { id: 'homebrew', label: 'My homebrew' },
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

function SourceBadge({ source, user, app }: { source: string; user: boolean; app?: boolean }) {
  if (app) return <span className="chip text-xs" title="Written for this app, not SRD content">App-made</span>;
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
      <PageHeader title="Library" subtitle="Creatures, spells, weapons, items (mundane and wondrous), potions and food from the 2024 SRD (SRD 5.2.1), the app’s own food and drink, plus your own content packs and homebrew."
        actions={<Link className="btn btn-primary" to={`/compendium/homebrew/new?kind=${newKind(current)}`}>New homebrew</Link>} />
      <Tabs label="Library sections" tabs={TABS} value={current} onChange={(t) => nav(`/compendium/${t}`)} />
      {!filters ? <Loading /> : current === 'spells' ? <Spells f={filters} /> : current === 'weapons' ? <Weapons f={filters} />
        : current === 'creatures' ? <Creatures f={filters} />
        : current === 'items' ? <Items f={filters} />
        : current === 'food' ? <Food f={filters} />
        : current === 'homebrew' ? <MyHomebrew />
        : current === 'potions' ? <Potions f={filters} /> : <Conditions />}
      <Packs />
    </div>
    </Marks.Provider>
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

function Spells({ f }: { f: CompendiumFilters }) {
  const [q, setQ] = useState('');
  const [level, setLevel] = useState('');
  const [school, setSchool] = useState('');
  const [cls, setCls] = useState('');
  const [conc, setConc] = useState('');
  const [ritual, setRitual] = useState('');
  const [source, setSource] = useState('');
  const query = useDeferredValue(qs({ q, level, school, cls, concentration: conc, ritual, source }));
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
        {f.sources.length > 1 && <Pick label="Source" value={source} onChange={setSource} options={f.sources.map((s) => ({ value: s, label: s }))} />}
      </div>
      {rows.error && <ErrorText>{rows.error}</ErrorText>}
      {!rows.data ? <Loading /> : !rows.data.length ? <p className="text-ink-soft">No spells match.</p> : (
        <ul className="divide-y divide-rule" aria-label="Spells">
          {rows.data.map((s) => <EntryRow key={s.key} kind="spells" k={s.key} name={s.name} badge={<SourceBadge source={s.source} user={s.user_created} />}
            summary={[levelLabel(s.level), s.school, s.concentration && 'Concentration', s.ritual && 'Ritual'].filter(Boolean).join(' · ')} />)}
        </ul>
      )}
    </Section>
  );
}

function Weapons({ f }: { f: CompendiumFilters }) {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [prop, setProp] = useState('');
  const [mastery, setMastery] = useState('');
  const [source, setSource] = useState('');
  const query = useDeferredValue(qs({ q, category, prop, mastery, source }));
  const rows = useQuery<WeaponRow[]>(`/api/compendium/weapons${query}`);
  return (
    <Section title={`Weapons${rows.data ? ` (${rows.data.length})` : ''}`}>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Search label="Search weapons" value={q} onChange={setQ} />
        <Pick label="Category" value={category} onChange={setCategory} options={[{ value: 'Simple', label: 'Simple' }, { value: 'Martial', label: 'Martial' }]} />
        <Pick label="Property" value={prop} onChange={setProp} options={f.weapon_properties.map((p) => ({ value: p, label: p }))} />
        <Pick label="Mastery" value={mastery} onChange={setMastery} options={f.masteries.map((p) => ({ value: p, label: p }))} />
        {f.sources.length > 1 && <Pick label="Source" value={source} onChange={setSource} options={f.sources.map((s) => ({ value: s, label: s }))} />}
      </div>
      {rows.error && <ErrorText>{rows.error}</ErrorText>}
      {!rows.data ? <Loading /> : !rows.data.length ? <p className="text-ink-soft">No weapons match.</p> : (
        <ul className="divide-y divide-rule" aria-label="Weapons">
          {rows.data.map((w) => <EntryRow key={w.key} kind="weapons" k={w.key} name={w.name} badge={<SourceBadge source={w.source} user={w.user_created} />}
            summary={[w.category, `${w.damage} ${w.damage_type}`.trim(), w.mastery && `Mastery: ${w.mastery}`].filter(Boolean).join(' · ')} />)}
        </ul>
      )}
    </Section>
  );
}

function Creatures({ f }: { f: CompendiumFilters }) {
  const [q, setQ] = useState('');
  const [crMin, setCrMin] = useState('');
  const [crMax, setCrMax] = useState('');
  const [type, setType] = useState('');
  const [size, setSize] = useState('');
  const [source, setSource] = useState('');
  const query = useDeferredValue(qs({ q, cr_min: crMin, cr_max: crMax, type, size, source }));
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
        {f.sources.length > 1 && <Pick label="Source" value={source} onChange={setSource} options={f.sources.map((s) => ({ value: s, label: s }))} />}
      </div>
      {rows.error && <ErrorText>{rows.error}</ErrorText>}
      {!rows.data ? <Loading /> : !rows.data.length ? <p className="text-ink-soft">No creatures match.</p> : (
        <ul className="divide-y divide-rule" aria-label="Creatures">
          {rows.data.map((c) => <EntryRow key={c.key} kind="creatures" k={c.key} name={c.name} badge={<SourceBadge source={c.source} user={c.user_created} />}
            summary={[`CR ${c.cr}`, `${c.size} ${c.type}`, `AC ${c.armor_class}`, `HP ${c.hit_points}`].join(' · ')} />)}
        </ul>
      )}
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
/** A picture from a content pack (an item's picture or a creature's portrait). */
function PackPicture({ src, alt }: { src: string; alt: string }) {
  return <img src={`${API_BASE}${src}`} alt={alt} loading="lazy" className="mb-2 max-h-64 max-w-full rounded-lg border border-rule object-contain" />;
}

function StatblockView({ d }: { d: CreatureDetail }) {
  const xp = d.experience_points != null ? `XP ${d.experience_points.toLocaleString()}; ` : '';
  const senses = [d.senses, d.passive_perception != null && `Passive Perception ${d.passive_perception}`].filter(Boolean).join('; ');
  return (
    <article aria-label={`${d.name} stat block`}>
      {d.portrait && <PackPicture src={d.portrait} alt={`Portrait of ${d.name}`} />}
      <p className="italic">{[`${d.size} ${d.type}`, d.alignment && cap(d.alignment)].filter(Boolean).join(', ')}</p>
      <div className="mt-2 space-y-0.5">
        <p><strong>AC</strong> {d.armor_class}{d.armor_detail && ` (${d.armor_detail})`} <strong className="ml-3">Initiative</strong> {d.initiative}</p>
        <p><strong>HP</strong> {d.hit_points}{d.hit_dice && ` (${d.hit_dice})`}</p>
        <p><strong>Speed</strong> {d.speed}</p>
      </div>
      <table className="mt-2 w-full max-w-md text-center tabular-nums">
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

/** Items: mundane equipment, wondrous items and other magic items, with quick buttons for the kind. */
function Items({ f }: { f: CompendiumFilters }) {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const [category, setCategory] = useState('');
  const [rarity, setRarity] = useState('');
  const [source, setSource] = useState('');
  const query = useDeferredValue(qs({ q, kind, category, rarity: kind === 'mundane' ? '' : rarity, source }));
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
        {f.sources.length > 1 && <Pick label="Source" value={source} onChange={setSource} options={f.sources.map((s) => ({ value: s, label: s }))} />}
      </div>
      {rows.error && <ErrorText>{rows.error}</ErrorText>}
      {!shown ? <Loading /> : !shown.length ? <p className="text-ink-soft">No items match.</p> : (
        <>
          <ul className="divide-y divide-rule" aria-label="Items">
            {shown.map((i) => <EntryRow key={i.key} kind="items" k={i.key} name={i.name} badge={<SourceBadge source={i.source} user={i.user_created} app={i.app_made} />}
              summary={[i.kind_label, i.category !== 'Wondrous Item' && i.category, i.rarity, i.cost_gp != null && `${i.cost_gp} GP`, i.requires_attunement && 'Attunement'].filter(Boolean).join(' · ')} />)}
          </ul>
          {rows.data!.length > shown.length && <p className="mt-2 text-sm text-ink-soft">Showing the first {shown.length}. Search or filter to narrow the list.</p>}
        </>
      )}
    </Section>
  );
}

/** Library › Food: SRD Rations, the app's own food and drink (App-made, not SRD) and food or drink from your content packs. */
function Food({ f }: { f: CompendiumFilters }) {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [storage, setStorage] = useState('');
  const [tag, setTag] = useState('');
  const query = useDeferredValue(qs({ q, food: true, category, storage, tag }));
  const rows = useQuery<ItemRow[]>(`/api/compendium/items${query}`);
  return (
    <Section title={`Food and drink${rows.data ? ` (${rows.data.length})` : ''}`}>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Search label="Search food" value={q} onChange={setQ} />
        <Pick label="Food or drink" value={category} onChange={setCategory} options={[{ value: 'Food', label: 'Food' }, { value: 'Drink', label: 'Drink' }]} />
        <Pick label="Keeps" value={storage} onChange={setStorage} options={f.food_storage.map((s) => ({ value: s.id, label: s.name }))} />
        <Pick label="Attribute" value={tag} onChange={setTag} options={f.food_tags.map((t) => ({ value: t.name, label: t.name }))} />
      </div>
      {rows.error && <ErrorText>{rows.error}</ErrorText>}
      {!rows.data ? <Loading /> : !rows.data.length ? <p className="text-ink-soft">No food matches.</p> : (
        <ul className="divide-y divide-rule" aria-label="Food">
          {rows.data.map((i) => <EntryRow key={i.key} kind="items" k={i.key} name={i.name} badge={<SourceBadge source={i.source} user={i.user_created} app={i.app_made} />}
            summary={[i.category, i.food?.price ?? (i.cost_gp != null && `${i.cost_gp} GP`), i.weight != null && `${i.weight} lb.`, i.food?.storage_label, ...(i.food?.tags ?? [])].filter(Boolean).join(' · ')} />)}
        </ul>
      )}
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm text-ink-soft">
        {f.food_storage.map((s) => <Fragment key={s.id}><dt className="font-semibold">{s.name}</dt><dd>{s.description}</dd></Fragment>)}
      </dl>
      <p className="mt-2 text-sm text-ink-soft">Rations are SRD 5.2.1. Items marked App-made were written for this app: the prices of ale, bread, cheese, meals and wine come from the SRD 5.2.1 Food, Drink, and Lodging table, the rest are house prices. Add more as homebrew (<Link className="underline" to="/compendium/homebrew/new?kind=items">New homebrew</Link>, type Food or Drink) or in a content pack; they show here, labelled User-created.</p>
    </Section>
  );
}

function Potions({ f }: { f: CompendiumFilters }) {
  const [q, setQ] = useState('');
  const [rarity, setRarity] = useState('');
  const [source, setSource] = useState('');
  const query = useDeferredValue(qs({ q, rarity, source }));
  const rows = useQuery<PotionRow[]>(`/api/compendium/potions${query}`);
  return (
    <Section title={`Potions${rows.data ? ` (${rows.data.length})` : ''}`}>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Search label="Search potions" value={q} onChange={setQ} />
        <Pick label="Rarity" value={rarity} onChange={setRarity} options={f.potion_rarities.map((r) => ({ value: r, label: r }))} />
        {f.sources.length > 1 && <Pick label="Source" value={source} onChange={setSource} options={f.sources.map((s) => ({ value: s, label: s }))} />}
      </div>
      {rows.error && <ErrorText>{rows.error}</ErrorText>}
      {!rows.data ? <Loading /> : !rows.data.length ? <p className="text-ink-soft">No potions match.</p> : (
        <ul className="divide-y divide-rule" aria-label="Potions">
          {rows.data.map((p) => <EntryRow key={p.key} kind="potions" k={p.key} name={p.name} badge={<SourceBadge source={p.source} user={p.user_created} />}
            summary={[p.rarity, p.cost_gp != null && `${p.cost_gp} GP`, p.requires_attunement && 'Attunement'].filter(Boolean).join(' · ')} />)}
        </ul>
      )}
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
    ['calendars', 'calendars'], ['maps', 'maps'], ['trackers', 'trackers'], ['factions', 'factions'], ['commission_menus', 'commission menus']];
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
