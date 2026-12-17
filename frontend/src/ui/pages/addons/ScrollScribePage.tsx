import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { post, useMutation, useQuery } from '@/api/client';
import { ErrorText, formatCp, Loading, Section, signed } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { SCROLL_SCRIBE } from './api';

type SpellRow = { key: string; name: string; level: number; school: string; source: string; user_created: boolean; concentration: boolean; ritual: boolean };
type PriceLine = { label: string; value_cp: number; source: string; note: string; optional: boolean; included: boolean };
type ScrollQuote = {
  spell: SpellRow; level: number; rarity: string; save_dc: number; attack_bonus: number; dc_source: string;
  scribe: { id: number; name: string } | null; scribe_days: number; scribe_cost_cp: number;
  materials_found_cp: number; materials_text: string; lines: PriceLine[]; value_cp: number; value_gp: number;
  app_made: boolean; default_name: string;
};
type ScribeView = {
  rules: { spell_scroll: string; scribing: string };
  scribes: { id: number; name: string; kind: 'player' | 'npc' }[];
  players: { id: number; name: string }[];
  locations: { id: number; name: string; containers: { id: number; name: string }[] }[];
};
type Place = 'player' | 'party' | 'location' | 'vault';

/** Coins as GP with thousands separators (scroll prices run to 100,000 GP); odd amounts fall back to formatCp. */
const gp = (cp: number) => (cp > 0 && cp % 100 === 0 ? `${(cp / 100).toLocaleString()} GP` : formatCp(cp));

const levelName = (n: number) => (n === 0 ? 'Cantrip' : `Level ${n}`);

/**
 * Scroll scribe (DM only): pick a Library spell, see the Spell Scroll it makes (rarity, save DC, attack bonus and value
 * from the SRD 5.2.1 tables, worked out by the server; the consumed-materials line is App-made), then put the scroll in
 * a player's inventory, the party inventory, a location or the Vault. One column on phones, two on wider screens.
 */
export default function ScrollScribePage() {
  const cid = Number(useParams().cid);
  const base = `/api/campaigns/${cid}/addons/${SCROLL_SCRIBE}`;
  const { data, error } = useQuery<ScribeView>(base);
  const [spellKey, setSpellKey] = useState<string | null>(null);
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  return (
    <div className="space-y-3">
      <PageHeader title="Scroll scribe" subtitle="Make a Spell Scroll from any spell in the Library" />
      <div className="grid gap-3 md:grid-cols-2 md:items-start">
        <SpellPicker selected={spellKey} onPick={setSpellKey} />
        {spellKey ? <ScrollForm key={spellKey} base={base} cid={cid} spellKey={spellKey} view={data} onClear={() => setSpellKey(null)} />
          : <Section title="Scroll"><p className="text-ink-soft">Pick a spell to see its scroll.</p></Section>}
      </div>
      <Section title="SRD 5.2.1 rules">
        <details>
          <summary className="min-h-[44px] cursor-pointer py-2 font-semibold">Spell Scroll (Magic Items, p. 244)</summary>
          <p className="whitespace-pre-line text-sm">{data.rules.spell_scroll}</p>
        </details>
        <details>
          <summary className="min-h-[44px] cursor-pointer py-2 font-semibold">Scribing Spell Scrolls (Equipment, p. 103)</summary>
          <p className="whitespace-pre-line text-sm">{data.rules.scribing.replace(/\*\*/g, '')}</p>
        </details>
      </Section>
    </div>
  );
}

function SpellPicker({ selected, onPick }: { selected: string | null; onPick: (key: string) => void }) {
  const [q, setQ] = useState('');
  const [level, setLevel] = useState('');
  const params = new URLSearchParams({ q, ...(level !== '' ? { level } : {}) });
  const { data, error } = useQuery<SpellRow[]>(`/api/compendium/spells?${params}`);
  const shown = (data ?? []).slice(0, 60);
  return (
    <Section title="1. Pick a spell">
      <div className="flex flex-wrap gap-2">
        <div className="min-w-0 flex-1">
          <label className="label" htmlFor="scroll-q">Search spells</label>
          <input id="scroll-q" className="field mt-1 w-full" type="search" value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="scroll-level">Level</label>
          <select id="scroll-level" className="field mt-1" value={level} onChange={(e) => setLevel(e.target.value)}>
            <option value="">Any</option>
            {Array.from({ length: 10 }, (_, n) => <option key={n} value={n}>{levelName(n)}</option>)}
          </select>
        </div>
      </div>
      <ErrorText>{error}</ErrorText>
      {!data ? <Loading /> : (
        <ul className="mt-2 max-h-[60vh] space-y-1 overflow-y-auto" aria-label="Spells">
          {shown.map((s) => (
            <li key={s.key}>
              <button type="button" aria-pressed={selected === s.key} onClick={() => onPick(s.key)}
                className={`flex min-h-[44px] w-full flex-wrap items-center gap-x-2 rounded-lg border px-3 py-2 text-left ${selected === s.key ? 'border-accent bg-accent/10' : 'border-rule'}`}>
                <strong className="flex-1">{s.name}</strong>
                <span className="text-sm text-ink-soft">{levelName(s.level)} · {s.school}</span>
                {s.user_created && <span className="chip text-xs">User-created</span>}
              </button>
            </li>
          ))}
          {!shown.length && <li className="text-ink-soft">No spells match.</li>}
          {data.length > shown.length && <li className="text-sm text-ink-soft">Showing {shown.length} of {data.length}. Search to narrow it down.</li>}
        </ul>
      )}
    </Section>
  );
}

function ScrollForm({ base, cid, spellKey, view, onClear }: { base: string; cid: number; spellKey: string; view: ScribeView; onClear: () => void }) {
  const [includeMaterials, setIncludeMaterials] = useState(true);
  const [materialsGp, setMaterialsGp] = useState<string>('');
  const [scribeId, setScribeId] = useState('');
  const [quote, setQuote] = useState<ScrollQuote | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [place, setPlace] = useState<Place>('vault');
  const [playerId, setPlayerId] = useState(view.players[0] ? String(view.players[0].id) : '');
  const [locationId, setLocationId] = useState(view.locations[0] ? String(view.locations[0].id) : '');
  const [containerId, setContainerId] = useState('');
  const [made, setMade] = useState<string | null>(null);
  const make = useMutation();

  const body = {
    spell_key: spellKey,
    include_materials: includeMaterials,
    materials_gp: materialsGp.trim() === '' ? null : Number(materialsGp),
    scribe_id: scribeId ? Number(scribeId) : null,
  };
  const bodyKey = JSON.stringify(body);
  useEffect(() => {
    let live = true;
    post<ScrollQuote>(`${base}/quote`, JSON.parse(bodyKey))
      .then((q) => { if (live) { setQuote(q); setQuoteError(''); } })
      .catch((e: unknown) => { if (live) setQuoteError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [base, bodyKey]);

  const loc = view.locations.find((l) => String(l.id) === locationId);
  const placeOk = place === 'player' ? !!playerId : place === 'location' ? !!locationId : true;
  const submit = async () => {
    const r = await make.run(() => post<{ placed: string; item: { name: string } }>(base, {
      ...body, name, quantity: Number(quantity) || 1, to: place,
      player_id: place === 'player' ? Number(playerId) : null,
      location_id: place === 'location' ? Number(locationId) : null,
      container_id: place === 'location' && containerId ? Number(containerId) : null,
    }));
    if (r) setMade(`${r.item.name} added to ${r.placed}.`);
  };

  if (!quote) return <Section title="2. Scroll">{quoteError ? <ErrorText>{quoteError}</ErrorText> : <Loading />}</Section>;
  const optional = quote.lines.find((l) => l.optional);
  return (
    <Section title="2. Scroll" actions={<button type="button" className="btn btn-ghost" onClick={onClear}>Change spell</button>}>
      <h3 className="text-lg font-semibold">{quote.default_name}</h3>
      <p className="text-sm text-ink-soft">{levelName(quote.level)} {quote.spell.school} spell{quote.spell.user_created ? ' · User-created' : ''}</p>
      <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="card p-2"><dt className="label">Rarity</dt><dd className="font-semibold">{quote.rarity}</dd></div>
        <div className="card p-2"><dt className="label">Save DC</dt><dd className="font-semibold">{quote.save_dc}</dd></div>
        <div className="card p-2"><dt className="label">Attack</dt><dd className="font-semibold">{signed(quote.attack_bonus)}</dd></div>
        <div className="card p-2"><dt className="label">Value</dt><dd className="font-semibold">{gp(quote.value_cp)}</dd></div>
      </dl>
      <p className="mt-1 text-xs text-ink-soft">Save DC and attack bonus: {quote.dc_source}. Scribing takes {quote.scribe_days} {quote.scribe_days === 1 ? 'day' : 'days'} (SRD Spell Scroll Costs table).</p>

      <h4 className="label mt-3">How the value is worked out</h4>
      <ul className="mt-1 space-y-1" aria-label="Price breakdown">
        {quote.lines.map((l) => (
          <li key={l.label} className={`rounded-lg border border-rule p-2 ${l.included ? '' : 'opacity-60'}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex-1">{l.label}</span>
              <span className="chip text-xs">{l.source}</span>
              <strong>{gp(l.value_cp)}</strong>
            </div>
            <p className="text-xs text-ink-soft">{l.note}</p>
          </li>
        ))}
      </ul>
      {(optional || quote.materials_text) && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          {optional && (
            <>
              <label className="chip min-h-[44px]"><input type="checkbox" checked={includeMaterials} onChange={(e) => setIncludeMaterials(e.target.checked)} /> Add consumed materials</label>
              <div>
                <label className="label block" htmlFor="scroll-mat">Materials (GP)</label>
                <input id="scroll-mat" className="field mt-1 w-28" inputMode="decimal" placeholder={String(quote.materials_found_cp / 100)}
                  value={materialsGp} onChange={(e) => setMaterialsGp(e.target.value.replace(/[^0-9.]/g, ''))} />
              </div>
            </>
          )}
          {quote.materials_text && <p className="w-full text-xs text-ink-soft">Material: {quote.materials_text}</p>}
        </div>
      )}
      <ErrorText>{quoteError}</ErrorText>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <div>
          <label className="label block" htmlFor="scroll-scribe">Scribed by (optional)</label>
          <select id="scroll-scribe" className="field mt-1 w-full" value={scribeId} onChange={(e) => setScribeId(e.target.value)}>
            <option value="">Nobody named (use the table)</option>
            {view.scribes.map((s) => <option key={s.id} value={s.id}>{s.name}{s.kind === 'npc' ? ' (NPC)' : ''}</option>)}
          </select>
        </div>
        <div>
          <label className="label block" htmlFor="scroll-name">Item name</label>
          <input id="scroll-name" className="field mt-1 w-full" placeholder={quote.default_name} maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label block" htmlFor="scroll-qty">How many</label>
          <input id="scroll-qty" className="field mt-1 w-24" type="number" min={1} max={99} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </div>
      </div>

      <fieldset className="mt-3">
        <legend className="label">3. Put it in</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {([['player', 'A player’s inventory'], ['party', 'Party inventory'], ['location', 'A location'], ['vault', 'The Vault']] as [Place, string][]).map(([v, label]) => (
            <label key={v} className="chip min-h-[44px]"><input type="radio" name="scroll-place" checked={place === v} onChange={() => setPlace(v)} /> {label}</label>
          ))}
        </div>
        {place === 'player' && (
          view.players.length ? (
            <select aria-label="Player" className="field mt-2 w-full" value={playerId} onChange={(e) => setPlayerId(e.target.value)}>
              {view.players.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          ) : <p className="mt-2 text-sm text-ink-soft">No player characters yet.</p>
        )}
        {place === 'location' && (
          view.locations.length ? (
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <select aria-label="Location" className="field w-full" value={locationId} onChange={(e) => { setLocationId(e.target.value); setContainerId(''); }}>
                {view.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
              <select aria-label="Where at the location" className="field w-full" value={containerId} onChange={(e) => setContainerId(e.target.value)}>
                <option value="">Lying there (items of interest)</option>
                {loc?.containers.map((c) => <option key={c.id} value={c.id}>In {c.name}</option>)}
              </select>
            </div>
          ) : <p className="mt-2 text-sm text-ink-soft">No locations yet. <Link className="underline" to={`/c/${cid}/dm/location`}>Add one</Link>.</p>
        )}
      </fieldset>

      <button type="button" className="btn btn-primary mt-3 w-full sm:w-auto" disabled={make.busy || !placeOk} onClick={() => void submit()}>
        Make scroll ({gp(quote.value_cp)})
      </button>
      <ErrorText>{make.error}</ErrorText>
      {made && <p role="status" aria-label="Scroll made" className="mt-2 font-semibold">{made}</p>}
    </Section>
  );
}
