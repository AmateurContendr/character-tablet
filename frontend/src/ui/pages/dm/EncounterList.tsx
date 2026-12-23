import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { del, post, useMutation, useQuery } from '@/api/client';
import type { Campaign, ContainerTree, Encounter, Location, Side } from '@/api/types';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { ContainerView, ErrorText, Loading, Section } from '@/ui/components/common';
import { DifficultyChip, DifficultyMeter } from '@/ui/components/encounters';
import { Icon } from '@/ui/components/Icon';
import { useCurrencies, useHolders } from '@/ui/components/money';
import { GiveTo } from '@/ui/pages/dm/DmVaultPage';

type Sort = 'modified' | 'name';

function modified(e: Encounter) { return e.updated_at ?? e.created_at ?? ''; }

export function whenShort(iso: string | null) {
  return iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

/** Created encounters (not yet ended): filter by location, sort, preview, play, edit and delete. */
export function EncounterList({ cid, encounters, currentId, loading, onPlay }: {
  cid: number; encounters: Encounter[]; currentId: number | null; loading: boolean; onPlay: (id: number) => void;
}) {
  const locations = useQuery<Location[]>(`/api/campaigns/${cid}/locations`).data ?? [];
  const [loc, setLoc] = useState('');
  const [sort, setSort] = useState<Sort>('modified');
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<Encounter | null>(null);
  const nav = useNavigate();
  const m = useMutation();
  const locId = useId();
  const sortId = useId();
  const shown = encounters
    .filter((e) => !loc || (loc === 'none' ? e.location_id == null : e.location_id === Number(loc)))
    .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : modified(b).localeCompare(modified(a))) || b.id - a.id);
  const preview = encounters.find((e) => e.id === previewId) ?? null;
  const play = async (e: Encounter) => {
    const r = await m.run(() => post<Encounter>(`/api/encounters/${e.id}/play`));
    if (r) { setPreviewId(null); onPlay(e.id); }
  };
  const edit = (e: Encounter) => nav(`/c/${cid}/dm/combat/${e.id}/edit`);
  return (
    <Section title="Encounters">
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <div className="min-w-[10rem]">
          <label className="label" htmlFor={locId}>Location</label>
          <select id={locId} className="field mt-1" value={loc} onChange={(e) => setLoc(e.target.value)}>
            <option value="">All locations</option>
            <option value="none">No location</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
        <div className="min-w-[10rem]">
          <label className="label" htmlFor={sortId}>Sort by</label>
          <select id={sortId} className="field mt-1" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="modified">Last modified</option>
            <option value="name">Name</option>
          </select>
        </div>
      </div>
      <ErrorText>{m.error}</ErrorText>
      {loading ? <Loading /> : !shown.length ? (
        <p className="text-ink-soft">{encounters.length ? 'No encounters at this location.' : 'No encounters yet. Press Create Encounter to build one.'}</p>
      ) : (
        <ul className="divide-y divide-rule" aria-label="Encounters">
          {shown.map((e) => (
            <li key={e.id} className="flex items-center gap-1 py-1">
              <button type="button" className="btn btn-ghost min-w-0 flex-1 justify-start text-left" onClick={() => setPreviewId(e.id)} aria-label={`Preview ${e.name}`}>
                <span className="flex min-w-0 flex-col">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <strong>{e.name}</strong>
                    <DifficultyChip d={e.difficulty} />
                    {e.status === 'active' && <span className="chip font-semibold">Running · round {e.round}</span>}
                    {e.id === currentId && e.status !== 'active' && <span className="chip">Current</span>}
                  </span>
                  <span className="text-sm font-normal text-ink-soft">
                    {e.location_name ?? 'No location'} · {countLine(e)} · Modified {whenShort(modified(e))}
                  </span>
                </span>
              </button>
              <button type="button" className="btn btn-primary" aria-label={`Play ${e.name}`} title="Play" disabled={m.busy} onClick={() => void play(e)}>
                <Icon name="play" size={20} />
              </button>
              <OptionsMenu name={e.name} onEdit={() => edit(e)} onDelete={() => setDeleting(e)} />
            </li>
          ))}
        </ul>
      )}
      <BottomSheet open={!!preview} onClose={() => setPreviewId(null)} title={preview?.name ?? ''} wide
        footer={preview && <>
          <button type="button" className="btn" onClick={() => edit(preview)}>Edit</button>
          <button type="button" className="btn btn-primary" disabled={m.busy} onClick={() => void play(preview)}><Icon name="play" size={18} /> Play</button>
        </>}>
        {preview && <EncounterPreview e={preview} />}
      </BottomSheet>
      <BottomSheet open={!!deleting} onClose={() => setDeleting(null)} title="Are you sure?"
        footer={deleting && <>
          <button type="button" className="btn" onClick={() => setDeleting(null)}>Cancel</button>
          <button type="button" className="btn btn-danger" disabled={m.busy}
            onClick={() => void m.run(() => del(`/api/encounters/${deleting.id}`)).then(() => setDeleting(null))}>Delete</button>
        </>}>
        {deleting && <p>Delete the encounter “{deleting.name}”? This can’t be undone. Creatures already in your campaign stay there.</p>}
      </BottomSheet>
    </Section>
  );
}

function countLine(e: Encounter) {
  const n = (s: Side) => e.participants.filter((p) => p.side === s).length + e.plan.filter((p) => p.side === s).reduce((a, p) => a + p.count, 0);
  const f = n('friendly'), en = n('enemy');
  return `${f} on the players’ side · ${en} ${en === 1 ? 'enemy' : 'enemies'}`;
}

function EncounterPreview({ e }: { e: Encounter }) {
  const side = (s: Side) => [
    ...e.participants.filter((p) => p.side === s).map((p) => ({ key: `c${p.id}`, text: p.creature.name, sub: p.kind === 'player' ? 'PC' : 'NPC' })),
    ...e.plan.filter((p) => p.side === s).map((p) => ({ key: `p${p.statblock_key}`, text: `${p.count} × ${p.name}`, sub: `CR ${p.cr}${p.xp != null ? ` · ${p.xp.toLocaleString()} XP each` : ''}` })),
  ];
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-soft">{e.location_name ?? 'No location'} · Modified {whenShort(modified(e))}{e.status === 'active' ? ` · Running, round ${e.round}` : ''}</p>
      <div className="grid gap-3 md:grid-cols-2">
        {(['friendly', 'enemy'] as const).map((s) => (
          <div key={s}>
            <h3 className="font-semibold">{s === 'friendly' ? 'Players’ side' : 'Enemy side'}</h3>
            {side(s).length ? (
              <ul className="mt-1 space-y-0.5" aria-label={s === 'friendly' ? 'Players’ side' : 'Enemy side'}>
                {side(s).map((x) => <li key={x.key}><strong>{x.text}</strong> <span className="text-sm text-ink-soft">· {x.sub}</span></li>)}
              </ul>
            ) : <p className="text-sm text-ink-soft">Nobody yet.</p>}
          </div>
        ))}
      </div>
      {(e.noncombatants?.length > 0 || e.plan.some((p) => p.side === 'noncombatant')) && (
        <div>
          <h3 className="font-semibold">Noncombatants</h3>
          <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5" aria-label="Noncombatants">
            {e.noncombatants.map((n) => <li key={`n${n.creature_id}`}><strong>{n.name}</strong> <span className="text-sm text-ink-soft">· {n.kind === 'player' ? `Level ${n.level ?? 1}` : n.xp != null ? `${n.xp.toLocaleString()} XP` : 'NPC'}</span></li>)}
            {e.plan.filter((p) => p.side === 'noncombatant').map((p) => <li key={`p${p.statblock_key}`}><strong>{p.count} × {p.name}</strong> <span className="text-sm text-ink-soft">· {p.xp != null ? `${p.xp.toLocaleString()} XP each` : `CR ${p.cr}`}</span></li>)}
          </ul>
          <p className="text-xs text-ink-soft">Not in initiative and not counted for XP.</p>
        </div>
      )}
      {e.plan.length > 0 && <p className="text-sm text-ink-soft">Library creatures join the campaign as NPCs when you press Play.</p>}
      <DifficultyMeter d={e.difficulty} />
      {e.loot && <LootView cid={e.campaign_id} encId={e.id} encName={e.name} loot={e.loot} />}
    </div>
  );
}

/** The encounter's loot, with Give to for each item and for the coins. */
function LootView({ cid, encId, encName, loot }: { cid: number; encId: number; encName: string; loot: ContainerTree }) {
  const currencies = useCurrencies(cid);
  const holders = useHolders(cid, { world: false });
  const currentId = useQuery<Campaign>(`/api/campaigns/${cid}`).data?.current_location_id;
  const here = useQuery<Location[]>(`/api/campaigns/${cid}/locations`).data?.find((l) => l.id === currentId);
  const m = useMutation();
  const coins = Object.fromEntries(Object.entries(loot.coins ?? {}).filter(([, n]) => n > 0));
  const empty = !loot.items.length && !loot.containers.length && !Object.keys(coins).length;
  return (
    <div>
      <h3 className="font-semibold">Loot</h3>
      {empty ? <p className="text-sm text-ink-soft">No loot. Add some with Edit (optional).</p> : (
        <>
          <ContainerView c={loot} currencies={currencies} onItem={(i) => <GiveTo cid={cid} item={i} reason={`Loot from ${encName}`} here={here} />} />
          {Object.keys(coins).length > 0 && (
            <select aria-label="Give the loot coins to" className="field mt-2 w-auto py-1 text-sm" value="" disabled={m.busy}
              onChange={(ev) => { const to = ev.target.value; if (to === 'here') void m.run(() => post(`/api/encounters/${encId}/drop-loot`, { coins_only: true })); else if (to) void m.run(() => post(`/api/campaigns/${cid}/money/transfer`, { from_ref: `container:${loot.id}`, to_ref: to, amounts: coins, reason: `Loot from ${encName}` })); }}>
              <option value="">Give the coins to…</option>
              {holders.filter((h) => h.ref.startsWith('creature:')).map((h) => <option key={h.ref} value={h.ref}>{h.label}</option>)}
              <option value="here" disabled={!here}>Current location ({here?.name ?? 'not set'})</option>
            </select>
          )}
          <div className="mt-2">
            <button type="button" className="btn" disabled={m.busy || !here} onClick={() => void m.run(() => post(`/api/encounters/${encId}/drop-loot`))}>
              {here ? `Drop all loot at ${here.name}` : 'Drop all loot at the current location'}
            </button>
            <p className="mt-1 text-sm text-ink-soft">{here ? 'Players can then claim it from the location’s Loot section.' : 'Set where the party is on the Location page first.'}</p>
          </div>
          <ErrorText>{m.error}</ErrorText>
        </>
      )}
    </div>
  );
}

/** The ⋯ button: Edit or Delete. */
function OptionsMenu({ name, onEdit, onDelete }: { name: string; onEdit: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuId = useId();
  useEffect(() => {
    if (!open) return;
    const close = (ev: Event) => { if (!ref.current?.contains(ev.target as Node)) setOpen(false); };
    const esc = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button type="button" className="btn btn-ghost" aria-label={`Options for ${name}`} aria-haspopup="menu" aria-expanded={open} aria-controls={menuId}
        onClick={() => setOpen(!open)}>
        <Icon name="more" size={22} />
      </button>
      {open && (
        <ul id={menuId} role="menu" aria-label={`Options for ${name}`} className="absolute right-0 z-20 mt-1 min-w-[10rem] rounded-lg border border-rule bg-card p-1 shadow-lg">
          <li role="none"><button type="button" role="menuitem" className="btn btn-ghost w-full justify-start" onClick={() => { setOpen(false); onEdit(); }}><Icon name="edit" size={18} /> Edit</button></li>
          <li role="none"><button type="button" role="menuitem" className="btn btn-ghost w-full justify-start text-bad" onClick={() => { setOpen(false); onDelete(); }}><Icon name="trash" size={18} /> Delete</button></li>
        </ul>
      )}
    </div>
  );
}
