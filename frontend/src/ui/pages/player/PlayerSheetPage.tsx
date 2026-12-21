import { QuestJournal } from '@/ui/pages/addons/QuestsPage';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { Icon } from '@/ui/components/Icon';
import { PlayerLoreSection, ShareWith } from '@/ui/components/Lore';
import { ImagePicker, LabelsToggle, MapCanvas, PIN_TYPE_LABELS, PinGlyph, useShowLabels } from '@/ui/components/MapCanvas';
import { patch, post, put, useMutation, useQuery } from '@/api/client';
import type { Ability, Currency, Here, Item, MapT, NpcPublic, PlayerSheet, SharedItem } from '@/api/types';
import { ABILITIES } from '@/api/types';
import { ContainerView, ErrorText, Loading, Section, Stat, Tabs, TextArea, TransactionList, formatCoins, signed } from '@/ui/components/common';
import { BookmarksList } from '@/ui/pages/CompendiumPage';
import { useSkills } from '@/ui/components/editors';
import { Markdown } from '@/ui/components/Markdown';
import { PageHeader, PlayHeader } from '@/ui/components/PageHeader';
import { useRole } from '@/ui/role';
import { SharedItemList } from '@/ui/components/SharedItemList';

export type PlayerSection = 'exploration' | 'edit' | 'notes' | 'sheet' | 'inventory' | 'shared' | 'personal' | 'here' | 'npcs' | 'places' | 'map';

const TITLES: Record<PlayerSection, string> = {
  exploration: 'Exploration', edit: 'Edit character sheet',
  notes: 'Journal', sheet: 'Character sheet', inventory: 'Character inventory', shared: 'Shared items',
  personal: 'Personal items', here: 'Location', npcs: 'NPCs', places: 'Points of interest', map: 'Map',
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
      {section === 'exploration' ? <PlayHeader title="Exploration" subtitle={p.name} location={<HereSection base={base} current />} /> : (
        <PageHeader title={section === 'sheet' ? p.name : TITLES[section]} subtitle={section === 'sheet' ? sub : p.name}
          actions={section === 'edit' ? <Link className="btn" to={`/c/${cid}/p/${pid}/play/exploration`}>Back to Play</Link> : undefined} />
      )}
      {section === 'exploration' && (
        <div className="space-y-3">
          <SheetTab p={p} exploration />
          <Section title="Wallet">
            <p className="text-xl font-bold">{formatCoins(p.wallet, currencies)}</p>
            <details className="mt-2">
              <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">Transaction history</summary>
              <TransactionList items={p.transactions} />
            </details>
          </Section>
          <PersonalSection p={p} base={base} currencies={currencies} />
          <SharedSection base={base} />
          <Section title="Character profile">
            <details>
              <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">Background and backstory</summary>
              <dl className="grid gap-2 sm:grid-cols-2">
                <div><dt className="text-sm text-ink-soft">Species</dt><dd>{p.race || '—'}</dd></div>
                <div><dt className="text-sm text-ink-soft">Class</dt><dd>{p.class_name || '—'} {p.level}</dd></div>
                <div><dt className="text-sm text-ink-soft">Background</dt><dd>{p.background || '—'}</dd></div>
                <div><dt className="text-sm text-ink-soft">Gender</dt><dd>{p.gender || '—'}</dd></div>
              </dl>
              <h3 className="mt-3 font-semibold">Backstory</h3>
              {p.backstory ? <Markdown text={p.backstory} /> : <p className="text-ink-soft">No backstory yet.</p>}
            </details>
          </Section>
        </div>
      )}
      {section === 'edit' && <CharacterSheetEditor key={p.id} p={p} base={base} />}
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

/** Only the character fields the existing player-sheet endpoint permits may be edited here. */
function CharacterSheetEditor({ p, base }: { p: PlayerSheet; base: string }) {
  const { run, error } = useMutation();
  return (
    <Section title="Character details">
      <p className="mb-3 text-sm text-ink-soft">You can edit your backstory and notes. Your DM manages character stats.</p>
      <div className="space-y-4">
        <TextArea label="Backstory" value={p.backstory} rows={12} onSave={(v) => run(() => patch(`${base}/sheet`, { backstory: v }))} />
        <TextArea label="Notes (you and the DM can read these)" value={p.notes} rows={12} onSave={(v) => run(() => patch(`${base}/sheet`, { notes: v }))} />
      </div>
      <ErrorText>{error}</ErrorText>
    </Section>
  );
}

type NotesTabId = 'notes' | 'shared' | 'lore' | 'bookmarks' | 'quests';
const NOTES_TABS: { id: NotesTabId; label: string }[] = [
  { id: 'notes', label: 'Notes' }, { id: 'quests', label: 'Quests' }, { id: 'shared', label: 'Shared notes' }, { id: 'lore', label: 'Lore' }, { id: 'bookmarks', label: 'Bookmarks' },
];

/** Notes: your own notes (the DM can read them, and you can share them with other players), notes other players
 * shared with you, lore documents from the DM, and your compendium bookmarks. */
function NotesSection({ p, base }: { p: PlayerSheet; base: string }) {
  const { run, error } = useMutation();
  const [params, setParams] = useSearchParams();
  const tab: NotesTabId = NOTES_TABS.find((t) => t.id === params.get('tab'))?.id ?? 'notes';
  const setTab = (t: NotesTabId) => setParams(t === 'notes' ? {} : { tab: t }, { replace: true });
  return (
    <>
      <Tabs label="Journal sections" value={tab} onChange={setTab} tabs={NOTES_TABS} />
      {tab === 'quests' ? <QuestJournal base={base} /> : tab === 'bookmarks' ? <BookmarksList /> : tab === 'lore' ? <PlayerLoreSection base={base} /> : tab === 'shared' ? <SharedWithMe base={base} /> : (
        <div className="grid gap-3 lg:grid-cols-2">
          <Section title="My notes" actions={<ShareNotesButton base={base} />}>
            <TextArea label="Notes (you and the DM can read these)" value={p.notes} rows={12} onSave={(v) => run(() => patch(`${base}/sheet`, { notes: v }))} />
            <ErrorText>{error}</ErrorText>
          </Section>
          <Section title="Backstory"><TextArea label="Backstory" value={p.backstory} rows={12} onSave={(v) => run(() => patch(`${base}/sheet`, { backstory: v }))} /></Section>
        </div>
      )}
    </>
  );
}

type Sharing = { shared_with: number[]; party: { id: number; name: string }[] };

/** Share your notes with some or all of the other players. */
function ShareNotesButton({ base }: { base: string }) {
  const q = useQuery<Sharing>(`${base}/notes/sharing`);
  const [open, setOpen] = useState(false);
  const m = useMutation();
  const s = q.data;
  const names = s ? s.party.filter((x) => s.shared_with.includes(x.id)).map((x) => x.name) : [];
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)} disabled={!s}>
        <Icon name="upload" size={18} /> Share{names.length ? ` (${names.length})` : ''}
      </button>
      <BottomSheet open={open} onClose={() => setOpen(false)} title="Share your notes">
        {s && (
          <>
            <p className="mb-2 text-sm text-ink-soft">{names.length ? `Shared with ${names.join(', ')}.` : 'Not shared with anyone.'} They see your notes as you write them, but can't change them.</p>
            <ShareWith party={s.party} value={s.shared_with} what="your notes" busy={m.busy}
              onSave={(ids) => void m.run(() => put(`${base}/notes/sharing`, { player_ids: ids })).then((r) => r && setOpen(false))} />
            <ErrorText>{m.error}</ErrorText>
          </>
        )}
      </BottomSheet>
    </>
  );
}

/** Notes other players shared with you. */
function SharedWithMe({ base }: { base: string }) {
  const q = useQuery<{ id: number; name: string; notes: string }[]>(`${base}/notes/shared-with-me`);
  if (q.error) return <ErrorText>{q.error}</ErrorText>;
  if (!q.data) return <Loading />;
  if (!q.data.length) return <Section title="Shared notes"><p className="text-ink-soft">No one has shared their notes with you yet.</p></Section>;
  return (
    <div className="space-y-3">
      {q.data.map((x) => (
        <Section key={x.id} title={`${x.name}'s notes`}>
          {x.notes.trim() ? <Markdown text={x.notes} /> : <p className="text-ink-soft">Nothing written yet.</p>}
        </Section>
      ))}
    </div>
  );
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

/** Inventory and current location stay accessible in combat without leaving Play. */
export function PlayerCombatContext({ base, cid }: { base: string; cid: number | null }) {
  const sheet = useQuery<PlayerSheet>(`${base}/sheet`);
  const currencies = useQuery<Currency[]>(`/api/campaigns/${cid}/currencies`).data;
  return (
    <div className="space-y-3">
      {sheet.error ? <ErrorText>{sheet.error}</ErrorText> : !sheet.data ? <Loading /> : (
        <PersonalSection p={sheet.data} base={base} currencies={currencies} />
      )}
      <SharedSection base={base} />
    </div>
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

export function HereSection({ base, current = false }: { base: string; current?: boolean }) {
  const here = useQuery<Here>(`${base}/here`).data;
  if (!here) return <Loading />;
  const loc = here.location;
  if (!loc) return <Section title={current ? 'Current location' : 'Where are we?'}><NotRevealed /></Section>;
  return (
    <Section title={current ? 'Current location' : loc.name}>
      {current && <h3 className="font-semibold">{loc.name}</h3>}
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
  const [imageKey, setImageKey] = useState('base');
  const [pinId, setPinId] = useState<number | null>(null);
  const [showLabels, setShowLabels] = useShowLabels();
  if (!maps) return <Loading />;
  if (!maps.length) return <p className="text-ink-soft">No maps yet. Your DM shares maps when the party finds them.</p>;
  const map = maps.find((x) => x.id === mapId) ?? maps.find((x) => x.is_default) ?? maps.find((x) => !x.location_id) ?? maps[0]!;
  const image = map.images.find((i) => i.key === imageKey) ?? map.images[0];
  const pin = map.pins.find((p) => p.id === pinId);
  return (
    <Section title={map.name} actions={maps.length > 1 && (
      <select aria-label="Choose map" className="field w-auto" value={map.id} onChange={(e) => { setMapId(Number(e.target.value)); setPinId(null); setImageKey('base'); }}>
        {maps.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
    )}>
      {image ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <ImagePicker images={map.images} value={image.key} onChange={setImageKey} />
            <LabelsToggle value={showLabels} onChange={setShowLabels} />
          </div>
          <MapCanvas name={map.name} url={image.url} width={image.width} height={image.height} pins={map.pins}
            showLabels={showLabels} selectedId={pinId} onPinTap={(p) => setPinId(p.id === pinId ? null : p.id)} />
          {pin && (
            <aside className="card flex items-start justify-between gap-2 p-3" aria-label={`Pin: ${pin.label || pin.location_name || 'pin'}`}>
              <div className="flex items-start gap-3">
                <span className="mt-1 flex h-9 w-9 items-center justify-center rounded-full bg-accent text-accent-ink"><PinGlyph type={pin.type} /></span>
                <div>
                  <h3 className="font-display text-lg font-semibold">{pin.label || pin.location_name || 'Pin'}</h3>
                  <p className="text-sm text-ink-soft">{PIN_TYPE_LABELS[pin.type]}{pin.location_name && pin.location_name !== pin.label ? ` · ${pin.location_name}` : ''}</p>
                </div>
              </div>
              <button className="btn btn-ghost" onClick={() => setPinId(null)} aria-label="Close panel">✕</button>
            </aside>
          )}
        </div>
      ) : <p className="text-ink-soft">This map has no image yet.</p>}
    </Section>
  );
}

/** The parts of a character the Sheet tab shows (a teammate's read-only view shows the same tab). */
export type SheetData = Pick<PlayerSheet,
  Ability | 'derived' | 'class_features' | 'features' | 'armor_class' | 'current_hp' | 'max_hp' | 'speed'
  | 'save_proficiencies' | 'skill_expertise' | 'skill_proficiencies' | 'spells' | 'proficiencies'>;

export function SheetTab({ p, whose = 'your', exploration = false }: { p: SheetData; whose?: string; exploration?: boolean }) {
  const skills = useSkills();
  const d = p.derived;
  const features = [...(p.class_features ?? []), ...p.features];
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Section title="Abilities">
        {'downtime_exhaustion' in p && Number(p.downtime_exhaustion) > 0 && <p className="text-warn font-semibold mb-2">Downtime exhaustion: {Number(p.downtime_exhaustion)}{'downtime_disadvantage' in p && p.downtime_disadvantage ? ' · Disadvantage on ability checks' : ''}</p>}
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
        <p className="mt-2 text-xs text-ink-soft">All numbers are computed from {whose} scores, level and proficiencies.</p>
      </Section>
      <Section title="Saving throws & skills">
        <h3 className="mb-1 font-semibold">Saving throws</h3>
        <ul className="divide-y divide-rule text-sm" aria-label="Saving throws">
          {ABILITIES.map((a) => (
            <li key={a} className="flex justify-between py-0.5"><span>{p.save_proficiencies.includes(a) ? '● ' : '○ '}{a[0]!.toUpperCase() + a.slice(1)} save</span><strong>{signed(d.saves[a])}</strong></li>
          ))}
        </ul>
        <h3 className="mt-3 border-t border-rule pt-2 font-semibold">Skills</h3>
        <ul className="divide-y divide-rule text-sm" aria-label="Skills">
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
      <Section title={exploration ? "Proficiencies & languages" : "Proficiencies"}>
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

/** NPCs the character knows, as a table (owner, 2026-12-16). Tap a name for the picture, appearance and your notes. */
function NpcCards({ npcs, base, empty }: { npcs: NpcPublic[]; base: string; empty: string }) {
  const { run } = useMutation();
  const [openId, setOpenId] = useState<number | null>(null);
  if (!npcs.length) return <p className="text-ink-soft">{empty}</p>;
  const open = npcs.find((n) => n.id === openId);
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-left text-sm">
          <caption className="sr-only">NPCs</caption>
          <thead>
            <tr className="border-b border-rule">
              <th scope="col" className="py-2 pr-2">Name</th><th scope="col" className="pr-2">Species</th><th scope="col" className="pr-2">Gender</th>
              <th scope="col" className="pr-2">Faction</th><th scope="col" className="pr-2">Location</th><th scope="col">My notes</th>
            </tr>
          </thead>
          <tbody>
            {npcs.map((n) => (
              <tr key={n.id} className="border-b border-rule align-top">
                <th scope="row" className="py-1 pr-2">
                  <button type="button" className="flex min-h-[44px] items-center gap-2 text-left font-semibold text-accent underline-offset-2 hover:underline" onClick={() => setOpenId(n.id)}>
                    {n.portrait && <img src={`${base}/npcs/${n.id}/portrait?v=${encodeURIComponent(n.portrait)}`} alt="" className="h-8 w-8 shrink-0 rounded-full border border-rule object-cover" />}
                    {n.name}
                  </button>
                </th>
                <td className="py-3 pr-2">{n.race}</td><td className="py-3 pr-2">{n.gender}</td><td className="py-3 pr-2">{n.faction}</td>
                <td className="py-3 pr-2">{n.location_name}</td>
                <td className="py-3"><span className="line-clamp-2">{n.my_note || <span className="text-ink-soft">—</span>}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <BottomSheet open={!!open} onClose={() => setOpenId(null)} title={open?.name ?? ''}>
        {open && (
          <div className="space-y-2">
            {open.portrait && <img src={`${base}/npcs/${open.id}/portrait?v=${encodeURIComponent(open.portrait)}`} alt={`Picture of ${open.name}`}
              className="h-24 w-24 rounded-full border border-rule object-cover" />}
            <p className="text-sm text-ink-soft">{[open.race, open.gender, open.faction, open.location_name].filter(Boolean).join(' · ')}</p>
            {open.appearance && <p>{open.appearance}</p>}
            <TextArea key={open.id} label="My notes" rows={4} value={open.my_note ?? ''} onSave={(v) => run(() => put(`${base}/npcs/${open.id}/note`, { text: v }))} />
          </div>
        )}
      </BottomSheet>
    </>
  );
}
