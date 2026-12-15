import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { DmLoreSection } from '@/ui/components/Lore';
import { api, del, patch, post, useMutation, useQuery } from '@/api/client';
import type { Campaign, Currency, Here, Location, MapT, Member, Npc, Place, Player, PlayerSheet, SharedItem, Transaction } from '@/api/types';
import { useAuth } from '@/ui/auth';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { ContainerView, ErrorText, HpBar, KeyStats, Loading, Section, Tabs, TextArea, TransactionList, formatCoins } from '@/ui/components/common';
import { BookmarksList } from '@/ui/pages/CompendiumPage';
import { Markdown } from '@/ui/components/Markdown';
import { SharedItemList } from '@/ui/components/SharedItemList';
import { NpcDetail, PlayerEditor } from '@/ui/components/editors';
import { AddMapSheet, MapView } from '@/ui/components/MapView';
import { Icon } from '@/ui/components/Icon';
import { SplitForm, TransferForm } from '@/ui/components/money';
import { NpcGenerator } from '@/ui/components/NpcGenerator';
import { PageHeader } from '@/ui/components/PageHeader';
import { useRole } from '@/ui/role';

export type DmSection = 'notes' | 'party' | 'inventory' | 'player' | 'here' | 'npcs' | 'npc-new' | 'places' | 'settings';

const TITLES: Record<DmSection, string> = {
  notes: 'DM notes', party: 'Party', inventory: 'Party inventory', player: 'Character', here: 'Current location',
  npcs: 'NPCs', 'npc-new': 'Create NPC', places: 'Points of interest', settings: 'Campaign settings',
};

/** One DM page per sidebar entry (see Shell.tsx). */
export default function DmCampaignPage({ section }: { section: DmSection }) {
  const { cid } = useRole();
  const campaign = useQuery<Campaign>(cid ? `/api/campaigns/${cid}` : null);
  if (!cid) return null;
  if (!campaign.data) return campaign.error ? <ErrorText>{campaign.error}</ErrorText> : <Loading />;
  return (
    <div>
      {section !== 'player' && <PageHeader title={TITLES[section]} subtitle={`DM · ${campaign.data.name}`} />}
      {section === 'notes' && <NotesTab campaign={campaign.data} />}
      {section === 'party' && <PartyTab cid={cid} />}
      {section === 'inventory' && <InventorySection cid={cid} campaign={campaign.data} />}
      {section === 'player' && <DmPlayerSection cid={cid} />}
      {section === 'here' && <HereSection cid={cid} campaign={campaign.data} />}
      {section === 'npcs' && <NpcsSection cid={cid} />}
      {section === 'npc-new' && <CreateNpcSection cid={cid} />}
      {section === 'places' && <PlacesSection cid={cid} />}
      {section === 'settings' && <SettingsSection campaign={campaign.data} />}
    </div>
  );
}

function PartyTab({ cid }: { cid: number }) {
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`);
  const currencies = useQuery<Currency[]>(`/api/campaigns/${cid}/currencies`).data;
  const [editing, setEditing] = useState<Player | 'new' | null>(null);
  const [picking, setPicking] = useState(false);
  return (
    <Section title="Party roster" actions={<>
      <button className="btn" onClick={() => setPicking(true)}>Add a premade character</button>
      <button className="btn btn-primary" onClick={() => setEditing('new')}>Add player</button>
    </>}>
      {!players.data && <Loading />}
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {players.data?.map((p) => (
          <li key={p.id} className="rounded-lg border border-rule p-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-lg font-semibold"><Link className="underline-offset-2 hover:underline" to={`/c/${cid}/dm/players/${p.id}`}>{p.name}</Link></h3>
                <p className="text-sm text-ink-soft">{[p.race, p.class_name && `${p.class_name} ${p.level}`, p.player_name].filter(Boolean).join(' · ')}</p>
              </div>
              <button className="btn btn-ghost text-sm" onClick={() => setEditing(p)}>Edit</button>
            </div>
            <div className="mt-2"><HpBar c={p} compact /></div>
            <div className="mt-2"><KeyStats c={p} /></div>
            {p.conditions.length > 0 && <p className="mt-1 text-sm text-warn">{p.conditions.join(', ')}</p>}
            <p className="mt-1 text-sm">Wallet: {formatCoins(p.wallet, currencies)}</p>
          </li>
        ))}
      </ul>
      <BottomSheet open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'New player' : `Edit ${editing?.name ?? ''}`} wide>
        {editing && <PlayerEditor cid={cid} player={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}
      </BottomSheet>
      <BottomSheet open={picking} onClose={() => setPicking(false)} title="Premade characters" wide>
        {picking && <PremadePicker cid={cid} onDone={() => setPicking(false)} />}
      </BottomSheet>
    </Section>
  );
}

/** Maps in campaign notes: add one (map pack, picture or link) and jump to the Map page. */
function NotesMaps({ cid }: { cid: number }) {
  const maps = useQuery<MapT[]>(`/api/campaigns/${cid}/maps`).data ?? [];
  const [adding, setAdding] = useState(false);
  const nav = useNavigate();
  return (
    <Section title="Maps" actions={<button type="button" className="btn" onClick={() => setAdding(true)}><Icon name="map" size={18} /> Add map</button>}>
      {maps.length ? (
        <ul className="flex flex-wrap gap-2">
          {maps.map((m) => <li key={m.id}><Link className="chip min-h-[44px]" to={`/c/${cid}/dm/map?map=${m.id}`}>{m.name}{m.visible_to_players ? '' : ' (private)'}</Link></li>)}
        </ul>
      ) : <p className="text-ink-soft">No maps yet. Add a map pack, a picture, or a picture link.</p>}
      <AddMapSheet cid={cid} open={adding} onClose={() => setAdding(false)} onAdded={(m) => nav(`/c/${cid}/dm/map?map=${m.id}`)} />
    </Section>
  );
}

export function MapTab({ cid }: { cid: number }) {
  const maps = useQuery<MapT[]>(`/api/campaigns/${cid}/maps`);
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const mapId = Number(params.get('map')) || null;
  const setMapId = (id: number) => setParams({ map: String(id) }, { replace: true });
  const list = maps.data ?? [];
  const current = list.find((x) => x.id === mapId) ?? list.find((x) => !x.location_id) ?? list[0];
  if (maps.loading && !maps.data) return <Loading />;
  return (
    <Section title={current?.name ?? 'Map'} actions={
      <>
        {list.length > 1 && (
          <select aria-label="Choose map" className="field w-auto" value={current?.id ?? ''} onChange={(e) => setMapId(Number(e.target.value))}>
            {list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        )}
        {current && <button type="button" className="btn" onClick={() => setAdding(true)}><Icon name="plus" size={18} /> Add map</button>}
      </>
    }>
      {current ? <MapView key={current.id} cid={cid} map={current} onOpenMap={setMapId} /> : (
        <div className="rounded-lg border border-dashed border-rule p-8 text-center">
          <Icon name="map" size={40} className="mx-auto text-ink-soft" />
          <p className="mt-2 font-semibold">No maps yet</p>
          <p className="text-ink-soft">Add a map pack, a picture, or a picture link. Maps stay private to your account until you share them.</p>
          <button type="button" className="btn btn-primary mt-3" onClick={() => setAdding(true)}><Icon name="plus" size={18} /> Add a map</button>
        </div>
      )}
      <ErrorText>{maps.error}</ErrorText>
      <AddMapSheet cid={cid} open={adding} onClose={() => setAdding(false)} onAdded={(m) => setMapId(m.id)} />
    </Section>
  );
}

function MoneyTab({ cid, campaign }: { cid: number; campaign: Campaign }) {
  const ledger = useQuery<Transaction[]>(`/api/campaigns/${cid}/transactions`).data;
  const loot = useQuery<{ id: number; text: string; timestamp: string }[]>(`/api/campaigns/${cid}/loot-log`).data ?? [];
  const [entry, setEntry] = useState('');
  const m = useMutation();
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Section title="Party fund">
        {campaign.party_fund && <ContainerView c={campaign.party_fund} currencies={campaign.currencies} />}
      </Section>
      <Section title="Award money / split loot"><SplitForm cid={cid} /></Section>
      <Section title="Move money"><TransferForm cid={cid} title="Move money" /></Section>
      <Section title="Loot log">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void m.run(() => post(`/api/campaigns/${cid}/loot-log`, { text: entry })).then((r) => r && setEntry('')); }}>
          <label className="sr-only" htmlFor="loot-entry">New loot log entry</label>
          <input id="loot-entry" className="field" value={entry} onChange={(e) => setEntry(e.target.value)} placeholder="Found a silver key in the well" />
          <button className="btn btn-primary" disabled={!entry.trim()}>Add</button>
        </form>
        <ul className="mt-2 divide-y divide-rule">
          {loot.map((l) => (
            <li key={l.id} className="flex items-start justify-between gap-2 py-1.5 text-sm">
              <span>{l.text} <span className="text-ink-soft">· {new Date(l.timestamp).toLocaleDateString()}</span></span>
              <button className="btn btn-ghost text-sm" aria-label="Delete entry" onClick={() => m.run(() => del(`/api/loot-log/${l.id}`))}>✕</button>
            </li>
          ))}
        </ul>
        <ErrorText>{m.error}</ErrorText>
      </Section>
      <Section title="Ledger (all transactions)" className="lg:col-span-2"><TransactionList items={ledger} /></Section>
    </div>
  );
}

function NotesTab({ campaign }: { campaign: Campaign }) {
  const { run, error } = useMutation();
  const [params, setParams] = useSearchParams();
  type T = 'notes' | 'lore' | 'players' | 'bookmarks';
  const tabs: { id: T; label: string }[] = [{ id: 'notes', label: 'Notes' }, { id: 'lore', label: 'Lore' }, { id: 'players', label: 'Player notes' }, { id: 'bookmarks', label: 'Bookmarks' }];
  const tab: T = tabs.find((t) => t.id === params.get('tab'))?.id ?? 'notes';
  const setTab = (t: T) => setParams(t === 'notes' ? {} : { tab: t }, { replace: true });
  return (
    <>
      <Tabs label="Notes sections" value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'bookmarks' ? <BookmarksList /> : tab === 'players' ? <PlayerNotesList cid={campaign.id} /> : tab === 'lore' ? <DmLoreSection cid={campaign.id} /> : (
        <>
          <Section title="Campaign notes (only DMs see these)">
            <div className="space-y-3">
              <TextArea label="Notes (DM only)" rows={12} value={campaign.notes} onSave={(v) => run(() => patch(`/api/campaigns/${campaign.id}`, { notes: v }))} />
            </div>
            <ErrorText>{error}</ErrorText>
          </Section>
          <NotesMaps cid={campaign.id} />
        </>
      )}
    </>
  );
}

type PlayerNotes = { id: number; name: string; notes: string; backstory: string; npc_notes: { npc_id: number; npc_name: string; text: string }[] };

/** Every player's own notes, backstory and notes on NPCs (read only: they're the players' words). */
function PlayerNotesList({ cid }: { cid: number }) {
  const q = useQuery<PlayerNotes[]>(`/api/campaigns/${cid}/player-notes`);
  if (q.error) return <ErrorText>{q.error}</ErrorText>;
  if (!q.data) return <Loading />;
  if (!q.data.length) return <Section title="Player notes"><p className="text-ink-soft">No player characters yet.</p></Section>;
  return (
    <div className="space-y-3">
      {q.data.map((p) => (
        <Section key={p.id} title={p.name}>
          <h3 className="label">Notes</h3>
          {p.notes.trim() ? <Markdown text={p.notes} /> : <p className="text-ink-soft">No notes yet.</p>}
          {p.backstory.trim() && <><h3 className="label mt-3">Backstory</h3><Markdown text={p.backstory} /></>}
          {p.npc_notes.length > 0 && (
            <>
              <h3 className="label mt-3">Notes on NPCs</h3>
              <ul className="mt-1 space-y-2">
                {p.npc_notes.map((n) => <li key={n.npc_id}><strong>{n.npc_name}:</strong> <Markdown className="inline [&>*:first-child]:inline" text={n.text} /></li>)}
              </ul>
            </>
          )}
        </Section>
      ))}
    </div>
  );
}

function CurrencyTab({ cid }: { cid: number }) {
  const list = useQuery<Currency[]>(`/api/campaigns/${cid}/currencies`).data ?? [];
  const [d, setD] = useState({ name: '', abbreviation: '', value_in_copper: '', convertible: true });
  const m = useMutation();
  return (
    <Section title="Currencies">
      <table className="w-full text-left text-sm">
        <thead><tr><th className="py-1">Name</th><th>Abbr.</th><th>Worth (cp)</th><th>Convertible</th><th /></tr></thead>
        <tbody>
          {list.map((c) => (
            <tr key={c.id} className="border-t border-rule">
              <td className="py-1.5">{c.name} {c.standard ? <span className="text-xs text-ink-soft">(SRD)</span> : <span className="tag-custom">User-created</span>}</td>
              <td>{c.abbreviation}</td>
              <td>{c.value_in_copper}</td>
              <td>{c.convertible ? 'Yes' : 'No'}</td>
              <td className="text-right">{!c.standard && <button className="btn btn-ghost text-sm" onClick={() => m.run(() => del(`/api/currencies/${c.id}`))}>Delete</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-sm text-ink-soft">Standard coins and rates come from the SRD “Standard Exchange Rates” table (SRD 5.1; the 2024 data source lacks it).</p>
      <form className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-5 md:items-end" onSubmit={(e) => {
        e.preventDefault();
        void m.run(() => post(`/api/campaigns/${cid}/currencies`, { ...d, value_in_copper: Number(d.value_in_copper) })).then((r) => r && setD({ name: '', abbreviation: '', value_in_copper: '', convertible: true }));
      }}>
        <div><label className="label" htmlFor="cur-name">Name</label><input id="cur-name" className="field mt-1" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></div>
        <div><label className="label" htmlFor="cur-abbr">Abbreviation</label><input id="cur-abbr" className="field mt-1" value={d.abbreviation} onChange={(e) => setD({ ...d, abbreviation: e.target.value.replace(/[^A-Za-z0-9]/g, '') })} /></div>
        <div><label className="label" htmlFor="cur-val">Worth in copper</label><input id="cur-val" className="field mt-1" inputMode="numeric" value={d.value_in_copper} onChange={(e) => setD({ ...d, value_in_copper: e.target.value.replace(/[^0-9]/g, '') })} /></div>
        <label className="flex min-h-[44px] items-center gap-2"><input type="checkbox" checked={d.convertible} onChange={(e) => setD({ ...d, convertible: e.target.checked })} /> Convertible</label>
        <button className="btn btn-primary" disabled={!d.name || !d.abbreviation || !Number(d.value_in_copper)}>Add currency</button>
      </form>
      <ErrorText>{m.error}</ErrorText>
    </Section>
  );
}

/** Who can open this campaign: DMs and players, listed by user name. People sign in with a magic link. */
function AccessTab({ cid }: { cid: number }) {
  const members = useQuery<Member[]>(`/api/campaigns/${cid}/members`);
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`).data ?? [];
  const { me, refresh } = useAuth();
  const [who, setWho] = useState('');
  const [access, setAccess] = useState('');
  const m = useMutation();
  const taken = new Set(members.data?.filter((x) => x.player_id).map((x) => x.player_id));
  const row = (x: Member) => (
    <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
      <div className="min-w-0">
        <p className="truncate font-semibold">
          {x.username ?? <span className="italic text-ink-soft">No user name yet</span>}
          {x.id && x.email === me?.email && ' (you)'}
        </p>
        <p className="truncate text-sm text-ink-soft">
          {x.role === 'player' && <>{x.player_name ?? 'no character'} · </>}{x.email}
          {!x.username && ' · hasn’t created their account yet'}
        </p>
      </div>
      <button className="btn btn-ghost text-sm" disabled={m.busy} aria-label={`Remove ${x.username ?? x.email}`}
        onClick={() => { if (confirm(`Remove ${x.username ?? x.email} from this campaign?`)) void m.run(() => del(`/api/campaigns/${cid}/members/${x.id}`)).then(refresh); }}>
        Remove
      </button>
    </li>
  );
  const dms = members.data?.filter((x) => x.role === 'dm') ?? [];
  const pls = members.data?.filter((x) => x.role === 'player') ?? [];
  return (
    <>
      <Section title="DMs">
        {!members.data ? <Loading /> : <ul className="divide-y divide-rule" aria-label="DMs">{dms.map(row)}</ul>}
        <p className="mt-2 text-sm text-ink-soft">Every DM sees and edits everything. A campaign needs at least one.</p>
      </Section>
      <Section title="Players">
        {members.data && (pls.length ? <ul className="divide-y divide-rule" aria-label="Players">{pls.map(row)}</ul> : <p className="text-ink-soft">No players have access yet.</p>)}
        <p className="mt-2 text-sm text-ink-soft">Players only see their own character and what you reveal.</p>
      </Section>
      <Section title="Give access">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
          e.preventDefault();
          const body = access === 'dm' ? { email: who, role: 'dm' } : { email: who, role: 'player', player_id: Number(access) };
          void m.run(() => post(`/api/campaigns/${cid}/members`, body)).then((r) => { if (r) { setWho(''); setAccess(''); } });
        }}>
          <div className="min-w-[14rem] flex-1">
            <label className="label" htmlFor="member-email">Email or user name</label>
            <input id="member-email" required autoCapitalize="none" spellCheck={false} className="field mt-1" value={who} onChange={(e) => setWho(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="member-role">Access</label>
            <select id="member-role" required className="field mt-1" value={access} onChange={(e) => setAccess(e.target.value)}>
              <option value="">Choose…</option>
              {players.map((p) => <option key={p.id} value={p.id} disabled={taken.has(p.id)}>Player of {p.name}{taken.has(p.id) ? ' (taken)' : ''}</option>)}
              <option value="dm">DM</option>
            </select>
          </div>
          <button className="btn btn-primary" disabled={m.busy || !who.trim() || !access}>Give access</button>
        </form>
        <p className="mt-2 text-sm text-ink-soft">Use a user name for someone who already has an account, or an email address to invite someone new. Nobody needs a password.</p>
        <ErrorText>{m.error}</ErrorText>
      </Section>
    </>
  );
}

/** Items the characters have marked shared, then the party fund, loot log and ledger. */
function InventorySection({ cid, campaign }: { cid: number; campaign: Campaign }) {
  const shared = useQuery<SharedItem[]>(`/api/campaigns/${cid}/shared-items`).data;
  return (
    <div className="space-y-3">
      <Section title="Shared items">
        <p className="mb-2 text-sm text-ink-soft">Items a character holds and has shared with the party. Everyone can see them; only the holder (or you) can move them.</p>
        <SharedItemList items={shared} />
      </Section>
      <MoneyTab cid={cid} campaign={campaign} />
    </div>
  );
}

/** Party > a character, as the DM sees it: stats, their stuff, their notes and your private DM notes. */
function DmPlayerSection({ cid }: { cid: number }) {
  const pid = Number(useParams().pid);
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`);
  const sheet = useQuery<PlayerSheet>(pid ? `/api/campaigns/${cid}/as-player/${pid}/sheet` : null).data;
  const currencies = useQuery<Currency[]>(`/api/campaigns/${cid}/currencies`).data;
  const [editing, setEditing] = useState(false);
  const { run, error } = useMutation();
  const p = players.data?.find((x) => x.id === pid);
  if (!players.data) return <Loading />;
  if (!p) return <ErrorText>That character isn’t in this campaign.</ErrorText>;
  return (
    <div>
      <PageHeader title={p.name} subtitle={['DM', p.race, p.class_name && `${p.class_name} ${p.level}`, p.player_name && `played by ${p.player_name}`].filter(Boolean).join(' · ')} />
      <div className="grid gap-3 lg:grid-cols-2">
        <Section title="At a glance" actions={<button className="btn" onClick={() => setEditing(true)}>Edit character</button>}>
          <HpBar c={p} />
          <div className="mt-2"><KeyStats c={p} /></div>
          {p.conditions.length > 0 && <p className="mt-1 text-sm text-warn">{p.conditions.join(', ')}</p>}
          <p className="mt-2">Wallet: <strong>{formatCoins(p.wallet, currencies)}</strong></p>
        </Section>
        <Section title="DM notes (only DMs see these)">
          <TextArea label="DM notes" rows={6} value={p.dm_notes ?? ''} onSave={(v) => run(() => patch(`/api/players/${p.id}`, { dm_notes: v }))} />
          <ErrorText>{error}</ErrorText>
        </Section>
        <Section title="Inventory">
          {sheet ? <ContainerView c={sheet.inventory} currencies={currencies} /> : <Loading />}
          {sheet?.other_containers.map((c) => <div key={c.id} className="mt-3"><ContainerView c={c} currencies={currencies} /></div>)}
        </Section>
        <Section title="Their notes">
          {p.notes ? <Markdown text={p.notes} /> : <p className="text-ink-soft">No notes yet.</p>}
          {p.backstory && <><h3 className="mt-3 font-semibold">Backstory</h3><Markdown text={p.backstory} /></>}
        </Section>
      </div>
      <BottomSheet open={editing} onClose={() => setEditing(false)} title={`Edit ${p.name}`} wide>
        {editing && <PlayerEditor cid={cid} player={p} onDone={() => setEditing(false)} />}
      </BottomSheet>
    </div>
  );
}

function useHere(cid: number) {
  return useQuery<Here<Npc>>(`/api/campaigns/${cid}/here`);
}

/** Current location: the DM picks where the party is; players see it once it is revealed. */
function HereSection({ cid, campaign }: { cid: number; campaign: Campaign }) {
  const here = useHere(cid).data;
  const locations = useQuery<Location[]>(`/api/campaigns/${cid}/locations`).data ?? [];
  const m = useMutation();
  const loc = here?.location;
  const full = locations.find((l) => l.id === loc?.id);
  return (
    <div className="space-y-3">
      <Section title="Where is the party?">
        <label className="label" htmlFor="here-pick">Current location</label>
        <select id="here-pick" className="field mt-1" value={campaign.current_location_id ?? ''}
          onChange={(e) => void m.run(() => patch(`/api/campaigns/${cid}`, { current_location_id: e.target.value ? Number(e.target.value) : null }))}>
          <option value="">Nowhere set</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <ErrorText>{m.error}</ErrorText>
      </Section>
      {loc && full && (
        <Section title={loc.name} actions={<RevealButton on={full.revealed} onToggle={(v) => m.run(() => patch(`/api/locations/${full.id}`, { revealed: v }))} />}>
          {loc.trail.length > 0 && <p className="text-sm text-ink-soft">{loc.trail.join(' › ')} › {loc.name}</p>}
          {!full.revealed && <p className="text-sm font-semibold text-warn">Hidden from players. They see this location once you reveal it.</p>}
          <div className="mt-2 space-y-3">
            <TextArea label="Details (players see these once revealed)" rows={4} value={full.details} onSave={(v) => m.run(() => patch(`/api/locations/${full.id}`, { details: v }))} />
            <TextArea label="DM notes" rows={4} value={full.dm_notes} onSave={(v) => m.run(() => patch(`/api/locations/${full.id}`, { dm_notes: v }))} />
          </div>
          <p className="mt-2 text-sm text-ink-soft">{here.npcs.length} NPC{here.npcs.length === 1 ? '' : 's'} here · {here.places.length} point{here.places.length === 1 ? '' : 's'} of interest</p>
        </Section>
      )}
    </div>
  );
}

function RevealButton({ on, onToggle }: { on: boolean; onToggle: (v: boolean) => void }) {
  return <button className={`btn ${on ? '' : 'btn-primary'}`} aria-pressed={on} onClick={() => onToggle(!on)}>{on ? 'Revealed · hide' : 'Reveal to players'}</button>;
}

function NoLocation({ cid }: { cid: number }) {
  return <p className="text-ink-soft">No current location. Set one under <Link className="underline" to={`/c/${cid}/dm/here`}>Current location</Link>.</p>;
}

type NpcSort = 'name' | 'cr';
const FILTERS = [
  { key: 'race', label: 'Species' }, { key: 'gender', label: 'Gender' }, { key: 'alignment', label: 'Alignment' },
  { key: 'role', label: 'Role' }, { key: 'npc_class', label: 'Class' },
] as const;
type FilterKey = (typeof FILTERS)[number]['key'];

/** CR as a number for sorting ("1/2" -> 0.5). Sorting only: the rules code never uses this. */
function crNumber(cr: string): number {
  const [a, b] = cr.split('/');
  const n = b ? Number(a) / Number(b) : Number(a);
  return Number.isFinite(n) ? n : -1;
}

/** All NPCs in the campaign: search, filter, sort, open one. "Create NPC" goes to the NPC generator page. */
function NpcsSection({ cid }: { cid: number }) {
  const npcs = useQuery<Npc[]>(`/api/campaigns/${cid}/npcs`);
  const locations = useQuery<Location[]>(`/api/campaigns/${cid}/locations`).data ?? [];
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<NpcSort>('name');
  const [filters, setFilters] = useState<Partial<Record<FilterKey, string>>>({});
  const [openId, setOpenId] = useState<number | null>(null);
  const all = npcs.data ?? [];
  const open = all.find((n) => n.id === openId);
  const options = (k: FilterKey) => [...new Set(all.map((n) => n[k]).filter(Boolean))].sort((x, y) => x.localeCompare(y));
  const placeName = (id: number | null) => locations.find((l) => l.id === id)?.name ?? '';
  const needle = q.trim().toLowerCase();
  const rows = all
    .filter((n) => !needle || [n.name, n.race, n.role, n.npc_class, n.faction, n.gender, n.alignment, ...n.tags].join(' ').toLowerCase().includes(needle))
    .filter((n) => FILTERS.every(({ key }) => !filters[key] || n[key] === filters[key]))
    .sort((a, b) => sort === 'cr' ? crNumber(b.challenge_rating) - crNumber(a.challenge_rating) || a.name.localeCompare(b.name) : a.name.localeCompare(b.name));
  const active = Object.values(filters).some(Boolean) || !!needle;
  return (
    <div className="space-y-3">
      <Section title="All NPCs" actions={<Link className="btn btn-primary" to={`/c/${cid}/dm/npcs/new`}>Create NPC</Link>}>
        <div className="grid gap-2 md:grid-cols-[1fr_auto]">
          <div>
            <label className="label" htmlFor="npc-search">Search</label>
            <input id="npc-search" type="search" className="field mt-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, species, role, faction, tag…" />
          </div>
          <div>
            <label className="label" htmlFor="npc-sort">Sort by</label>
            <select id="npc-sort" className="field mt-1" value={sort} onChange={(e) => setSort(e.target.value as NpcSort)}>
              <option value="name">Name (A–Z)</option>
              <option value="cr">Challenge rating (high to low)</option>
            </select>
          </div>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-5">
          {FILTERS.map(({ key, label }) => (
            <div key={key}>
              <label className="label" htmlFor={`npc-f-${key}`}>{label}</label>
              <select id={`npc-f-${key}`} className="field mt-1" value={filters[key] ?? ''} onChange={(e) => setFilters({ ...filters, [key]: e.target.value || undefined })}>
                <option value="">Any</option>
                {options(key).map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </div>
          ))}
        </div>
        {active && <button className="btn btn-ghost mt-2 text-sm" onClick={() => { setQ(''); setFilters({}); }}>Clear search and filters</button>}
        {!npcs.data ? <Loading /> : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <caption className="sr-only">NPCs ({rows.length} of {all.length})</caption>
              <thead>
                <tr className="border-b border-rule">
                  <th scope="col" className="py-2 pr-2">Name</th><th scope="col" className="pr-2">Species</th><th scope="col" className="pr-2">Gender</th>
                  <th scope="col" className="pr-2">Class</th><th scope="col" className="pr-2">Role</th><th scope="col" className="pr-2">Alignment</th>
                  <th scope="col" className="pr-2">CR</th><th scope="col" className="pr-2">Location</th><th scope="col">Met</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((n) => (
                  <tr key={n.id} className="border-b border-rule">
                    <td className="py-1 pr-2"><button className="min-h-[44px] text-left font-semibold text-accent underline-offset-2 hover:underline" onClick={() => setOpenId(n.id)}>{n.name}</button></td>
                    <td className="pr-2">{n.race}</td><td className="pr-2">{n.gender}</td><td className="pr-2">{n.npc_class}</td>
                    <td className="pr-2">{n.role}</td><td className="pr-2">{n.alignment}</td><td className="pr-2">{n.challenge_rating}</td>
                    <td className="pr-2">{placeName(n.location_id)}</td><td>{n.revealed ? 'Yes' : 'No'}</td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={9} className="py-3 text-ink-soft">{all.length ? 'No NPCs match.' : 'No NPCs yet. Press Create NPC.'}</td></tr>}
              </tbody>
            </table>
            <p className="mt-1 text-sm text-ink-soft">{rows.length} of {all.length} NPCs</p>
          </div>
        )}
      </Section>
      <BottomSheet open={!!open} onClose={() => setOpenId(null)} title={open?.name ?? ''} wide>
        {open && <NpcDetail npc={open} onClose={() => setOpenId(null)} />}
      </BottomSheet>
    </div>
  );
}

/** Create NPC: the generator, an SRD stat block, or a blank NPC. */
function CreateNpcSection({ cid }: { cid: number }) {
  const nav = useNavigate();
  const [sbQuery, setSbQuery] = useState('');
  const [blank, setBlank] = useState('');
  const statblocks = useQuery<{ key: string; name: string; cr: number }[]>(sbQuery.length > 1 ? `/api/srd/statblocks?q=${encodeURIComponent(sbQuery)}&limit=8` : null).data ?? [];
  const m = useMutation();
  const done = () => nav(`/c/${cid}/dm/npcs`);
  return (
    <div className="space-y-3">
      <Link className="btn btn-ghost" to={`/c/${cid}/dm/npcs`}>← Back to all NPCs</Link>
      <Section title="NPC generator"><NpcGenerator cid={cid} /></Section>
      <Section title="From an SRD stat block">
        <label className="label" htmlFor="sb-search">Search SRD creatures</label>
        <input id="sb-search" type="search" className="field mt-1" value={sbQuery} onChange={(e) => setSbQuery(e.target.value)} placeholder="e.g. guard, wolf, mage" />
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {statblocks.map((s) => (
            <li key={s.key}><button className="chip min-h-[44px]" onClick={() => m.run(() => post<Npc>(`/api/campaigns/${cid}/npcs/from-statblock`, { statblock_key: s.key })).then((n) => n && done())}>+ {s.name} (CR {s.cr})</button></li>
          ))}
        </ul>
      </Section>
      <Section title="Blank NPC">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void m.run(() => post<Npc>(`/api/campaigns/${cid}/npcs`, { name: blank.trim() })).then((n) => n && done()); }}>
          <div className="min-w-[12rem] flex-1">
            <label className="label" htmlFor="blank-npc">Name</label>
            <input id="blank-npc" className="field mt-1" value={blank} onChange={(e) => setBlank(e.target.value)} />
          </div>
          <button className="btn btn-primary" disabled={!blank.trim() || m.busy}>Create</button>
        </form>
      </Section>
      <ErrorText>{m.error}</ErrorText>
    </div>
  );
}

/** Points of interest: the places inside the current location. */
function PlacesSection({ cid }: { cid: number }) {
  const here = useHere(cid).data;
  const [name, setName] = useState('');
  const m = useMutation();
  if (!here) return <Loading />;
  if (!here.location) return <Section title="Points of interest"><NoLocation cid={cid} /></Section>;
  const parent = here.location.id;
  return (
    <Section title={`Inside ${here.location.name}`}>
      {!here.places.length && <p className="text-ink-soft">No places inside this location yet.</p>}
      <ul className="space-y-3">
        {here.places.map((pl: Place) => (
          <li key={pl.id} className="rounded-lg border border-rule p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-lg font-semibold">{pl.name}</h3>
              <div className="flex flex-wrap gap-2">
                <RevealButton on={!!pl.revealed} onToggle={(v) => m.run(() => patch(`/api/locations/${pl.id}`, { revealed: v }))} />
                <button className="btn" onClick={() => m.run(() => patch(`/api/campaigns/${cid}`, { current_location_id: pl.id }))}>Party goes here</button>
              </div>
            </div>
            {pl.details && <Markdown text={pl.details} className="mt-1 text-sm" />}
            {pl.dm_notes && <p className="mt-1 text-sm text-ink-soft"><strong>DM:</strong> {pl.dm_notes}</p>}
          </li>
        ))}
      </ul>
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => {
        e.preventDefault();
        void m.run(() => post(`/api/campaigns/${cid}/locations`, { name, parent_id: parent })).then((r) => r && setName(''));
      }}>
        <div className="min-w-[12rem] flex-1">
          <label className="label" htmlFor="poi-name">New point of interest</label>
          <input id="poi-name" className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. The old well" />
        </div>
        <button className="btn btn-primary" disabled={!name.trim() || m.busy}>Add</button>
      </form>
      <ErrorText>{m.error}</ErrorText>
    </Section>
  );
}

/** Campaign settings: name and description, DMs and players (by user name), currencies. */
function SettingsSection({ campaign }: { campaign: Campaign }) {
  const { run, error } = useMutation();
  const { refresh } = useAuth();
  const [name, setName] = useState(campaign.name);
  return (
    <div className="space-y-3">
      <Section title="Campaign">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => patch(`/api/campaigns/${campaign.id}`, { name: name.trim() })).then(refresh); }}>
          <div className="min-w-[14rem] flex-1">
            <label className="label" htmlFor="camp-name">Campaign name</label>
            <input id="camp-name" className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <button className="btn" disabled={!name.trim() || name.trim() === campaign.name}>Rename</button>
        </form>
        <div className="mt-3"><TextArea label="Description (players can see this)" rows={2} value={campaign.description} onSave={(v) => run(() => patch(`/api/campaigns/${campaign.id}`, { description: v }))} /></div>
        <ErrorText>{error}</ErrorText>
      </Section>
      <AccessTab cid={campaign.id} />
      <CurrencyTab cid={campaign.id} />
      <ExportSection campaign={campaign} />
      <RecoveryKeySection cid={campaign.id} />
    </div>
  );
}

/** A DM recovery key: if every DM is locked out of their account, entering it from any account makes that account
 * a DM again. Shown once; only a hash is stored. */
function RecoveryKeySection({ cid }: { cid: number }) {
  const status = useQuery<{ exists: boolean; created_at: string | null }>(`/api/campaigns/${cid}/recovery-key`).data;
  const [key, setKey] = useState('');
  const m = useMutation();
  return (
    <Section title="DM recovery key">
      <p className="text-sm text-ink-soft">
        If you lose access to your email, sign in with a new account and enter this key under Account settings to become
        a DM of this campaign again. Keep it somewhere safe and private: anyone with it can become a DM. It works once.
      </p>
      <p className="mt-2">{status?.exists ? `A key exists (made ${new Date(status.created_at ?? '').toLocaleDateString()}).` : 'No key yet.'}</p>
      {key && (
        <div className="mt-2 rounded-lg border-2 border-accent p-3" role="status">
          <p className="text-sm font-semibold">Your new key. Write it down now: it won’t be shown again.</p>
          <p className="mt-1 select-all break-all font-mono text-lg font-bold" aria-label="Recovery key">{key}</p>
          <button className="btn mt-2" onClick={() => void navigator.clipboard?.writeText(key)}>Copy</button>
        </div>
      )}
      <button className="btn mt-2" disabled={m.busy} onClick={() => {
        if (status?.exists && !confirm('Make a new key? The old one will stop working.')) return;
        void m.run(() => post<{ key: string }>(`/api/campaigns/${cid}/recovery-key`)).then((r) => r && setKey(r.key));
      }}>{status?.exists ? 'Make a new key' : 'Make a recovery key'}</button>
      <ErrorText>{m.error}</ErrorText>
    </Section>
  );
}

interface Premade {
  id: string; name: string; class_name: string; race: string; background: string; pitch: string;
  max_hp: number; armor_class: number; speed: number;
}

/** Ready-made level-1 characters, three per SRD class. Original characters; numbers come from the SRD. */
function PremadePicker({ cid, onDone }: { cid: number; onDone: () => void }) {
  const list = useQuery<Premade[]>('/api/premades').data;
  const [cls, setCls] = useState('');
  const [playedBy, setPlayedBy] = useState('');
  const m = useMutation();
  const classes = [...new Set(list?.map((p) => p.class_name))];
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="pm-class">Class</label>
          <select id="pm-class" className="field mt-1" value={cls} onChange={(e) => setCls(e.target.value)}>
            <option value="">All classes</option>
            {classes.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="pm-player">Played by (optional)</label>
          <input id="pm-player" className="field mt-1" value={playedBy} onChange={(e) => setPlayedBy(e.target.value)} />
        </div>
      </div>
      {!list ? <Loading /> : (
        <ul className="grid gap-2 md:grid-cols-2">
          {list.filter((p) => !cls || p.class_name === cls).map((p) => (
            <li key={p.id} className="rounded-lg border border-rule p-3">
              <h3 className="font-display text-lg font-semibold">{p.name}</h3>
              <p className="text-sm text-ink-soft">{p.race} {p.class_name} 1 · {p.background} · HP {p.max_hp} · AC {p.armor_class} (no armor) · Speed {p.speed}</p>
              <p className="mt-1 text-sm">{p.pitch}</p>
              <button className="btn btn-primary mt-2" disabled={m.busy} aria-label={`Add ${p.name} to the party`}
                onClick={() => void m.run(() => post(`/api/campaigns/${cid}/players/premade`, { premade_id: p.id, player_name: playedBy.trim() })).then((r) => r && onDone())}>
                Add to party
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-ink-soft">Original characters written for this app. Scores use the SRD Standard Array; skills, hit points, Armor Class (without armor) and Speed follow the SRD 5.2.1 rules for their class, species and background. Add armor and gear, then adjust AC.</p>
      <ErrorText>{m.error}</ErrorText>
    </div>
  );
}

/** Download the whole campaign as one file in the import format. */
function ExportSection({ campaign }: { campaign: Campaign }) {
  const m = useMutation();
  return (
    <Section title="Export campaign">
      <p className="text-sm text-ink-soft">
        Download this campaign as one file: notes, locations, characters (with their coins), NPCs, items, custom currencies
        and the party fund. Import it again from All campaigns, here or on another server. Not included: the ledger and loot
        log, maps, encounters, people's access, and players' notes on NPCs.
      </p>
      <button className="btn mt-2" disabled={m.busy} onClick={() => void m.run(async () => {
        const data = await api<unknown>(`/api/campaigns/${campaign.id}/export`);
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${campaign.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'campaign'}.campaign.json`;
        a.click();
        URL.revokeObjectURL(a.href);
        return true;
      })}>Download campaign file</button>
      <ErrorText>{m.error}</ErrorText>
    </Section>
  );
}
