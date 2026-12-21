import { useEffect, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Player } from '@/api/types';
import { useAuth } from '@/ui/auth';
import { useRole } from '@/ui/role';
import { stopScrying, useScrying } from '@/ui/scrying';

const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const fallback = new Map<string, number>();
export function setActiveCampaign(userId: number, cid: number) {
  const key = 'ct:lastCampaign:' + userId;
  try { localStorage.setItem(key, String(cid)); } catch { fallback.set(key, cid); }
  stopScrying();
  listeners.forEach(listener => listener());
}

/**
 * The campaign you are "in": the one in the URL, or on pages outside a campaign (Compendium, About), the last one
 * you opened. Remembered in this browser only. While a DM is scrying, it is that player's view of the scried
 * campaign, on every page (side menu, Library, Account settings), until they stop on the Scrying page or open another
 * campaign.
 */
export function useCurrentCampaign() {
  const role = useRole();
  const { membership, me } = useAuth();
  const scry = useScrying();
  const lastKey = 'ct:lastCampaign:' + me?.id;
  const fromUrl = role.cid ? membership(role.cid) : undefined;
  const last = useSyncExternalStore(subscribe, () => {
    try { return Number(localStorage.getItem(lastKey)) || null; } catch { return fallback.get(lastKey) ?? null; }
  });
  useEffect(() => {
    try { if (fromUrl) localStorage.setItem(lastKey, String(fromUrl.id)); } catch { /* Storage unavailable. */ }
  }, [fromUrl, lastKey]);
  const scried = scry ? membership(scry.cid) : undefined;
  if (scry && scried?.role === 'dm' && (!role.cid || role.cid === scry.cid)) {
    return { cid: scry.cid, pid: scry.pid, isDm: false, isPlayer: true, mine: scried, inCampaignPage: !!role.cid, scrying: true };
  }
  if (role.cid) return { ...role, mine: fromUrl, inCampaignPage: true, scrying: false };
  const selected = membership(last) ?? (me?.campaigns.length === 1 ? me.campaigns[0] : undefined);
  const stored = selected?.role === 'player' && !selected.player_id ? undefined : selected;
  return {
    cid: stored?.id ?? null,
    pid: stored?.role === 'player' ? stored.player_id : null,
    isDm: stored?.role === 'dm',
    isPlayer: stored?.role === 'player',
    mine: stored,
    inCampaignPage: false,
    scrying: false,
  };
}

/**
 * A clear, always-visible label for which view you're in: "DM view", "Player view", or "Scrying" when a DM is looking
 * at what a player sees, followed by that character's name. The Scrying status is itself the link to the Scrying page,
 * where scrying stops.
 */
export function ViewBadge() {
  const { cid, pid, isDm, mine, inCampaignPage, scrying } = useCurrentCampaign();
  const players = usePreviewPlayers();
  if ((!inCampaignPage && !scrying) || !mine) return null;
  const previewing = scrying;
  const name = previewing ? players.find((p) => p.id === pid)?.name : null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" role="status" aria-live="polite">
      {isDm
        ? <span className="whitespace-nowrap rounded-full bg-accent px-3 py-1 font-bold text-accent-ink">DM view</span>
        : previewing
          ? (
            <Link to={`/c/${cid}/dm/scrying/${pid}`} title="Open the Scrying page"
              className="inline-flex min-h-[44px] items-center whitespace-nowrap rounded-full bg-accent px-3 font-bold text-accent-ink hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2">
              Scrying
            </Link>
          )
          : <span className="whitespace-nowrap rounded-full bg-chrome-ink px-3 py-1 font-bold text-chrome">Player view</span>}
      {mine.role === 'player' && <span className="hidden text-sm sm:inline">Playing as <strong>{mine.player_name}</strong></span>}
      {/* Reads as "(Scrying) Femur": the status opens the Scrying page, then the player's character. */}
      {previewing && <strong className="truncate text-sm">{name ?? 'this player'}</strong>}
    </div>
  );
}

function usePreviewPlayers(): Player[] {
  const { cid, mine, inCampaignPage, scrying } = useCurrentCampaign();
  return useQuery<Player[]>(cid && mine?.role === 'dm' && (inCampaignPage || scrying) ? `/api/campaigns/${cid}/players` : null).data ?? [];
}
