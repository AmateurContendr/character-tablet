import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Player } from '@/api/types';
import { useAuth } from '@/ui/auth';
import { useRole } from '@/ui/role';

const LAST = 'ct:lastCampaign';

/**
 * The campaign you are "in": the one in the URL, or on pages outside a campaign (Compendium, About), the last one
 * you opened. Remembered in this browser only.
 */
export function useCurrentCampaign() {
  const role = useRole();
  const { membership } = useAuth();
  const fromUrl = role.cid ? membership(role.cid) : undefined;
  useEffect(() => {
    if (fromUrl) localStorage.setItem(LAST, String(fromUrl.id));
  }, [fromUrl]);
  if (role.cid) return { ...role, mine: fromUrl, inCampaignPage: true };
  const stored = membership(Number(localStorage.getItem(LAST)) || null);
  return {
    cid: stored?.id ?? null,
    pid: stored?.role === 'player' ? stored.player_id : null,
    isDm: stored?.role === 'dm',
    isPlayer: stored?.role === 'player',
    mine: stored,
    inCampaignPage: false,
  };
}

/**
 * A clear, always-visible label for which view you're in: "DM view", "Player view", or "Scrying" when a DM is looking
 * at what a player sees (opened from Scrying in the side menu), with a way back.
 */
export function ViewBadge() {
  const { cid, pid, isDm, mine, inCampaignPage } = useCurrentCampaign();
  const players = usePreviewPlayers();
  if (!inCampaignPage || !mine) return null;
  const previewing = !isDm && mine.role === 'dm';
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
      {previewing && <Link to={`/c/${cid}/dm/scrying/${pid}`} className="btn min-h-[44px] py-1 text-sm">Notifications</Link>}
      {previewing && <Link to={`/c/${cid}/dm`} className="btn min-h-[44px] py-1 text-sm">Back to DM view</Link>}
    </div>
  );
}

function usePreviewPlayers(): Player[] {
  const { cid, mine, inCampaignPage } = useCurrentCampaign();
  return useQuery<Player[]>(cid && mine?.role === 'dm' && inCampaignPage ? `/api/campaigns/${cid}/players` : null).data ?? [];
}
