import { useState } from 'react';
import { del, patch, post, useMutation, useQuery } from '@/api/client';
import type { Campaign, Currency, MapT, Member, Npc, Player, Transaction } from '@/api/types';
import { useAuth } from '@/ui/auth';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { ContainerView, ErrorText, HpBar, KeyStats, Loading, Section, Tabs, TextArea, TransactionList, cap, formatCoins } from '@/ui/components/common';
import { NpcDetail, PlayerEditor } from '@/ui/components/editors';
import { MapView } from '@/ui/components/MapView';
import { SplitForm, TransferForm } from '@/ui/components/money';
import { NpcGenerator } from '@/ui/components/NpcGenerator';
import { PageHeader } from '@/ui/components/PageHeader';
import { useRole } from '@/ui/role';

type Tab = 'party' | 'npcs' | 'generator' | 'money' | 'notes' | 'currencies' | 'access';
const TABS: { id: Tab; label: string }[] = [
  { id: 'party', label: 'Party' }, { id: 'npcs', label: 'NPCs' }, { id: 'generator', label: 'NPC generator' },
  { id: 'money', label: 'Party fund & loot' }, { id: 'notes', label: 'Notes' },
  { id: 'currencies', label: 'Currencies' }, { id: 'access', label: 'Players & access' },
];

export default function DmCampaignPage() {
  const { cid } = useRole();
  const [tab, setTab] = useState<Tab>(() => {
    const saved = sessionStorage.getItem('dm-tab') as Tab | null;
    return saved && TABS.some((x) => x.id === saved) ? saved : 'party';
  });
  const campaign = useQuery<Campaign>(`/api/campaigns/${cid}`);
  if (!cid) return null;
  if (!campaign.data) return campaign.error ? <ErrorText>{campaign.error}</ErrorText> : <Loading />;
  const choose = (t: Tab) => { setTab(t); sessionStorage.setItem('dm-tab', t); };
  return (
    <div>
      <PageHeader title={campaign.data.name} subtitle="DM · Campaign" />
      <Tabs label="Campaign sections" tabs={TABS} value={tab} onChange={choose} />
      {tab === 'party' && <PartyTab cid={cid} />}
      {tab === 'npcs' && <NpcsTab cid={cid} />}
      {tab === 'generator' && <Section title="NPC generator"><NpcGenerator cid={cid} /></Section>}
      {tab === 'money' && <MoneyTab cid={cid} campaign={campaign.data} />}
      {tab === 'notes' && <NotesTab campaign={campaign.data} />}
      {tab === 'currencies' && <CurrencyTab cid={cid} />}
      {tab === 'access' && <AccessTab cid={cid} />}
    </div>
  );
}

function PartyTab({ cid }: { cid: number }) {
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`);
  const currencies = useQuery<Currency[]>(`/api/campaigns/${cid}/currencies`).data;
  const [editing, setEditing] = useState<Player | 'new' | null>(null);
  return (
    <Section title="Party roster" actions={<button className="btn btn-primary" onClick={() => setEditing('new')}>Add player</button>}>
      {!players.data && <Loading />}
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {players.data?.map((p) => (
          <li key={p.id} className="rounded-lg border border-rule p-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-lg font-semibold">{p.name}</h3>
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
    </Section>
  );
}

function NpcsTab({ cid }: { cid: number }) {
  const [q, setQ] = useState('');
  const [tag, setTag] = useState('');
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (tag) params.set('tag', tag);
  const npcs = useQuery<Npc[]>(`/api/campaigns/${cid}/npcs?${params}`);
  const tags = useQuery<string[]>(`/api/campaigns/${cid}/npc-tags`).data ?? [];
  const [openId, setOpenId] = useState<number | null>(null);
  const open = npcs.data?.find((n) => n.id === openId);
  const [sbQuery, setSbQuery] = useState('');
  const statblocks = useQuery<{ key: string; name: string; cr: number }[]>(sbQuery.length > 1 ? `/api/srd/statblocks?q=${encodeURIComponent(sbQuery)}&limit=8` : null).data ?? [];
  const m = useMutation();
  return (
    <div className="space-y-3">
      <Section title="NPC library">
        <div className="flex flex-wrap gap-2">
          <div className="min-w-[12rem] flex-1">
            <label className="label" htmlFor="npc-search">Search name, race, role, faction, tags</label>
            <input id="npc-search" type="search" className="field mt-1" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Filter by tag">
          <button className={`chip ${!tag ? 'bg-accent text-accent-ink' : ''}`} onClick={() => setTag('')} aria-pressed={!tag}>All</button>
          {tags.map((t) => <button key={t} className={`chip ${tag === t ? 'bg-accent text-accent-ink' : ''}`} aria-pressed={tag === t} onClick={() => setTag(tag === t ? '' : t)}>#{t}</button>)}
        </div>
        <ul className="mt-3 divide-y divide-rule">
          {npcs.data?.map((n) => (
            <li key={n.id}>
              <button className="flex min-h-[44px] w-full flex-wrap items-center justify-between gap-2 py-2 text-left" onClick={() => setOpenId(n.id)}>
                <span>
                  <strong>{n.name}</strong> <span className="text-ink-soft">· {[n.race, n.role].filter(Boolean).join(' ')} · CR {n.challenge_rating}</span>
                  {!n.revealed && <span className="ml-1 text-xs text-ink-soft">(not met)</span>}
                </span>
                <span className={`chip ${n.disposition === 'hostile' ? 'text-bad' : n.disposition === 'friendly' ? 'text-good' : ''}`}>{cap(n.disposition)}</span>
              </button>
            </li>
          ))}
          {npcs.data && !npcs.data.length && <li className="py-2 text-ink-soft">No NPCs match.</li>}
        </ul>
      </Section>
      <Section title="Add from an SRD stat block">
        <label className="label" htmlFor="sb-search">Search SRD creatures</label>
        <input id="sb-search" type="search" className="field mt-1" value={sbQuery} onChange={(e) => setSbQuery(e.target.value)} placeholder="e.g. guard, wolf, mage" />
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {statblocks.map((s) => (
            <li key={s.key}><button className="chip min-h-[44px]" onClick={() => m.run(() => post<Npc>(`/api/campaigns/${cid}/npcs/from-statblock`, { statblock_key: s.key })).then((n) => n && setOpenId(n.id))}>+ {s.name} (CR {s.cr})</button></li>
          ))}
        </ul>
        <ErrorText>{m.error}</ErrorText>
      </Section>
      <BottomSheet open={!!open} onClose={() => setOpenId(null)} title={open?.name ?? ''} wide>
        {open && <NpcDetail npc={open} onClose={() => setOpenId(null)} />}
      </BottomSheet>
    </div>
  );
}

export function MapTab({ cid }: { cid: number }) {
  const maps = useQuery<MapT[]>(`/api/campaigns/${cid}/maps`);
  const [mapId, setMapId] = useState<number | null>(null);
  const m = useMutation();
  const list = maps.data ?? [];
  const current = list.find((x) => x.id === mapId) ?? list.find((x) => !x.location_id) ?? list[0];
  return (
    <Section title="Map" actions={
      <>
        {list.length > 1 && (
          <select aria-label="Choose map" className="field w-auto" value={current?.id ?? ''} onChange={(e) => setMapId(Number(e.target.value))}>
            {list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        )}
        <button className="btn" onClick={() => m.run(() => post<MapT>(`/api/campaigns/${cid}/maps`, { name: `Map ${list.length + 1}` })).then((x) => x && setMapId(x.id))}>New map</button>
      </>
    }>
      {current ? <MapView cid={cid} map={current} onOpenMap={setMapId} /> : <p className="text-ink-soft">No maps yet.</p>}
      <ErrorText>{m.error}</ErrorText>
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
  return (
    <Section title="Campaign notes">
      <div className="space-y-3">
        <TextArea label="Description" rows={2} value={campaign.description} onSave={(v) => run(() => patch(`/api/campaigns/${campaign.id}`, { description: v }))} />
        <TextArea label="Notes (DM only)" rows={12} value={campaign.notes} onSave={(v) => run(() => patch(`/api/campaigns/${campaign.id}`, { notes: v }))} />
      </div>
      <ErrorText>{error}</ErrorText>
    </Section>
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

/** Who can open this campaign. People sign in with their email (no password); the DM decides what they see. */
function AccessTab({ cid }: { cid: number }) {
  const members = useQuery<Member[]>(`/api/campaigns/${cid}/members`);
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`).data ?? [];
  const { me, refresh } = useAuth();
  const [email, setEmail] = useState('');
  const [who, setWho] = useState('');
  const m = useMutation();
  const taken = new Set(members.data?.filter((x) => x.player_id).map((x) => x.player_id));
  return (
    <Section title="Players & access">
      <p className="mb-3 text-sm text-ink-soft">
        Add the email address each person will sign in with. Players only see their own character and what you reveal.
        Co-DMs see everything. Nobody needs a password: they get a one-time sign-in link.
      </p>
      {!members.data && <Loading />}
      <ul className="divide-y divide-rule">
        {members.data?.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0">
              <p className="truncate font-semibold">{x.email}{x.email === me?.email && ' (you)'}</p>
              <p className="text-sm text-ink-soft">
                {x.role === 'dm' ? 'DM' : `Player · ${x.player_name ?? 'no character'}`}
                {!x.signed_in_before && ' · hasn’t signed in yet'}
              </p>
            </div>
            <button className="btn btn-ghost text-sm" disabled={m.busy}
              onClick={() => { if (confirm(`Remove ${x.email} from this campaign?`)) void m.run(() => del(`/api/campaigns/${cid}/members/${x.id}`)).then(refresh); }}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => {
        e.preventDefault();
        const body = who === 'dm' ? { email, role: 'dm' } : { email, role: 'player', player_id: Number(who) };
        void m.run(() => post(`/api/campaigns/${cid}/members`, body)).then((r) => { if (r) { setEmail(''); setWho(''); } });
      }}>
        <div className="min-w-[14rem] flex-1">
          <label className="label" htmlFor="member-email">Email</label>
          <input id="member-email" type="email" required className="field mt-1" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="member-role">Access</label>
          <select id="member-role" required className="field mt-1" value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Choose…</option>
            {players.map((p) => <option key={p.id} value={p.id} disabled={taken.has(p.id)}>Player of {p.name}{taken.has(p.id) ? ' (taken)' : ''}</option>)}
            <option value="dm">Co-DM</option>
          </select>
        </div>
        <button className="btn btn-primary" disabled={m.busy || !email.trim() || !who}>Give access</button>
      </form>
      <ErrorText>{m.error}</ErrorText>
    </Section>
  );
}
