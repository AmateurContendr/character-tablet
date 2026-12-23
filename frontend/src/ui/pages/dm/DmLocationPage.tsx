import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { patch, post, useMutation, useQuery } from '@/api/client';
import type { Campaign, Item, Location, MapT, Npc, Player } from '@/api/types';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { ErrorText, Loading, formatCoins, Section, TextArea } from '@/ui/components/common';
import { NpcDetail } from '@/ui/components/editors';
import { Icon } from '@/ui/components/Icon';
import { ClaimedTable, GiveTable } from '@/ui/components/ItemTable';
import { useCurrencies } from '@/ui/components/money';
import { Markdown } from '@/ui/components/Markdown';
import { AddMapSheet, MapView } from '@/ui/components/MapView';
import { useRole } from '@/ui/role';
import { RevealButton } from './DmCampaignPage';

export type LocationTab = 'info' | 'npcs' | 'places';

/**
 * DM › Location. Opens on the party's current location; "View other locations" opens any other one (kept in the
 * URL as ?at=<id>, so the Info / NPCs / Points of interest tabs stay on it).
 */
export default function DmLocationPage({ tab }: { tab: LocationTab }) {
  const { cid } = useRole();
  const [params, setParams] = useSearchParams();
  const campaign = useQuery<Campaign>(cid ? `/api/campaigns/${cid}` : null).data;
  const locations = useQuery<Location[]>(cid ? `/api/campaigns/${cid}/locations` : null);
  const [picking, setPicking] = useState(false);
  const m = useMutation();
  if (!cid) return null;
  if (locations.error) return <ErrorText>{locations.error}</ErrorText>;
  if (!campaign || !locations.data) return <Loading />;
  const all = locations.data;
  const at = Number(params.get('at')) || campaign.current_location_id || null;
  const loc = all.find((l) => l.id === at);
  const isCurrent = !!loc && loc.id === campaign.current_location_id;
  const open = (id: number) => { setPicking(false); setParams(id === campaign.current_location_id ? {} : { at: String(id) }); };
  const trail = loc ? trailOf(loc, all) : [];

  return (
    <div className="space-y-3">
      <header className="heading-rule mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          {trail.length > 0 && (
            <p className="text-sm text-ink-soft">
              {trail.map((t) => <span key={t.id}><button type="button" className="underline-offset-2 hover:underline" onClick={() => open(t.id)}>{t.name}</button> › </span>)}
            </p>
          )}
          <h1 className="font-display text-2xl font-bold text-ink md:text-3xl">{loc?.name ?? 'No location chosen'}</h1>
          <p className="text-ink-soft">{loc ? (isCurrent ? 'The party is here' : 'The party is somewhere else') : 'Choose where the party is, or add a place.'}</p>
        </div>
        <div className="no-print flex flex-wrap gap-2">
          {/* The address keeps ?at= afterwards: dropping it before the campaign reloads would flash the old location. */}
          {loc && !isCurrent && <button className="btn btn-primary" disabled={m.busy} onClick={() => void m.run(() => patch(`/api/campaigns/${cid}`, { current_location_id: loc.id }))}>Party goes here</button>}
          <button className="btn" onClick={() => setPicking(true)}><Icon name="pin" size={18} /> View other locations</button>
        </div>
      </header>
      <ErrorText>{m.error}</ErrorText>
      {!loc ? <NoLocation cid={cid} all={all} onOpen={open} />
        : tab === 'info' ? <InfoTab key={loc.id} cid={cid} loc={loc} isCurrent={isCurrent} />
        : tab === 'npcs' ? <NpcsTab cid={cid} loc={loc} />
        : <PlacesTab cid={cid} loc={loc} all={all} onOpen={open} />}
      <BottomSheet open={picking} onClose={() => setPicking(false)} title="Locations">
        <LocationTree all={all} currentId={campaign.current_location_id ?? null} viewingId={loc?.id ?? null} onOpen={open} />
        <NewLocationForm cid={cid} onAdded={open} />
      </BottomSheet>
    </div>
  );
}

function trailOf(loc: Location, all: Location[]) {
  const out: Location[] = [];
  let p = all.find((x) => x.id === loc.parent_id);
  while (p && out.length < 20) { out.unshift(p); p = all.find((x) => x.id === p!.parent_id); }
  return out;
}

function LocationTree({ all, currentId, viewingId, onOpen, parent = null, depth = 0 }: {
  all: Location[]; currentId: number | null; viewingId: number | null; onOpen: (id: number) => void; parent?: number | null; depth?: number;
}) {
  // Top level: locations without a parent, plus any whose parent is missing.
  const kids = all.filter((l) => (parent === null ? !l.parent_id || !all.some((x) => x.id === l.parent_id) : l.parent_id === parent));
  if (!kids.length) return depth === 0 ? <p className="text-ink-soft">No locations yet.</p> : null;
  return (
    <ul className={depth ? 'ml-4 border-l border-rule pl-2' : ''}>
      {kids.sort((a, b) => a.name.localeCompare(b.name)).map((l) => (
        <li key={l.id}>
          <button type="button" onClick={() => onOpen(l.id)} aria-current={l.id === viewingId ? 'page' : undefined}
            className={`flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2 text-left hover:bg-paper-2 ${l.id === viewingId ? 'font-bold text-accent' : ''}`}>
            {l.name}
            {l.id === currentId && <span className="chip text-xs">Party is here</span>}
            {!l.revealed && <span className="text-xs text-ink-soft">hidden</span>}
          </button>
          <LocationTree all={all} currentId={currentId} viewingId={viewingId} onOpen={onOpen} parent={l.id} depth={depth + 1} />
        </li>
      ))}
    </ul>
  );
}

function NewLocationForm({ cid, parentId, onAdded, label = 'New location' }: { cid: number; parentId?: number; onAdded?: (id: number) => void; label?: string }) {
  const [name, setName] = useState('');
  const m = useMutation();
  const id = `new-loc-${parentId ?? 'top'}`;
  return (
    <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => {
      e.preventDefault();
      void m.run(() => post<Location>(`/api/campaigns/${cid}/locations`, { name: name.trim(), parent_id: parentId ?? null })).then((r) => { if (r) { setName(''); onAdded?.(r.id); } });
    }}>
      <div className="min-w-[12rem] flex-1">
        <label className="label" htmlFor={id}>{label}</label>
        <input id={id} className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <button className="btn btn-primary" disabled={!name.trim() || m.busy}>Add</button>
      <ErrorText>{m.error}</ErrorText>
    </form>
  );
}

function NoLocation({ cid, all, onOpen }: { cid: number; all: Location[]; onOpen: (id: number) => void }) {
  return (
    <Section title="Where is the party?">
      <LocationTree all={all} currentId={null} viewingId={null} onOpen={onOpen} />
      <NewLocationForm cid={cid} onAdded={onOpen} />
    </Section>
  );
}

/** Location › Info: name, nicknames, population, population notes, details, DM notes and the place's map. */
function InfoTab({ cid, loc, isCurrent }: { cid: number; loc: Location; isCurrent: boolean }) {
  const m = useMutation();
  const save = (body: Partial<Location>) => m.run(() => patch(`/api/locations/${loc.id}`, body));
  const [name, setName] = useState(loc.name);
  const [nick, setNick] = useState((loc.nicknames ?? []).join(', '));
  const [pop, setPop] = useState(loc.population ?? '');
  const nicknames = nick.split(',').map((x) => x.trim()).filter(Boolean);
  const dirty = name.trim() !== loc.name || nicknames.join('|') !== (loc.nicknames ?? []).join('|') || pop.trim() !== (loc.population ?? '');
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Section title="Info" actions={<RevealButton on={loc.revealed} onToggle={(v) => save({ revealed: v })} />}>
        {!loc.revealed && <p className="mb-2 text-sm font-semibold text-warn">Hidden from players. They see this location once you reveal it.</p>}
        <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void save({ name: name.trim(), nicknames, population: pop.trim() }); }}>
          <div className="sm:col-span-2">
            <label className="label" htmlFor="loc-name">Name</label>
            <input id="loc-name" className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div>
            <label className="label" htmlFor="loc-nick">Nicknames (comma between each)</label>
            <input id="loc-nick" className="field mt-1" value={nick} onChange={(e) => setNick(e.target.value)} placeholder="e.g. The Marsh, Old Reeds" />
          </div>
          <div>
            <label className="label" htmlFor="loc-pop">Population</label>
            <input id="loc-pop" className="field mt-1" value={pop} maxLength={80} onChange={(e) => setPop(e.target.value)} placeholder="e.g. about 900" />
          </div>
          {dirty && <div className="sm:col-span-2"><button className="btn btn-primary" disabled={!name.trim() || m.busy}>Save</button></div>}
        </form>
        <div className="mt-3 space-y-3">
          <TextArea label="Population statistics (optional)" rows={3} value={loc.population_stats ?? ''} onSave={(v) => save({ population_stats: v })} />
          <TextArea label="Details (players see these once revealed)" rows={4} value={loc.details} onSave={(v) => save({ details: v })} />
          <TextArea label="DM notes" rows={4} value={loc.dm_notes} onSave={(v) => save({ dm_notes: v })} />
        </div>
        <ErrorText>{m.error}</ErrorText>
      </Section>
      <LocationMap cid={cid} loc={loc} />
      <div className="space-y-3 lg:col-span-2"><LootSections cid={cid} loc={loc} isCurrent={isCurrent} /></div>
    </div>
  );
}

/** Location › Info › Loot (what players can claim here, what they got here) and the items only the DM sees. */
function LootSections({ cid, loc, isCurrent }: { cid: number; loc: Location; isCurrent: boolean }) {
  const m = useMutation();
  const currencies = useCurrencies(cid);
  const coins = Object.values(loc.loot_coins).some((n) => n > 0);
  const loot = loc.items_of_interest.filter((i) => i.claimable);
  const kept = loc.items_of_interest.filter((i) => !i.claimable);
  const offer = (i: Item) => (
    <button type="button" className="btn mt-3" disabled={m.busy} onClick={() => void m.run(() => patch(`/api/items/${i.id}`, { claimable: !i.claimable }))}>
      {i.claimable ? 'Stop offering as loot' : 'Offer as loot'}
    </button>
  );
  const table = (label: string, items: Item[]) => (
    <GiveTable cid={cid} label={label} groups={[{ key: 'here', items }]} from={loc} reason={`Found at ${loc.name}`} details={offer} />
  );
  return (
    <>
      <Section title="Loot">
        <h3 className="font-semibold">Available</h3>
        {(loot.length > 0 || coins) && !(isCurrent && loc.revealed) && (
          <p className="text-sm font-semibold text-warn">
            {loc.revealed ? 'Players can claim this once the party is here.' : `Players can’t see this until you reveal ${loc.name}.`}
          </p>
        )}
        {!loot.length && !coins && <p className="text-ink-soft">No loot to claim. Drop it here from an encounter’s loot.</p>}
        {coins && <CoinPile cid={cid} loc={loc} />}
        {table(`Loot available at ${loc.name}`, loot)}
        <h3 className="mt-4 font-semibold">Claimed</h3>
        <ClaimedTable claims={loc.loot_claimed} who currencies={currencies} />
      </Section>
      <Section title="Items here">
        <p className="text-sm text-ink-soft">Only you see this list. Open an item to offer it as loot.</p>
        {!kept.length && <p className="text-ink-soft">No items here. Give one from the Vault to leave it here.</p>}
        {table(`Items at ${loc.name}`, kept)}
      </Section>
      <ErrorText>{m.error}</ErrorText>
    </>
  );
}

/** Coins lying at a location: give them to a character, or split them evenly between everyone. */
function CoinPile({ cid, loc }: { cid: number; loc: Location }) {
  const currencies = useCurrencies(cid);
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`).data ?? [];
  const m = useMutation();
  const [left, setLeft] = useState(false);
  const coins = { from_ref: `container:${loc.loot_coins_container_id}`, amounts: loc.loot_coins, reason: 'Loot' };
  // Coins with no exchange value (such as guild tokens) can't be shared out by worth.
  const shareable = Object.fromEntries(Object.entries(loc.loot_coins).filter(([a]) => currencies.find((c) => c.abbreviation === a)?.convertible));
  const canSplit = players.length > 0 && Object.keys(shareable).length > 0;
  return (
    <div className="my-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-paper-2 p-3">
      <p><span className="text-ink-soft">Coins</span> <strong>{formatCoins(loc.loot_coins, currencies)}</strong></p>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Give the coins to" className="field w-auto" value="" disabled={m.busy}
          onChange={(e) => { const to = e.target.value; if (to) void m.run(() => post(`/api/campaigns/${cid}/money/transfer`, { ...coins, to_ref: to })); }}>
          <option value="">Give to…</option>
          {players.map((p) => <option key={p.id} value={`creature:${p.id}`}>{p.name}</option>)}
        </select>
        <button type="button" className="btn" disabled={m.busy || !canSplit}
          onClick={() => void m.run(() => post<{ remainder_cp: number }>(`/api/campaigns/${cid}/money/split`, { ...coins, amounts: shareable, to_refs: players.map((p) => `creature:${p.id}`) })).then((r) => { if (r) setLeft(r.remainder_cp > 0); })}>Split evenly</button>
      </div>
      {left && <p role="status" className="basis-full text-sm text-ink-soft">What’s here couldn’t be split evenly, so it stays for you to give out.</p>}
      <ErrorText>{m.error}</ErrorText>
    </div>
  );
}

/** The map that belongs to this location, if there is one. */
function LocationMap({ cid, loc }: { cid: number; loc: Location }) {
  const maps = useQuery<MapT[]>(`/api/campaigns/${cid}/maps`).data;
  const [shownId, setShownId] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const m = useMutation();
  const own = maps?.filter((x) => x.location_id === loc.id) ?? [];
  const shown = maps?.find((x) => x.id === shownId) ?? own[0];
  return (
    <Section title="Map" actions={<Link className="btn" to={`/c/${cid}/dm/map`}>All maps</Link>}>
      {!maps ? <Loading /> : shown ? <MapView key={shown.id} cid={cid} map={shown} onOpenMap={setShownId} /> : (
        <div className="rounded-lg border border-dashed border-rule p-4 text-center">
          <p className="font-semibold">No map for {loc.name}.</p>
          <button className="btn btn-primary mt-2" onClick={() => setAdding(true)}><Icon name="plus" size={18} /> Add a map</button>
        </div>
      )}
      <AddMapSheet cid={cid} open={adding} onClose={() => setAdding(false)}
        onAdded={(map) => void m.run(() => patch(`/api/maps/${map.id}`, { location_id: loc.id })).then(() => setShownId(map.id))} />
      <ErrorText>{m.error}</ErrorText>
    </Section>
  );
}

/** Location › NPCs: who is at this location. Bring someone here from the campaign's NPC list. */
function NpcsTab({ cid, loc }: { cid: number; loc: Location }) {
  const npcs = useQuery<Npc[]>(`/api/campaigns/${cid}/npcs`).data;
  const [openId, setOpenId] = useState<number | null>(null);
  const m = useMutation();
  const here = npcs?.filter((n) => n.location_id === loc.id) ?? [];
  const elsewhere = npcs?.filter((n) => n.location_id !== loc.id) ?? [];
  const open = npcs?.find((n) => n.id === openId);
  return (
    <Section title={`NPCs at ${loc.name}`} actions={<>
      {elsewhere.length > 0 && (
        <select aria-label={`Bring an NPC to ${loc.name}`} className="field w-auto" value="" disabled={m.busy}
          onChange={(e) => { const id = Number(e.target.value); if (id) void m.run(() => patch(`/api/npcs/${id}`, { location_id: loc.id })); }}>
          <option value="">+ Put an NPC here…</option>
          {elsewhere.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
        </select>
      )}
      <Link className="btn" to={`/c/${cid}/dm/vault/npcs/new`}>Create NPC</Link>
    </>}>
      {!npcs ? <Loading /> : !here.length ? <p className="text-ink-soft">No NPCs here yet.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <caption className="sr-only">NPCs at {loc.name}</caption>
            <thead>
              <tr className="border-b border-rule">
                <th scope="col" className="py-2 pr-2">Name</th><th scope="col" className="pr-2">Species</th><th scope="col" className="pr-2">Gender</th>
                <th scope="col" className="pr-2">Role</th><th scope="col" className="pr-2">Disposition</th><th scope="col" className="pr-2">Met</th><th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {here.map((n) => (
                <tr key={n.id} className="border-b border-rule">
                  <th scope="row" className="py-1 pr-2">
                    <button type="button" className="min-h-[44px] text-left font-semibold text-accent underline-offset-2 hover:underline" onClick={() => setOpenId(n.id)}>{n.name}</button>
                  </th>
                  <td className="pr-2">{n.race}</td><td className="pr-2">{n.gender}</td><td className="pr-2">{n.role}</td>
                  <td className="pr-2 capitalize">{n.disposition}</td>
                  <td className="pr-2">{n.revealed ? 'Yes' : (
                    <button className="btn py-1 text-sm" disabled={m.busy} onClick={() => void m.run(() => patch(`/api/npcs/${n.id}`, { revealed: true }))}>Mark as met</button>
                  )}</td>
                  <td className="text-right">
                    <button className="btn btn-ghost py-1 text-sm" disabled={m.busy} aria-label={`Remove ${n.name} from ${loc.name}`}
                      onClick={() => void m.run(() => patch(`/api/npcs/${n.id}`, { location_id: null }))}>Remove from here</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ErrorText>{m.error}</ErrorText>
      <BottomSheet open={!!open} onClose={() => setOpenId(null)} title={open?.name ?? ''} wide>
        {open && <NpcDetail npc={open} onClose={() => setOpenId(null)} />}
      </BottomSheet>
    </Section>
  );
}

/** Location › Points of interest: the places inside this location. */
function PlacesTab({ cid, loc, all, onOpen }: { cid: number; loc: Location; all: Location[]; onOpen: (id: number) => void }) {
  const m = useMutation();
  const places = all.filter((l) => l.parent_id === loc.id).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <Section title={`Inside ${loc.name}`}>
      {!places.length && <p className="text-ink-soft">No points of interest inside this location yet.</p>}
      <ul className="space-y-3">
        {places.map((pl) => (
          <li key={pl.id} className="rounded-lg border border-rule p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-lg font-semibold">
                <button type="button" className="min-h-[44px] text-left text-accent underline-offset-2 hover:underline" onClick={() => onOpen(pl.id)}>{pl.name}</button>
              </h3>
              <div className="flex flex-wrap gap-2">
                <RevealButton on={pl.revealed} onToggle={(v) => m.run(() => patch(`/api/locations/${pl.id}`, { revealed: v }))} />
                <button className="btn" disabled={m.busy} onClick={() => void m.run(() => patch(`/api/campaigns/${cid}`, { current_location_id: pl.id }))}>Party goes here</button>
              </div>
            </div>
            {pl.details && <Markdown text={pl.details} className="mt-1 text-sm" />}
            {pl.dm_notes && <p className="mt-1 text-sm text-ink-soft"><strong>DM:</strong> {pl.dm_notes}</p>}
            {(pl.npcs.length > 0 || pl.items_of_interest.length > 0) && (
              <p className="mt-1 text-sm text-ink-soft">
                {[pl.npcs.length && `NPCs: ${pl.npcs.map((n) => n.name).join(', ')}`, pl.items_of_interest.length && `Items: ${pl.items_of_interest.map((i) => i.name).join(', ')}`].filter(Boolean).join(' · ')}
              </p>
            )}
          </li>
        ))}
      </ul>
      <NewLocationForm cid={cid} parentId={loc.id} label="New point of interest" />
      <ErrorText>{m.error}</ErrorText>
    </Section>
  );
}
