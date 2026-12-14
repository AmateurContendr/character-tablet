import { useState } from 'react';
import { patch, post, put, useMutation, useQuery } from '@/api/client';
import { API_BASE } from '@/config';
import type { Currency, Here, Item, MapT, NpcPublic, PlayerSheet, SharedItem } from '@/api/types';
import { ABILITIES } from '@/api/types';
import { ContainerView, ErrorText, Loading, Section, Stat, Tabs, TextArea, TransactionList, formatCoins, signed } from '@/ui/components/common';
import { BookmarksList } from '@/ui/pages/CompendiumPage';
import { useSkills } from '@/ui/components/editors';
import { Markdown } from '@/ui/components/Markdown';
import { PageHeader } from '@/ui/components/PageHeader';
import { useRole } from '@/ui/role';
import { SharedItemList } from '@/ui/components/SharedItemList';

export type PlayerSection = 'notes' | 'sheet' | 'inventory' | 'shared' | 'personal' | 'here' | 'npcs' | 'places' | 'map';

const TITLES: Record<PlayerSection, string> = {
  notes: 'Player notes', sheet: 'Character sheet', inventory: 'Character inventory', shared: 'Shared items',
  personal: 'Personal items', here: 'Current location', npcs: 'NPCs', places: 'Points of interest', map: 'Map',
};

/** One player page per sidebar entry (see Shell.tsx). */
export default function PlayerSheetPage({ section }: { section: PlayerSection }) {
  const { cid, pid } = useRole();
  const base = `/api/campaigns/${cid}/as-player/${pid}`;
  const q = useQuery<PlayerSheet>(`${base}/sheet`);
  const currencies = useQuery<Currency[]>(`/api/campaigns/${cid}/currencies`).data;
  const [tab, setTab] = useState<'sheet' | 'wallet'>('sheet');
  if (!q.data) return q.error ? <ErrorText>{q.error}</ErrorText> : <Loading />;
  const p = q.data;
  const sub = [p.race, p.class_name && `${p.class_name} ${p.level}`, p.subclass, p.background].filter(Boolean).join(' · ');
  return (
    <div>
      <PageHeader title={section === 'sheet' ? p.name : TITLES[section]} subtitle={section === 'sheet' ? sub : p.name} />
      {section === 'notes' && <NotesSection p={p} base={base} />}
      {section === 'sheet' && (
        <>
          <Tabs label="Character sections" value={tab} onChange={setTab} tabs={[{ id: 'sheet', label: 'Sheet' }, { id: 'wallet', label: 'Wallet' }]} />
          {tab === 'sheet' ? <SheetTab p={p} /> : (
            <div className="space-y-3">
              <Section title="Wallet"><p className="text-xl font-bold">{formatCoins(p.wallet, currencies)}</p></Section>
              <Section title="Transaction history"><TransactionList items={p.transactions} /></Section>
            </div>
          )}
        </>
      )}
      {(section === 'inventory' || section === 'shared') && <SharedSection base={base} />}
      {(section === 'inventory' || section === 'personal') && <PersonalSection p={p} base={base} currencies={currencies} />}
      {section === 'here' && <HereSection base={base} />}
      {section === 'npcs' && <NpcsSection base={base} />}
      {section === 'places' && <PlacesSection base={base} />}
      {section === 'map' && <PlayerMap base={base} />}
    </div>
  );
}

/** Your notes. The DM can read them; the other players can't. */
function NotesSection({ p, base }: { p: PlayerSheet; base: string }) {
  const { run, error } = useMutation();
  const [tab, setTab] = useState<'notes' | 'bookmarks'>('notes');
  if (tab === 'bookmarks') return <><NotesTabs tab={tab} setTab={setTab} /><BookmarksList /></>;
  return (
    <>
    <NotesTabs tab={tab} setTab={setTab} />
    <div className="grid gap-3 lg:grid-cols-2">
      <Section title="My notes">
        <TextArea label="Notes (you and the DM can read these)" value={p.notes} rows={12} onSave={(v) => run(() => patch(`${base}/sheet`, { notes: v }))} />
        <ErrorText>{error}</ErrorText>
      </Section>
      <Section title="Backstory"><TextArea label="Backstory" value={p.backstory} rows={12} onSave={(v) => run(() => patch(`${base}/sheet`, { backstory: v }))} /></Section>
    </div>
    </>
  );
}

function NotesTabs({ tab, setTab }: { tab: 'notes' | 'bookmarks'; setTab: (t: 'notes' | 'bookmarks') => void }) {
  return <Tabs label="Notes sections" value={tab} onChange={setTab} tabs={[{ id: 'notes', label: 'Notes' }, { id: 'bookmarks', label: 'Bookmarks' }]} />;
}

function SharedSection({ base }: { base: string }) {
  const items = useQuery<SharedItem[]>(`${base}/shared-items`).data;
  return (
    <Section title="Shared items" className="mb-3">
      <p className="mb-2 text-sm text-ink-soft">Items someone in the party holds and has shared. Everyone can see them; only the holder can move them.</p>
      <SharedItemList items={items} />
    </Section>
  );
}

function PersonalSection({ p, base, currencies }: { p: PlayerSheet; base: string; currencies?: Currency[] }) {
  const { run, error } = useMutation();
  const toggle = (i: Item) => (
    <button className="btn btn-ghost min-h-[44px] text-sm" aria-pressed={!!i.shared} aria-label={`${i.shared ? 'Stop sharing' : 'Share'} ${i.name}`}
      onClick={() => run(() => post(`${base}/items/${i.id}/share`, { shared: !i.shared }))}>
      {i.shared ? 'Stop sharing' : 'Share'}
    </button>
  );
  return (
    <div className="space-y-3">
      <Section title="Personal items">
        <p className="mb-2 text-sm text-ink-soft">Your items. Tap “Share” to let the rest of the party see an item; it stays with you.</p>
        <ContainerView c={p.inventory} currencies={currencies} onItem={toggle} />
        <ErrorText>{error}</ErrorText>
      </Section>
      {p.other_containers.map((c) => <Section key={c.id} title={c.name}><ContainerView c={c} currencies={currencies} onItem={toggle} /></Section>)}
    </div>
  );
}

function NotRevealed() {
  return <p className="text-ink-soft">The DM hasn’t shared where the party is yet.</p>;
}

function HereSection({ base }: { base: string }) {
  const here = useQuery<Here>(`${base}/here`).data;
  if (!here) return <Loading />;
  const loc = here.location;
  if (!loc) return <Section title="Where are we?"><NotRevealed /></Section>;
  return (
    <Section title={loc.name}>
      {loc.trail.length > 0 && <p className="text-sm text-ink-soft">{loc.trail.join(' › ')} › {loc.name}</p>}
      {loc.details ? <Markdown text={loc.details} className="mt-2" /> : <p className="mt-2 text-ink-soft">No description yet.</p>}
      <p className="mt-2 text-sm text-ink-soft">{here.npcs.length} NPC{here.npcs.length === 1 ? '' : 's'} here · {here.places.length} point{here.places.length === 1 ? '' : 's'} of interest</p>
    </Section>
  );
}

function NpcsSection({ base }: { base: string }) {
  const here = useQuery<Here>(`${base}/here`).data;
  return (
    <div className="space-y-3">
      <Section title={here?.location ? `At ${here.location.name}` : 'Here'}>
        {!here ? <Loading /> : !here.location ? <NotRevealed /> : <NpcCards npcs={here.npcs} base={base} empty="Nobody you know is here." />}
      </Section>
      <Section title="Everyone you’ve met"><NpcsMet base={base} /></Section>
    </div>
  );
}

function PlacesSection({ base }: { base: string }) {
  const here = useQuery<Here>(`${base}/here`).data;
  if (!here) return <Loading />;
  if (!here.location) return <Section title="Points of interest"><NotRevealed /></Section>;
  return (
    <Section title={`Inside ${here.location.name}`}>
      {!here.places.length ? <p className="text-ink-soft">Nothing found here yet.</p> : (
        <ul className="space-y-3">
          {here.places.map((pl) => (
            <li key={pl.id} className="rounded-lg border border-rule p-3">
              <h3 className="font-display text-lg font-semibold">{pl.name}</h3>
              {pl.details && <Markdown text={pl.details} className="mt-1 text-sm" />}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** The maps the DM has revealed, with their pins. Read-only. */
function PlayerMap({ base }: { base: string }) {
  const maps = useQuery<MapT[]>(`${base}/maps`).data;
  const [mapId, setMapId] = useState<number | null>(null);
  if (!maps) return <Loading />;
  if (!maps.length) return <p className="text-ink-soft">No maps yet.</p>;
  const map = maps.find((x) => x.id === mapId) ?? maps.find((x) => !x.location_id) ?? maps[0]!;
  return (
    <Section title={map.name} actions={maps.length > 1 && (
      <select aria-label="Choose map" className="field w-auto" value={map.id} onChange={(e) => setMapId(Number(e.target.value))}>
        {maps.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
    )}>
      {map.image_url ? (
        <div className="overflow-auto rounded-lg border border-rule">
          <div className="relative min-w-[640px]">
            <img src={API_BASE + map.image_url} alt={`Map: ${map.name}`} className="block w-full select-none" draggable={false} />
            {map.pins.map((pin) => (
              <span key={pin.id} className="absolute flex -translate-x-1/2 -translate-y-full flex-col items-center" style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}>
                <span className="rounded bg-card px-1.5 text-sm font-semibold text-ink shadow">{pin.label || pin.location_name || 'Pin'}</span>
                <span aria-hidden className="text-2xl leading-none text-accent drop-shadow">▼</span>
              </span>
            ))}
          </div>
        </div>
      ) : <p className="text-ink-soft">This map has no image yet.</p>}
    </Section>
  );
}

function SheetTab({ p }: { p: PlayerSheet }) {
  const skills = useSkills();
  const d = p.derived;
  const features = [...(p.class_features ?? []), ...p.features];
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Section title="Abilities">
        <div className="grid grid-cols-3 gap-1.5 md:grid-cols-6">
          {ABILITIES.map((a) => (
            <div key={a} className="rounded-lg border border-rule p-1.5 text-center">
              <div className="text-[0.7rem] font-bold uppercase">{a.slice(0, 3)}</div>
              <div className="text-xl font-bold">{signed(d.modifiers[a])}</div>
              <div className="text-sm text-ink-soft">{p[a]}</div>
            </div>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          <Stat label="AC" value={p.armor_class} />
          <Stat label="HP" value={`${p.current_hp}/${p.max_hp}`} />
          <Stat label="Speed" value={p.speed} />
          <Stat label="Prof." value={signed(d.proficiency_bonus)} />
          <Stat label="Pass. Perc." value={d.passive_perception} />
          <Stat label="Pass. Ins." value={d.passive_insight} />
          <Stat label="Pass. Inv." value={d.passive_investigation} />
          <Stat label="Spell DC" value={d.spell_save_dc ?? '—'} />
        </div>
        <p className="mt-2 text-xs text-ink-soft">All numbers are computed from your scores, level and proficiencies.</p>
      </Section>
      <Section title="Saving throws & skills">
        <ul className="grid grid-cols-2 gap-x-3 text-sm">
          {ABILITIES.map((a) => (
            <li key={a} className="flex justify-between py-0.5"><span>{p.save_proficiencies.includes(a) ? '● ' : '○ '}{a[0]!.toUpperCase() + a.slice(1)} save</span><strong>{signed(d.saves[a])}</strong></li>
          ))}
        </ul>
        <ul className="mt-2 grid grid-cols-1 gap-x-3 border-t border-rule pt-2 text-sm sm:grid-cols-2">
          {skills.map((s) => (
            <li key={s.key} className="flex justify-between py-0.5">
              <span>{p.skill_expertise.includes(s.key) ? '◆ ' : p.skill_proficiencies.includes(s.key) ? '● ' : '○ '}{s.name} <span className="text-ink-soft">({s.ability.slice(0, 3)})</span></span>
              <strong>{signed(d.skills[s.key])}</strong>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Spells">
        {p.spells.length ? (
          <ul className="divide-y divide-rule">
            {[...p.spells].sort((a, b) => a.level - b.level).map((s) => (
              <li key={s.name} className="flex justify-between py-1"><span>{s.name}{s.concentration && <span className="ml-1 text-xs text-ink-soft">(C)</span>}</span><span className="text-ink-soft">{s.level === 0 ? 'Cantrip' : `Level ${s.level}`}</span></li>
            ))}
          </ul>
        ) : <p className="text-ink-soft">No spells.</p>}
      </Section>
      <Section title="Proficiencies">
        <p>{p.proficiencies.join(', ') || '—'}</p>
      </Section>
      <Section title="Features" className="lg:col-span-2">
        {features.length ? features.map((f) => (
          <details key={`${f.source}-${f.name}`} className="border-t border-rule first:border-0">
            <summary className="flex min-h-[44px] cursor-pointer items-center justify-between gap-2 font-semibold">
              <span>{f.name}</span><span className="text-sm font-normal text-ink-soft">{f.level ? `Level ${f.level} · ` : ''}{f.source === 'custom' ? 'User-created' : f.source}</span>
            </summary>
            <Markdown text={f.desc} className="pb-2 text-sm" />
          </details>
        )) : <p className="text-ink-soft">No features.</p>}
      </Section>
    </div>
  );
}

function NpcsMet({ base }: { base: string }) {
  const npcs = useQuery<NpcPublic[]>(`${base}/npcs`).data;
  if (!npcs) return <Loading />;
  return <NpcCards npcs={npcs} base={base} empty="You haven’t met anyone yet." />;
}

function NpcCards({ npcs, base, empty }: { npcs: NpcPublic[]; base: string; empty: string }) {
  const { run } = useMutation();
  if (!npcs.length) return <p className="text-ink-soft">{empty}</p>;
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {npcs.map((n) => (
        <li key={n.id} className="rounded-lg border border-rule p-3">
          <h3 className="font-display text-lg font-semibold">{n.name}</h3>
          <p className="text-sm text-ink-soft">{[n.race, n.gender, n.faction, n.location_name].filter(Boolean).join(' · ')}</p>
          {n.appearance && <p className="mt-1">{n.appearance}</p>}
          <div className="mt-2"><TextArea label="My notes" rows={3} value={n.my_note ?? ''} onSave={(v) => run(() => put(`${base}/npcs/${n.id}/note`, { text: v }))} /></div>
        </li>
      ))}
    </ul>
  );
}
