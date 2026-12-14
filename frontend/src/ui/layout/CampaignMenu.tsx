import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { MyCampaign, Player } from '@/api/types';
import { Icon } from '@/ui/components/Icon';
import { useAuth } from '@/ui/auth';
import { useRole } from '@/ui/role';

const LAST = 'ct:lastCampaign';

function homeOf(c: MyCampaign): string {
  return c.role === 'dm' ? `/c/${c.id}/dm` : `/c/${c.id}/p/${c.player_id}/sheet`;
}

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

/** Top-right campaign picker: shows the current campaign and switches to another. */
export function CampaignMenu() {
  const { me, signOut } = useAuth();
  const { mine } = useCurrentCampaign();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  if (!me) return null;
  const campaigns = me.campaigns;
  return (
    <div ref={box} className="relative">
      <button
        ref={button}
        type="button"
        className="btn max-w-[60vw] md:max-w-xs"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="book" size={18} />
        <span className="sr-only">Campaign: </span>
        <span className="truncate font-display font-semibold">{mine?.name ?? 'Choose a campaign'}</span>
        <Icon name="chevron" size={16} className={open ? 'rotate-180' : ''} />
      </button>
      {open && (
        <div id={menuId} className="card absolute right-0 z-40 mt-1 w-72 max-w-[90vw] p-2 shadow-lg">
          <p className="label px-2 pt-1">Your campaigns</p>
          <ul className="mt-1 max-h-[60vh] overflow-y-auto">
            {campaigns.map((c) => (
              <li key={c.id}>
                <Link
                  to={homeOf(c)}
                  onClick={() => setOpen(false)}
                  aria-current={c.id === mine?.id ? 'true' : undefined}
                  className={`flex min-h-[44px] flex-col justify-center rounded-lg px-2 py-1 ${c.id === mine?.id ? 'bg-paper-2 font-semibold' : 'hover:bg-paper-2'}`}
                >
                  <span className="truncate">{c.name}</span>
                  <span className="text-sm font-normal text-ink-soft">{c.role === 'dm' ? 'You are the DM' : `Playing ${c.player_name ?? 'a character'}`}</span>
                </Link>
              </li>
            ))}
            {!campaigns.length && <li className="px-2 py-1 text-sm text-ink-soft">No campaigns yet.</li>}
          </ul>
          <div className="mt-1 border-t border-rule pt-1">
            <Link to="/" onClick={() => setOpen(false)} className="flex min-h-[44px] items-center gap-2 rounded-lg px-2 font-semibold hover:bg-paper-2">
              <Icon name="plus" size={18} /> All campaigns, new or import
            </Link>
            <button type="button" className="btn btn-ghost w-full justify-start px-2 md:hidden" onClick={() => { setOpen(false); void signOut(); }}>
              <Icon name="back" size={18} /> Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** A clear, always-visible label for which view you're in: "DM view" or "Player view". */
export function ViewBadge() {
  const { pid, isDm, mine, inCampaignPage } = useCurrentCampaign();
  const players = usePreviewPlayers();
  if (!inCampaignPage || !mine) return null;
  const previewing = !isDm && mine.role === 'dm' ? players.find((p) => p.id === pid)?.name : null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" role="status" aria-live="polite">
      {isDm
        ? <span className="whitespace-nowrap rounded-full bg-accent px-3 py-1 font-bold text-accent-ink">DM view</span>
        : <span className="whitespace-nowrap rounded-full bg-chrome-ink px-3 py-1 font-bold text-chrome">Player view</span>}
      {mine.role === 'player' && <span className="hidden text-sm sm:inline">Playing as <strong>{mine.player_name}</strong></span>}
      {previewing && <span className="hidden text-sm sm:inline">Previewing <strong>{previewing}</strong></span>}
    </div>
  );
}

function usePreviewPlayers(): Player[] {
  const { cid, mine, inCampaignPage } = useCurrentCampaign();
  return useQuery<Player[]>(cid && mine?.role === 'dm' && inCampaignPage ? `/api/campaigns/${cid}/players` : null).data ?? [];
}

/** DMs only: switch between the DM view and previewing any player's view. */
export function ViewSwitcher({ className = '' }: { className?: string }) {
  const { cid, pid, isDm, mine, inCampaignPage } = useCurrentCampaign();
  const players = usePreviewPlayers();
  const nav = useNavigate();
  const loc = useLocation();
  if (!inCampaignPage || !cid || mine?.role !== 'dm') return null;
  const combat = loc.pathname.endsWith('/combat');
  return (
    <div className={className}>
      <label htmlFor="view-switch" className="sr-only">Switch view</label>
      <select id="view-switch" className="field w-full min-w-0 py-1 md:w-auto" value={isDm ? 'dm' : `p${pid}`} onChange={(e) => {
        const v = e.target.value;
        if (v === 'dm') nav(`/c/${cid}/dm${combat ? '/combat' : ''}`);
        else nav(`/c/${cid}/p/${v.slice(1)}/${combat ? 'combat' : 'sheet'}`);
      }}>
        <option value="dm">Switch to: DM</option>
        {players.map((p) => <option key={p.id} value={`p${p.id}`}>Switch to: {p.name} (player)</option>)}
      </select>
    </div>
  );
}
