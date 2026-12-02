import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { loadCreatures, type SrdCreature } from '@/data/srd';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { Markdown } from '@/ui/components/Markdown';
import { PageHeader } from '@/ui/components/PageHeader';
import { useCore, useMagicItems, useSpells } from '@/ui/hooks/data';

const TABS = ['Conditions', 'Spells', 'Classes', 'Species', 'Backgrounds', 'Feats', 'Equipment', 'Magic items', 'Creatures'] as const;
type Tab = (typeof TABS)[number];

interface Row { key: string; name: string; meta?: string; body: () => ReactNode }

function useCreatures(enabled: boolean) {
  const [v, setV] = useState<SrdCreature[]>();
  useEffect(() => { if (enabled) void loadCreatures().then(setV); }, [enabled]);
  return v;
}

const kv = (pairs: [string, ReactNode][]) => (
  <dl className="mb-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
    {pairs.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => <Fragment key={k}><dt className="font-semibold">{k}</dt><dd>{v}</dd></Fragment>)}
  </dl>
);
const entries = (list: { name: string; desc: string }[] | undefined, title: string) =>
  list?.length ? <><h3 className="font-display mt-3 font-semibold">{title}</h3>{list.map((a) => <div key={a.name} className="mt-1"><strong>{a.name}.</strong> <Markdown text={a.desc} className="inline" /></div>)}</> : null;

export default function ReferencePage() {
  const core = useCore();
  const [params, setParams] = useSearchParams();
  const tab = (TABS as readonly string[]).includes(params.get('t') ?? '') ? (params.get('t') as Tab) : 'Conditions';
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Row | null>(null);
  const spells = useSpells(tab === 'Spells');
  const magic = useMagicItems(tab === 'Magic items');
  const creatures = useCreatures(tab === 'Creatures');

  let rows: Row[] | undefined;
  switch (tab) {
    case 'Conditions':
      rows = core.conditions.map((c) => ({ key: c.key, name: c.name, body: () => <Markdown text={c.desc} className="prose-srd" /> }));
      break;
    case 'Spells':
      rows = spells?.map((s) => ({
        key: s.key, name: s.name, meta: `${s.level === 0 ? 'Cantrip' : `Level ${s.level}`} · ${s.school.name}`,
        body: () => <>{kv([['Casting time', s.casting_time], ['Range', s.range_text], ['Components', [s.verbal && 'V', s.somatic && 'S', s.material && `M${s.material_specified ? ` (${s.material_specified})` : ''}`].filter(Boolean).join(', ')], ['Duration', `${s.concentration ? 'Concentration, ' : ''}${s.duration}`], ['Classes', s.classes.map((c) => c.name).join(', ')]])}
          <Markdown text={s.desc} className="prose-srd" />{s.higher_level && <Markdown text={s.higher_level} className="prose-srd mt-2" />}</>,
      }));
      break;
    case 'Classes':
      rows = core.classes.map((c) => ({
        key: c.key, name: c.name, meta: `d${c.hitDie} · ${c.subclasses.map((s) => s.name).join(', ')}`,
        body: () => <>{kv([['Hit die', `d${c.hitDie}`], ['Saving throws', c.savingThrows.join(', ').toUpperCase()], ['Armor', c.armorTraining], ['Weapons', c.weaponProficiencies], ['Tools', c.toolProficiencies]])}
          {[...c.features, ...c.subclasses.flatMap((s) => s.features)].sort((a, b) => (a.levels[0]?.level ?? 0) - (b.levels[0]?.level ?? 0)).map((f) => (
            <details key={f.key} className="border-t border-rule py-1"><summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">{f.name} <span className="ml-2 text-sm font-normal text-ink-soft">Lv {f.levels.map((l) => l.level).join(', ')}</span></summary><Markdown text={f.desc} className="prose-srd" /></details>
          ))}</>,
      }));
      break;
    case 'Species':
      rows = core.species.map((s) => ({ key: s.key, name: s.name, meta: `${s.size} · ${s.speed} ft`, body: () => entries(s.traits.map((t) => ({ name: t.name, desc: t.desc })), 'Traits') }));
      break;
    case 'Backgrounds':
      rows = core.backgrounds.map((b) => ({ key: b.key, name: b.name, body: () => kv([['Abilities', b.abilityOptions.join(', ').toUpperCase()], ['Feat', b.featName], ['Skills', b.skillProficiencies.map((k) => core.rules.skills.find((s) => s.key === k)?.name).join(', ')], ['Tool', b.toolProficiency], ['Equipment', <Markdown key="e" text={b.equipment} className="inline" />]]) }));
      break;
    case 'Feats':
      rows = core.feats.map((f) => ({ key: f.key, name: f.name, meta: f.type, body: () => <>{f.prerequisite && <p className="text-sm">Prerequisite: {f.prerequisite}</p>}<Markdown text={f.desc} className="prose-srd" /><ul className="mt-2 list-disc pl-5">{f.benefits.map((b, i) => <li key={i}><Markdown text={b} className="inline" /></li>)}</ul></> }));
      break;
    case 'Equipment':
      rows = core.items.map((i) => ({ key: i.key, name: i.name, meta: `${i.category} · ${i.costGp} GP · ${i.weight} lb`, body: () => <Markdown text={i.desc || '_No description._'} className="prose-srd" /> }));
      break;
    case 'Magic items':
      rows = magic?.map((m) => ({ key: m.key, name: m.name, meta: `${m.rarity?.name ?? ''}${m.requires_attunement ? ' · attunement' : ''}`, body: () => <>{m.attunement_detail && <p className="text-sm">Attunement: {m.attunement_detail}</p>}<Markdown text={m.desc} className="prose-srd" /></> }));
      break;
    case 'Creatures':
      rows = creatures?.map((c) => {
        const x = c as SrdCreature & { actions?: { name: string; desc: string }[]; traits?: { name: string; desc: string }[]; speed?: Record<string, number | string>; alignment?: string };
        return {
          key: c.key, name: c.name, meta: `${c.size?.name ?? ''} ${c.type?.name ?? ''} · CR ${c.challenge_rating ?? '?'}`,
          body: () => <>{kv([['Armor Class', c.armor_class], ['Hit Points', `${c.hit_points ?? '?'}${c.hit_dice ? ` (${c.hit_dice})` : ''}`],
            ['Speed', x.speed ? Object.entries(x.speed).filter(([k]) => k !== 'unit').map(([k, v]) => `${k} ${v} ft`).join(', ') : ''],
            ['Abilities', Object.entries(c.ability_scores).map(([k, v]) => `${k.slice(0, 3).toUpperCase()} ${v}`).join(' · ')], ['Alignment', x.alignment]])}
            {entries(x.traits, 'Traits')}{entries(x.actions, 'Actions')}</>,
        };
      });
      break;
  }
  const filtered = rows?.filter((r) => r.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="space-y-3">
      <PageHeader title="Reference" subtitle="SRD 5.2.1 content, available offline" />
      <nav aria-label="Reference sections" className="-mx-1 flex gap-1 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button key={t} aria-current={tab === t ? 'page' : undefined} className={`btn shrink-0 ${tab === t ? 'btn-primary' : ''}`} onClick={() => { setParams({ t }, { replace: true }); setQ(''); }}>{t}</button>
        ))}
      </nav>
      <input className="field" type="search" placeholder={`Search ${tab.toLowerCase()}`} aria-label={`Search ${tab}`} value={q} onChange={(e) => setQ(e.target.value)} />
      {!filtered ? <p role="status">Loading…</p> : (
        <ul className="card divide-y divide-rule">
          {filtered.slice(0, 300).map((r) => (
            <li key={r.key}><button className="flex w-full items-baseline gap-2 px-3 py-2 text-left min-h-[44px]" onClick={() => setOpen(r)}>
              <span className="font-semibold">{r.name}</span>{r.meta && <span className="text-sm text-ink-soft">{r.meta}</span>}</button></li>
          ))}
          {filtered.length > 300 && <li className="px-3 py-2 text-sm text-ink-soft">Showing 300 of {filtered.length}. Refine the search.</li>}
          {filtered.length === 0 && <li className="px-3 py-2 text-ink-soft">No matches.</li>}
        </ul>
      )}
      {open && <BottomSheet open wide onClose={() => setOpen(null)} title={open.name}>{open.meta && <p className="mb-2 text-ink-soft">{open.meta}</p>}{open.body()}</BottomSheet>}
    </div>
  );
}
