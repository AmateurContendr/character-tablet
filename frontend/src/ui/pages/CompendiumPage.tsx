import { useDeferredValue, useId, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { post, useMutation, useQuery } from '@/api/client';
import type { CompendiumFilters, PacksStatus, SpellDetail, SpellRow, WeaponDetail, WeaponRow } from '@/api/types';
import { useAuth } from '@/ui/auth';
import { ErrorText, Loading, Section, Tabs } from '@/ui/components/common';
import { Markdown } from '@/ui/components/Markdown';
import { PageHeader } from '@/ui/components/PageHeader';

type Tab = 'spells' | 'weapons';
const TABS: { id: Tab; label: string }[] = [{ id: 'spells', label: 'Spells' }, { id: 'weapons', label: 'Weapons' }];

function qs(params: Record<string, string | number | boolean | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

function levelLabel(n: number) {
  return n === 0 ? 'Cantrip' : `Level ${n}`;
}

function SourceBadge({ source, user }: { source: string; user: boolean }) {
  if (!user) return null;
  return <span className="chip text-xs" title={`From your content pack “${source}”`}>User-created · {source}</span>;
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
  const { tab = 'spells' } = useParams();
  const nav = useNavigate();
  const filters = useQuery<CompendiumFilters>('/api/compendium/filters').data;
  const current: Tab = tab === 'weapons' ? 'weapons' : 'spells';
  return (
    <div className="space-y-4">
      <PageHeader title="Compendium" subtitle="Spells and weapons from the 2024 SRD (SRD 5.2.1), plus your own content packs." />
      <Tabs label="Compendium sections" tabs={TABS} value={current} onChange={(t) => nav(`/compendium/${t}`)} />
      {!filters ? <Loading /> : current === 'spells' ? <Spells f={filters} /> : <Weapons f={filters} />}
      <Packs />
    </div>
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
          {rows.data.map((s) => <SpellItem key={s.key} s={s} />)}
        </ul>
      )}
    </Section>
  );
}

function SpellItem({ s }: { s: SpellRow }) {
  const [open, setOpen] = useState(false);
  const d = useQuery<SpellDetail>(open ? `/api/compendium/spells/${encodeURIComponent(s.key)}` : null).data;
  const tags = [s.concentration && 'Concentration', s.ritual && 'Ritual'].filter(Boolean).join(' · ');
  return (
    <li>
      <button className="flex min-h-[44px] w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="font-semibold">{s.name} <SourceBadge source={s.source} user={s.user_created} /></span>
        <span className="text-sm text-ink-soft">{[levelLabel(s.level), s.school, tags].filter(Boolean).join(' · ')}</span>
      </button>
      {open && (
        <div className="mb-3 rounded-lg border border-rule bg-paper-2/40 p-3 text-sm">
          {!d ? <Loading /> : (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                <dt className="font-semibold">Casting time</dt><dd>{d.casting_time || '—'}</dd>
                <dt className="font-semibold">Range</dt><dd>{d.range || '—'}</dd>
                <dt className="font-semibold">Components</dt><dd>{d.components || '—'}</dd>
                <dt className="font-semibold">Duration</dt><dd>{[d.concentration && 'Concentration,', d.duration].filter(Boolean).join(' ') || '—'}</dd>
                {d.classes.length > 0 && <><dt className="font-semibold">Classes</dt><dd>{d.classes.join(', ')}</dd></>}
                {d.saving_throw && <><dt className="font-semibold">Save</dt><dd>{d.saving_throw}</dd></>}
                {d.damage && <><dt className="font-semibold">Damage</dt><dd>{d.damage} {d.damage_types.join(', ')}</dd></>}
                <dt className="font-semibold">Source</dt><dd>{d.user_created ? `User-created (${d.source})` : d.source}</dd>
              </dl>
              <Markdown className="mt-2" text={d.description} />
              {d.higher_levels && <p className="mt-2"><strong>Using a higher-level spell slot.</strong> {d.higher_levels}</p>}
            </>
          )}
        </div>
      )}
    </li>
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
          {rows.data.map((w) => <WeaponItem key={w.key} w={w} />)}
        </ul>
      )}
    </Section>
  );
}

function WeaponItem({ w }: { w: WeaponRow }) {
  const [open, setOpen] = useState(false);
  const d = useQuery<WeaponDetail>(open ? `/api/compendium/weapons/${encodeURIComponent(w.key)}` : null).data;
  return (
    <li>
      <button className="flex min-h-[44px] w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="font-semibold">{w.name} <SourceBadge source={w.source} user={w.user_created} /></span>
        <span className="text-sm text-ink-soft">{[w.category, `${w.damage} ${w.damage_type}`.trim(), w.mastery && `Mastery: ${w.mastery}`].filter(Boolean).join(' · ')}</span>
      </button>
      {open && (
        <div className="mb-3 rounded-lg border border-rule bg-paper-2/40 p-3 text-sm">
          {!d ? <Loading /> : (
            <>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                <dt className="font-semibold">Damage</dt><dd>{d.damage} {d.damage_type}</dd>
                {d.range && <><dt className="font-semibold">Range</dt><dd>{d.range} ft.</dd></>}
                <dt className="font-semibold">Cost</dt><dd>{d.cost_gp != null ? `${d.cost_gp} GP` : '—'}</dd>
                <dt className="font-semibold">Weight</dt><dd>{d.weight != null ? `${d.weight} lb.` : '—'}</dd>
                <dt className="font-semibold">Source</dt><dd>{d.user_created ? `User-created (${d.source})` : d.source}</dd>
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
          )}
        </div>
      )}
    </li>
  );
}

/** Personal content packs loaded on this server, any problems with them, and (for DMs) a reload button. */
function Packs() {
  const status = useQuery<PacksStatus>('/api/compendium/packs');
  const { isAnyDm } = useAuth();
  const m = useMutation();
  const data = status.data;
  if (!data) return null;
  return (
    <Section title="Your content packs" actions={isAnyDm && <button className="btn" disabled={m.busy} onClick={() => void m.run(() => post('/api/compendium/packs/reload'))}>Reload packs</button>}>
      {!data.packs.length && !data.errors.length && (
        <p className="text-sm text-ink-soft">
          None loaded. To add your own spells, weapons and items (for example from books you own), put a pack file in
          <code> backend/var/packs/</code> on the computer running the app. See <code>content-packs.example/README.md</code>.
        </p>
      )}
      <ul className="space-y-1 text-sm">
        {data.packs.map((p) => (
          <li key={p.key}><strong>{p.name}</strong> ({p.file}): {p.counts.spells} spells, {p.counts.weapons} weapons, {p.counts.items} items</li>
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
