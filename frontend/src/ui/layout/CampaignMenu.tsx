import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Player } from '@/api/types';
import { useAuth } from '@/ui/auth';
import { useRole } from '@/ui/role';
import { useScrying } from '@/ui/scrying';

const LAST = 'ct:lastCampaign';

/**
 * The campaign you are "in": the one in the URL, or on pages outside a campaign (Compendium, About), the last one
 * you opened. Remembered in this browser only. While a DM is scrying, it is that player's view of the scried
 * campaign, on every page (side menu, Library, Account settings), until they stop on the Scrying page or open another
 * campaign.
 */
export function useCurrentCampaign() {
  const role = useRole();
  const { membership } = useAuth();
  const scry = useScrying();
  const fromUrl = role.cid ? membership(role.cid) : undefined;
  useEffect(() => {
    if (fromUrl) localStorage.setItem(LAST, String(fromUrl.id));
  }, [fromUrl]);
  const scried = scry ? membership(scry.cid) : undefined;
  if (scry && scried?.role === 'dm' && (!role.cid || role.cid === scry.cid)) {
    return { cid: scry.cid, pid: scry.pid, isDm: false, isPlayer: true, mine: scried, inCampaignPage: !!role.cid, scrying: true };
  }
  if (role.cid) return { ...role, mine: fromUrl, inCampaignPage: true, scrying: false };
  const stored = membership(Number(localStorage.getItem(LAST)) || null);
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
 * at what a player sees (opened from Scrying in the side menu), with a link to the Scrying page, where it stops.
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
          ? <span className="whitespace-nowrap rounded-full bg-accent px-3 py-1 font-bold text-accent-ink">Scrying</span>
          : <span className="whitespace-nowrap rounded-full bg-chrome-ink px-3 py-1 font-bold text-chrome">Player view</span>}
      {mine.role === 'player' && <span className="hidden text-sm sm:inline">Playing as <strong>{mine.player_name}</strong></span>}
      {previewing && <span className="text-sm">Seeing what <strong>{name ?? 'this player'}</strong> sees</span>}
      {previewing && <Link to={`/c/${cid}/dm/scrying/${pid}`} className="btn min-h-[44px] py-1 text-sm">Scrying page</Link>}
    </div>
  );
}

function usePreviewPlayers(): Player[] {
  const { cid, mine, inCampaignPage, scrying } = useCurrentCampaign();
  return useQuery<Player[]>(cid && mine?.role === 'dm' && (inCampaignPage || scrying) ? `/api/campaigns/${cid}/players` : null).data ?? [];
}
