import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { DmLoreSection } from '@/ui/components/Lore';
import { api, del, patch, post, put, useMutation, useQuery } from '@/api/client';
import type { Campaign, CampaignPack, Currency, Location, MapT, Member, Npc, Player, PlayerNoteEntry, PlayerSheet, SharedItem, Transaction } from '@/api/types';
import { useAuth } from '@/ui/auth';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { ContainerView, ErrorText, FileButton, HpBar, KeyStats, Loading, Section, TextArea, TransactionList, formatCoins } from '@/ui/components/common';
import { BookmarksList } from '@/ui/pages/CompendiumPage';
import { Markdown } from '@/ui/components/Markdown';
import { SharedItemList } from '@/ui/components/SharedItemList';
import { AddPlayerNote, PlayerNotesLog } from '@/ui/components/PlayerNotesLog';
import { NpcDetail, PlayerEditor } from '@/ui/components/editors';
import { AddMapSheet, MapView } from '@/ui/components/MapView';
import { Icon } from '@/ui/components/Icon';
import { CampaignInvites } from '@/ui/components/CampaignInvites';
import { SplitForm, TransferForm } from '@/ui/components/money';
import { NpcGenerator } from '@/ui/components/NpcGenerator';
import { download, FILE_TYPES } from '@/ui/components/tabletFiles';
import { PackChecklist } from '@/ui/components/PackChecklist';
import { PageHeader, PlayHeader } from '@/ui/components/PageHeader';
import { useRole } from '@/ui/role';

export type DmSection = 'exploration' | 'notes' | 'player-notes' | 'bookmarks' | 'lore' | 'party' | 'inventory' | 'player' | 'npcs' | 'npc-new' | 'settings';

const TITLES: Record<DmSection, string> = {
  exploration: 'Exploration',
  notes: 'DM notes', 'player-notes': 'Player notes', bookmarks: 'Library bookmarks', lore: 'Lore documents',
  party: 'Party overview', inventory: 'Party inventory', player: 'Character', npcs: 'NPCs', 'npc-new': 'Create NPC',
  settings: 'Campaign',
};

/** DM pages reached from the top menu and its tabs (see Shell.tsx): Vault, Notes, Party and the Campaign page (settings). */
export default function DmCampaignPage({ section }: { section: DmSection }) {
  const { cid } = useRole();
  const campaign = useQuery<Campaign>(cid ? `/api/campaigns/${cid}` : null);
  if (!cid) return null;
  if (!campaign.data) return campaign.error ? <ErrorText>{campaign.error}</ErrorText> : <Loading />;
  return (
    <div>
      {section === 'settings'
        ? <PageHeader title={campaign.data.name} subtitle="Campaign" actions={<Link className="btn" to="/campaigns/all">View All Campaigns</Link>} />
        : section === 'exploration'
          ? <PlayHeader title="Exploration" subtitle={`DM · ${campaign.data.name}`} location={<DmCurrentLocation cid={cid} campaign={campaign.data} />} />
          : section !== 'player' && <PageHeader title={TITLES[section]} subtitle={`DM · ${campaign.data.name}`} />}
      {section === 'notes' && <DmNotesSection campaign={campaign.data} />}
      {section === 'player-notes' && <PlayerNotesList cid={cid} />}
      {section === 'bookmarks' && <BookmarksList />}
      {section === 'lore' && <DmLoreSection cid={cid} />}
      {section === 'party' && <PartyTab cid={cid} />}
      {section === 'exploration' && <div className="space-y-3">
        <Section title="Party status"><PlayPartyStatus cid={cid} /></Section>
      </div>}
      {section === 'inventory' && <InventorySection cid={cid} campaign={campaign.data} />}
      {section === 'player' && <DmPlayerSection cid={cid} />}
      {section === 'npcs' && <NpcsSection cid={cid} />}
      {section === 'npc-new' && <CreateNpcSection cid={cid} />}
      {section === 'settings' && <SettingsSection campaign={campaign.data} />}
    </div>
  );
}

/** The current location, with the full DM location editor one tap away. */
export function DmCurrentLocation({ cid, campaign }: { cid: number; campaign: Campaign }) {
  const locations = useQuery<Location[]>(`/api/campaigns/${cid}/locations`);
  const loc = locations.data?.find(x => x.id === campaign.current_location_id);
  return (
    <Section title="Current location" actions={<Link className="btn" to={`/c/${cid}/dm/location`}>Open location</Link>}>
      {locations.error ? <ErrorText>{locations.error}</ErrorText> : !locations.data ? <Loading /> : loc ? (
        <><h3 className="font-semibold">{loc.name}</h3>{loc.details && <Markdown text={loc.details} className="mt-2" />}</>
      ) : <p className="text-ink-soft">No current location selected.</p>}
    </Section>
  );
}

function PlayPartyStatus({ cid }: { cid: number }) {
  const q = useQuery<Player[]>(`/api/campaigns/${cid}/players`, { pollMs: 4000 });
  if (!q.data) return q.error ? <ErrorText>{q.error}</ErrorText> : <Loading />;
  return <ul className="grid gap-2 sm:grid-cols-2">{q.data.map(p => <li key={p.id} className="rounded-lg border border-rule p-3">
    <h3 className="font-semibold">{p.name}</h3><HpBar c={p} /><p className="text-sm">{p.conditions.join(', ') || 'No conditions'}</p>
  </li>)}</ul>;
}

/** Party › Overview: every character at a glance (who plays them, picture, class, species, gender, HP, AC, senses). */
function PartyTab({ cid }: { cid: number }) {
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`);
  const members = useQuery<Member[]>(`/api/campaigns/${cid}/members`).data ?? [];
  const [editing, setEditing] = useState<Player | 'new' | null>(null);
  const [picking, setPicking] = useState(false);
  return (
    <Section title="Party roster" actions={<>
      <button className="btn" onClick={() => setPicking(true)}>Add a premade character</button>
      <button className="btn btn-primary" onClick={() => setEditing('new')}>Add player</button>
    </>}>
      {!players.data && <Loading />}
      {players.data && !players.data.length && <p className="text-ink-soft">No characters yet. Add a player or a premade character.</p>}
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {players.data?.map((p) => (
          <li key={p.id} className="rounded-lg border border-rule p-3">
            <div className="flex items-start gap-3">
              <Portrait player={p} size={64} />
              <div className="min-w-0 flex-1">
                <h3 className="font-display text-lg font-semibold"><Link className="underline-offset-2 hover:underline" to={`/c/${cid}/dm/party/${p.id}`}>{p.name}</Link></h3>
                <p className="text-sm text-ink-soft">{playedBy(p, members)}</p>
              </div>
            </div>
            <dl className="mt-2 grid grid-cols-3 gap-x-2 gap-y-1 text-sm">
              <div><dt className="text-ink-soft">Class</dt><dd className="font-semibold">{p.class_name ? `${p.class_name} ${p.level}` : '—'}</dd></div>
              <div><dt className="text-ink-soft">Species</dt><dd className="font-semibold">{p.race || '—'}</dd></div>
              <div><dt className="text-ink-soft">Gender</dt><dd className="font-semibold">{p.gender || '—'}</dd></div>
            </dl>
            <div className="mt-2"><HpBar c={p} compact /></div>
            <div className="mt-2 grid grid-cols-2 gap-1.5 text-center">
              <div className="rounded-lg bg-paper-2 p-1.5"><div className="text-xs text-ink-soft">AC</div><div className="text-xl font-bold">{p.armor_class}</div></div>
              <div className="rounded-lg bg-paper-2 p-1.5" title="Passive Wisdom (Perception), computed"><div className="text-xs text-ink-soft">Passive Perception</div><div className="text-xl font-bold">{p.derived.passive_perception}</div></div>
            </div>
            {p.conditions.length > 0 && <p className="mt-1 text-sm text-warn">{p.conditions.join(', ')}</p>}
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

/** "User name: …" for the account that plays this character, else the "played by" name the DM typed. */
export function playedBy(p: Player, members: Member[]) {
  const m = members.find((x) => x.role === 'player' && x.player_id === p.id);
  if (m?.username) return `Played by ${m.username}`;
  if (p.player_name) return `Played by ${p.player_name} (no account yet)`;
  return 'No player yet';
}

/** A character's picture, or their initial when there is none. */
export function Portrait({ player, size = 56 }: { player: Pick<Player, 'id' | 'name' | 'portrait_file'>; size?: number }) {
  const style = { width: size, height: size };
  if (player.portrait_file) {
    return <img src={`/api/players/${player.id}/portrait?v=${encodeURIComponent(player.portrait_file)}`} alt={`Picture of ${player.name}`} style={style}
      className="shrink-0 rounded-full border border-rule object-cover" />;
  }
  return (
    <span aria-hidden="true" style={style} className="flex shrink-0 items-center justify-center rounded-full bg-accent font-display text-xl font-bold text-accent-ink">
      {player.name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  );
}

export function MapTab({ cid }: { cid: number }) {
  const maps = useQuery<MapT[]>(`/api/campaigns/${cid}/maps`);
  const [mapId, setMapId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const list = maps.data ?? [];
  const current = list.find((x) => x.id === mapId) ?? list.find((x) => x.is_default) ?? list.find((x) => !x.location_id) ?? list[0];
  return (
    <Section title="Map" actions={
      <>
        {list.length > 1 && (
          <select aria-label="Choose map" className="field w-auto" value={current?.id ?? ''} onChange={(e) => setMapId(Number(e.target.value))}>
            {list.map((x) => <option key={x.id} value={x.id}>{x.name}{x.is_default ? ' (default)' : ''}</option>)}
          </select>
        )}
        <button className="btn" onClick={() => setAdding(true)}><Icon name="plus" size={18} /> Add map</button>
      </>
    }>
      {current ? <MapView key={current.id} cid={cid} map={current} onOpenMap={setMapId} /> : maps.data && (
        <div className="rounded-lg border border-dashed border-rule p-6 text-center">
          <Icon name="map" size={36} className="mx-auto text-ink-soft" />
          <p className="mt-2 font-semibold">No maps yet.</p>
          <p className="text-sm text-ink-soft">Add a map pack, an image, or try the sample map.</p>
          <button className="btn btn-primary mt-3" onClick={() => setAdding(true)}>Add a map</button>
        </div>
      )}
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

function DmNotesSection({ campaign }: { campaign: Campaign }) {
  const { run, error } = useMutation();
  return (
    <Section title="Campaign notes (only DMs see these)">
      <TextArea label="Notes (DM only)" rows={12} value={campaign.notes} onSave={(v) => run(() => patch(`/api/campaigns/${campaign.id}`, { notes: v }))} />
      <ErrorText>{error}</ErrorText>
    </Section>
  );
}

type PlayerNotes = { id: number; name: string; notes: string; backstory: string; entries: PlayerNoteEntry[]; npc_notes: { npc_id: number; npc_name: string; text: string }[] };

/** Every player's own notes, backstory and notes on NPCs (read only: they're the players' words), one player at a time
 * or all of them. */
function PlayerNotesList({ cid }: { cid: number }) {
  const q = useQuery<PlayerNotes[]>(`/api/campaigns/${cid}/player-notes`);
  const [who, setWho] = useState<number | 'all'>('all');
  if (q.error) return <ErrorText>{q.error}</ErrorText>;
  if (!q.data) return <Loading />;
  if (!q.data.length) return <Section title="Player notes"><p className="text-ink-soft">No player characters yet.</p></Section>;
  const shown = who === 'all' ? q.data : q.data.filter((p) => p.id === who);
  return (
    <div className="space-y-3">
      <div role="group" aria-label="Whose notes" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
        {[{ id: 'all' as const, name: 'All players' }, ...q.data].map((p) => (
          <button key={p.id} type="button" className={`btn shrink-0 ${who === p.id ? 'btn-primary' : ''}`} aria-pressed={who === p.id} onClick={() => setWho(p.id)}>{p.name}</button>
        ))}
      </div>
      {shown.map((p) => (
        <Section key={p.id} title={p.name}>
          <PlayerNotesLog entries={p.entries} />
          <AddPlayerNote endpoint={`/api/campaigns/${cid}/players/${p.id}/note-entries`} dm />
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
  const inUse = list.filter((c) => c.active).sort((a, b) => b.value_in_copper - a.value_in_copper);
  return (
    <Section title="Currencies">
      <p>In use: <strong>{inUse.map((c) => `${c.name} (${c.abbreviation})`).join(', ') || '…'}</strong></p>
      <p className="mt-2 text-sm text-ink-soft">
        To pick which coins the campaign uses, add your own currencies with exchange rates, or convert between them,
        switch on the <Link className="underline" to={`/c/${cid}/dm/addons`}>Currency add-on</Link>.
      </p>
    </Section>
  );
}

/** Who can open this campaign: DMs and players, listed by user name, and adding people by invite (the person accepts).
 * People sign in with a magic link. */
function AccessTab({ cid }: { cid: number }) {
  const members = useQuery<Member[]>(`/api/campaigns/${cid}/members`);
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`).data ?? [];
  const { me, refresh } = useAuth();
  const m = useMutation();
  const taken = new Set(members.data?.filter((x) => x.player_id).map((x) => x.player_id));
  const [editing, setEditing] = useState<Member | null>(null);
  const [dm, setDm] = useState(false);
  const [character, setCharacter] = useState('');
  const row = (x: Member) => (
    <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
      <div className="min-w-0">
        <p className="truncate font-semibold">
          {x.username ?? <span className="italic text-ink-soft">No user name yet</span>}
          {x.id && x.email === me?.email && ' (you)'}
          {x.role === 'dm' && <span className="ml-2 rounded-full bg-accent px-2 py-1 text-xs text-accent-ink">DM</span>}
          {x.demo && <span className="ml-2 rounded bg-paper-2 px-1.5 text-xs font-bold uppercase tracking-wide text-ink-soft">Demo</span>}
        </p>
        <p className="truncate text-sm text-ink-soft">
          {x.role === 'player' && <>{x.player_name ?? 'no character'} · </>}{x.demo ? 'fake demo account' : x.email} · ID #{x.user_id}
          {!x.username && ' · hasn’t created their account yet'}
        </p>
      </div>
      <div className="flex flex-wrap gap-1">
        {!x.demo && x.email !== me?.email && <button className="btn text-sm" onClick={() => {
          m.clearError(); setEditing(x); setDm(x.role === 'dm'); setCharacter(String(x.player_id ?? ''));
        }}>Modify player</button>}
      <button className="btn btn-ghost text-sm" disabled={m.busy} aria-label={`Remove ${x.username ?? x.email}`}
        onClick={() => { if (confirm(`Remove ${x.username ?? x.email} from this campaign?`)) void m.run(() => del(`/api/campaigns/${cid}/members/${x.id}`)).then(refresh); }}>
        Remove
      </button>
      </div>
    </li>
  );
  return (
    <>
      <Section title="Players">
        <CampaignInvites key={cid} cid={cid} members={members.data ?? []} players={players} />
        <ErrorText>{members.error || (!editing ? m.error : '')}</ErrorText>
        {!members.data ? <Loading /> : <ul className="divide-y divide-rule" aria-label="Players">{members.data.map(row)}</ul>}
        <p className="mt-2 text-sm text-ink-soft">DMs can see and edit everything. At least one DM is required.</p>
        <BottomSheet title="Modify player" open={!!editing} onClose={() => setEditing(null)}>
          {editing && <form className="space-y-3" onSubmit={e => {
            e.preventDefault();
            if (dm && editing.role !== 'dm' && !confirm(`Grant ${editing.username ?? editing.email} full DM access?`)) return;
            void m.run(() => patch<Member>(`/api/campaigns/${cid}/members/${editing.id}`, {
              dm, player_id: character ? Number(character) : null,
            })).then(result => { if (result) { setEditing(null); void refresh(); } });
          }}>
            <strong>{editing.username ?? editing.email}</strong>
            <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" checked={dm} onChange={e => setDm(e.target.checked)} /> Dungeon Master (DM)
            </label>
            <label className="label">Character
              <select className="field mt-1" value={character} onChange={e => setCharacter(e.target.value)}>
                <option value="">Unassigned</option>
                {players.filter(p => p.id === editing.player_id || !taken.has(p.id)).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <ErrorText>{m.error}</ErrorText>
            <button className="btn btn-primary" disabled={m.busy}>Save changes</button>
          </form>}
        </BottomSheet>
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
  const members = useQuery<Member[]>(`/api/campaigns/${cid}/members`).data ?? [];
  const notes = useQuery<PlayerNotes[]>(`/api/campaigns/${cid}/player-notes`).data?.find(x => x.id === pid);
  const [editing, setEditing] = useState(false);
  const { run, error, busy } = useMutation();
  const p = players.data?.find((x) => x.id === pid);
  if (!players.data) return <Loading />;
  if (!p) return <ErrorText>That character isn’t in this campaign.</ErrorText>;
  return (
    <div>
      <PageHeader title={p.name} subtitle={['DM', p.race, p.class_name && `${p.class_name} ${p.level}`, playedBy(p, members)].filter(Boolean).join(' · ')} />
      <div className="grid gap-3 lg:grid-cols-2">
        <Section title="At a glance" actions={<button className="btn" onClick={() => setEditing(true)}>Edit character</button>}>
          <PortraitEditor player={p} />
          <p className="mb-2 text-sm">{[p.gender, p.race].filter(Boolean).join(' · ') || 'No gender or species set'}</p>
          <HpBar c={p} />
          <div className="mt-2"><KeyStats c={p} /></div>
          {p.conditions.length > 0 && <p className="mt-1 text-sm text-warn">{p.conditions.join(', ')}</p>}
          {!!p.downtime_exhaustion && <p className="mt-2 text-warn">Exhaustion: {p.downtime_exhaustion}{p.downtime_disadvantage ? ' · Disadvantage on ability checks' : ''}</p>}
          <button className="btn mt-2" disabled={busy} onClick={() => { if (confirm(`Apply a long rest to ${p.name}?`)) void run(() => post(`/api/players/${p.id}/long-rest`)); }}>Long rest</button>
          <p className="mt-2">Wallet: <strong>{formatCoins(p.wallet, currencies)}</strong></p>
        </Section>
        <Section title="Player notes">
          {notes ? <PlayerNotesLog entries={notes.entries} /> : <Loading />}
          <AddPlayerNote endpoint={`/api/campaigns/${cid}/players/${p.id}/note-entries`} dm />
          <ErrorText>{error}</ErrorText>
        </Section>
        <Section title="Inventory">
          {sheet ? <ContainerView c={sheet.inventory} currencies={currencies} /> : <Loading />}
          {sheet?.other_containers.map((c) => <div key={c.id} className="mt-3"><ContainerView c={c} currencies={currencies} /></div>)}
        </Section>
        <Section title="Backstory">
          {p.backstory ? <Markdown text={p.backstory} /> : <p className="text-ink-soft">No backstory yet.</p>}
        </Section>
      </div>
      <BottomSheet open={editing} onClose={() => setEditing(false)} title={`Edit ${p.name}`} wide>
        {editing && <PlayerEditor cid={cid} player={p} onDone={() => setEditing(false)} />}
      </BottomSheet>
    </div>
  );
}

export function RevealButton({ on, onToggle }: { on: boolean; onToggle: (v: boolean) => void }) {
  return <button className={`btn ${on ? '' : 'btn-primary'}`} aria-pressed={on} onClick={() => onToggle(!on)}>{on ? 'Revealed · hide' : 'Reveal to players'}</button>;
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
      <Section title="All NPCs" actions={<Link className="btn btn-primary" to={`/c/${cid}/dm/vault/npcs/new`}>Create NPC</Link>}>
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

/** Create NPC: the generator, a creature's stat block (from a creature pack or homebrew), or a blank NPC. */
function CreateNpcSection({ cid }: { cid: number }) {
  const nav = useNavigate();
  const [sbQuery, setSbQuery] = useState('');
  const [blank, setBlank] = useState('');
  const statblocks = useQuery<{ key: string; name: string; cr: number }[]>(sbQuery.length > 1 ? `/api/srd/statblocks?q=${encodeURIComponent(sbQuery)}&limit=8` : null).data ?? [];
  const m = useMutation();
  const done = () => nav(`/c/${cid}/dm/vault/npcs`);
  return (
    <div className="space-y-3">
      <Link className="btn btn-ghost" to={`/c/${cid}/dm/vault/npcs`}>← Back to all NPCs</Link>
      <Section title="NPC generator"><NpcGenerator cid={cid} /></Section>
      <Section title="From a creature's stat block">
        <label className="label" htmlFor="sb-search">Search creatures</label>
        <input id="sb-search" type="search" className="field mt-1" value={sbQuery} onChange={(e) => setSbQuery(e.target.value)} placeholder="e.g. guard, wolf, mage" />
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {statblocks.map((s) => (
            <li key={s.key}><button className="chip min-h-[44px]" onClick={() => m.run(() => post<Npc>(`/api/campaigns/${cid}/npcs/from-statblock`, { statblock_key: s.key })).then((n) => n && done())}>+ {s.name} (CR {s.cr})</button></li>
          ))}
        </ul>
        {sbQuery.length > 1 && statblocks.length === 0 && <p className="mt-1 text-sm text-ink-soft">No creatures match.</p>}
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
      <CampaignPacksSection cid={campaign.id} />
      <CurrencyTab cid={campaign.id} />
      <CampaignBackups cid={campaign.id} />
      <section aria-label="Campaign actions" className="card grid grid-cols-2 divide-x divide-rule">
        <ExportSection campaign={campaign} />
        <DeleteCampaign campaign={campaign} />
      </section>
    </div>
  );
}

function DeleteCampaign({ campaign }: { campaign: Campaign }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const m = useMutation();
  return (
    <div className="min-w-0 p-2 sm:p-4">
      <button className="btn btn-danger w-full flex-wrap" onClick={() => { setTyped(''); m.clearError(); setOpen(true); }}>
        <Icon name="trash" size={18} /> Delete campaign
      </button>
      <p className="mt-2 text-center text-xs text-ink-soft">Move to Pending deletion</p>
      <BottomSheet title="Delete campaign?" open={open} onClose={() => setOpen(false)}>
        <p className="mb-3">Everyone will lose access until a DM recovers this campaign.</p>
        <label className="label" htmlFor="delete-name">Type <strong className="break-words whitespace-pre-wrap">{campaign.name}</strong> to confirm.</label>
        <input id="delete-name" autoComplete="off" className="field mt-2" value={typed} onChange={e => setTyped(e.target.value)} />
        <ErrorText>{m.error}</ErrorText>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn" disabled={m.busy} onClick={() => setOpen(false)}>Cancel</button>
          <button className="btn btn-danger" disabled={m.busy || !typed || typed !== campaign.name} onClick={() => void m.run(async () => {
            await api(`/api/campaigns/${campaign.id}`, { method: 'DELETE', json: { name: typed } });
            navigate('/campaigns', { replace: true });
            await refresh();
          })}>Confirm</button>
        </div>
      </BottomSheet>
    </div>
  );
}

/** Content packs the campaign runs on (picked at Create campaign): the DM's installed packs, plus any it already uses. */
function CampaignPacksSection({ cid }: { cid: number }) {
  const q = useQuery<{ packs: CampaignPack[] }>(`/api/campaigns/${cid}/packs`);
  const m = useMutation();
  const rows = q.data?.packs ?? [];
  const used = rows.filter((p) => p.used).map((p) => p.key);
  return (
    <Section title="Content packs">
      {!q.data ? <Loading /> : (
        <PackChecklist
          packs={rows.map((p) => ({ ...p, note: p.disabled
            ? 'Switched off on your account. The campaign keeps using it until you untick it.'
            : p.installed ? undefined : 'Not on your account (another DM added it). Untick to stop using it.' }))}
          value={used} disabled={m.busy}
          onChange={(keys) => void m.run(() => put(`/api/campaigns/${cid}/packs`, { packs: keys }))} />
      )}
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

function BackupPreview({ url }: { url: string }) {
  const [open, setOpen] = useState(false);
  const { data, error } = useQuery<{ name: string; summary: string; characters: string[]; locations: string[] }>(
    open ? url + '?preview=true' : null,
  );
  return (
    <details className="w-full" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer py-3 font-semibold">View backup</summary>
      {error ? <ErrorText>{error}</ErrorText> : !data ? <Loading /> : (
        <div className="space-y-1 break-words rounded-lg border border-rule p-3 text-sm">
          <strong>{data.name}</strong>
          {data.summary && <p>{data.summary}</p>}
          <p>Characters: {data.characters.join(', ') || 'None'}</p>
          <p>Locations: {data.locations.join(', ') || 'None'}</p>
        </div>
      )}
    </details>
  );
}


type Versions = { current: string; backups: { id: number; saved_at: string; activity_at: string }[] };

function CampaignBackups({ cid }: { cid: number }) {
  const base = `/api/campaigns/${cid}`;
  const { data, error } = useQuery<Versions>(base + '/backups', { pollMs: 60000 });
  const date = (s: string) => new Date(s).toLocaleString();
  return (
    <Section title="Campaign backups">
      <p className="text-sm text-ink-soft">One hour after the last saved change, the app saves a copy. Only the two newest backups are kept.</p>
      <ErrorText>{error}</ErrorText>
      {data && <>
        <ul className="divide-y divide-rule">
          <li className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div><strong>Current version</strong><p className="text-sm">Last activity {date(data.current)}</p></div>
            <a className="btn" href={base + '/file'} download>Download current</a>
          </li>
          {data.backups.map((b, i) => (
            <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div><strong>{i ? 'Previous backup' : 'Latest backup'}</strong>
                <p className="text-sm">Saved {date(b.saved_at)}</p>
                <p className="text-xs text-ink-soft">Last activity {date(b.activity_at)}</p>
              </div>
              <a className="btn" href={base + '/backups/' + b.id} download aria-label={'Download backup from ' + date(b.saved_at)}>Download</a>
              <BackupPreview url={base + '/backups/' + b.id} />
            </li>
          ))}
        </ul>
        {!data.backups.length && <p className="text-sm">No backups yet.</p>}
      </>}
      <p className="mt-2 text-sm text-ink-soft">Import a downloaded .tablet file to recover it as a separate campaign. These copies use the campaign export format and do not include accounts or all session history.</p>
    </Section>
  );
}

function ExportSection({ campaign }: { campaign: Campaign }) {
  const m = useMutation();
  return (
    <div className="min-w-0 p-2 sm:p-4">
      <button className="btn btn-primary w-full flex-wrap" disabled={m.busy} onClick={() => void m.run(async () => {
        await download(`/api/campaigns/${campaign.id}/file`, `campaign${FILE_TYPES.campaign}`);
        return true;
      })}><Icon name="download" size={18} /> Export campaign</button>
      <p className="mt-2 text-center text-xs text-ink-soft">Download a private .tablet copy</p>
      <ErrorText>{m.error}</ErrorText>
    </div>
  );
}

/** Add, replace or remove a character's picture. */
function PortraitEditor({ player }: { player: Player }) {
  const m = useMutation();
  return (
    <div className="mb-3 flex flex-wrap items-center gap-3">
      <Portrait player={player} size={72} />
      <div className="flex flex-wrap gap-2">
        <FileButton label={player.portrait_file ? 'Change picture' : 'Add picture'} accept="image/png,image/jpeg,image/gif,image/webp" disabled={m.busy}
          onFile={(f) => m.run(() => { const fd = new FormData(); fd.append('file', f); return api(`/api/players/${player.id}/portrait`, { method: 'POST', body: fd }); })} />
        {player.portrait_file && <button className="btn btn-ghost" disabled={m.busy} onClick={() => void m.run(() => del(`/api/players/${player.id}/portrait`))}>Remove picture</button>}
      </div>
      <ErrorText>{m.error}</ErrorText>
    </div>
  );
}
