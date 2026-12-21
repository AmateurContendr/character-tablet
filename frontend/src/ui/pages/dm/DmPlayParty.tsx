import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useQuery } from '@/api/client';
import type { Encounter, Player } from '@/api/types';
import { ResourcePips } from '@/ui/components/CombatPanel';
import { ConcentrationControl, ConditionPicker, HpControls } from '@/ui/components/combat';
import { ErrorText, HpBar, KeyStats, Loading, Section, Stat, signed } from '@/ui/components/common';
import { CastSpells, SpellSlots } from '@/ui/pages/player/PlayerPlayActions';

/** DM Exploration mirrors the live tools each player has, in a responsive tile for every party member. */
export function DmExplorationParty({ cid, actions, renderIdentity }: {
  cid: number; actions?: ReactNode; renderIdentity?: (p: Player) => ReactNode;
}) {
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`, { pollMs: 4000 });
  const encounters = useQuery<Encounter[]>(`/api/campaigns/${cid}/encounters`, { pollMs: 4000 });
  return <Section title="Party status" actions={actions}>
    <ErrorText>{players.error || encounters.error}</ErrorText>
    {players.data ? <DmPlayPartyTiles cid={cid} players={players.data}
      encounters={encounters.data} mode="exploration" renderIdentity={renderIdentity} /> : !players.error && <Loading />}
  </Section>;
}

/** One roster, with the appropriate live resources and encounter context for each Play tab. */
export function DmPlayPartyTiles({ cid, players, encounters, current, mode, renderIdentity }: {
  cid: number; players: Player[]; encounters?: Encounter[]; current?: Encounter;
  mode: 'exploration' | 'combat'; renderIdentity?: (p: Player) => ReactNode;
}) {
  if (!players.length) return <p className="text-ink-soft">No player characters in this campaign yet.</p>;
  return <ul aria-label="Party member tiles" className="grid gap-3 lg:grid-cols-2">
    {players.map(p => {
      const active = encounters?.find(e => e.status === 'active' && e.participants.some(part => part.creature_id === p.id));
      const enc = mode === 'exploration' ? active : current;
      const participant = enc?.participants.find(part => part.creature_id === p.id);
      const creatureBase = `/api/creatures/${p.id}`;
      const playerBase = `/api/players/${p.id}`;
      const isExploration = mode === 'exploration';
      return <li key={p.id} className="min-w-0">
        <article aria-labelledby={`play-player-${p.id}`} className="h-full rounded-xl border border-rule p-3 space-y-3">
          <header className="flex flex-wrap items-baseline justify-between gap-1">
            <h3 id={`play-player-${p.id}`} className="font-display text-lg font-bold">
              <Link className="flex min-h-[44px] items-center underline-offset-2 hover:underline focus-visible:underline"
                to={`/c/${cid}/dm/play/exploration/characters/${p.id}`}>{p.name}</Link>
            </h3>
            <span className="text-sm text-ink-soft">{[p.class_name, `Level ${p.level}`].filter(Boolean).join(' · ')}</span>
          </header>
          {renderIdentity?.(p)}
          <div>
            <h4 className="mb-1 font-semibold">Hit points and conditions</h4>
            <HpBar c={p} />
            <div className="mt-2"><KeyStats c={p} /></div>
            {isExploration ? <>
              <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                <Stat label="Speed" value={p.speed} />
                <Stat label="Pass. Ins." value={p.derived.passive_insight} />
                <Stat label="Pass. Inv." value={p.derived.passive_investigation} />
                <Stat label="Spell atk" value={p.derived.spell_attack_bonus == null ? '—' : signed(p.derived.spell_attack_bonus)} />
              </div>
              <div className="mt-3"><HpControls base={creatureBase} label={p.name} /></div>
              <div className="mt-2"><ConditionPicker c={p} base={creatureBase} /></div>
              <div className="mt-2"><ConcentrationControl c={p} base={creatureBase} /></div>
            </> : <div className="mt-2 space-y-1 text-sm">
              <p>{p.conditions.length ? p.conditions.join(' · ') : 'No conditions'}</p>
              {p.concentrating_on && <p className="font-semibold">Concentrating: {p.concentrating_on}</p>}
              {!!p.downtime_exhaustion && <p className="text-warn">Downtime exhaustion: {p.downtime_exhaustion}{p.downtime_disadvantage ? ' · Disadvantage on ability checks' : ''}</p>}
            </div>}
          </div>
          <div className="border-t border-rule pt-2">
            <h4 className="font-semibold mb-1">Encounter status</h4>
            {!encounters && isExploration ? <Loading /> : participant && enc ? <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p>{enc.name}{enc.status === 'active' ? ` · Round ${enc.round}` : ' · Not started'}</p>
                {isExploration && <Link className="btn" to={`/c/${cid}/dm/combat?run=${enc.id}`}>Open Combat</Link>}
              </div>
              {mode === 'combat' && <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">Initiative: {participant.initiative ?? '—'}{participant.is_current ? ' · Current turn' : ''}</span>
                {enc.status === 'active' && participant.economy && <ResourcePips economy={participant.economy} name={p.name} />}
              </div>}
            </> : <p className="text-sm text-ink-soft">{isExploration ? 'No active encounter.' : current ? 'Not in this encounter.' : 'No encounter selected.'}</p>}
          </div>
          {isExploration && <div className="border-t border-rule pt-2">
            <h4 className="font-semibold mb-1">Cast spells</h4>
            {!encounters ? <Loading /> : active ? <p className="text-sm text-ink-soft">Use Combat to cast spells during the encounter.</p>
              : <CastSpells p={p} base={`/api/campaigns/${cid}/as-player/${p.id}`} />}
          </div>}
          <div className="border-t border-rule pt-2">
            <h4 className="font-semibold mb-1">Spell slots</h4>
            <SpellSlots p={p} base={playerBase} />
          </div>
        </article>
      </li>;
    })}
  </ul>;
}
