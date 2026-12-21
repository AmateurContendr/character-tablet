import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Player } from '@/api/types';
import { Suspense, lazy, useEffect, useState } from 'react';
import { APP_NAME } from '@/config';
import { Icon, type IconName } from '@/ui/components/Icon';
import { UpdatePrompt } from '@/ui/components/UpdatePrompt';
import { useRole } from '@/ui/role';
import { useAuth } from '@/ui/auth';
import { playerPathFor, startScrying, stopScrying, useScrying } from '@/ui/scrying';
import { useCurrentCampaign, ViewBadge } from './CampaignMenu';
import { PhoneMenu, SideMenu } from './SideMenu';
import { ProfileMenu } from './ProfileMenu';
import { useMenuAddons, useScryingOn } from '@/ui/pages/addons/api';
import { LOOT } from '@/ui/pages/addons/loot';

const LoginPage = lazy(() => import('@/ui/pages/LoginPage'));
const ChooseUsername = lazy(() => import('@/ui/pages/ChooseUsername'));

/** Pages anyone can open without signing in. */
// An invite link shows what it's for and its own sign-in form when signed out.
const PUBLIC = ['/about', '/legal', '/privacy', '/auth/verify', '/auth/google', '/invite'];

type NavItem = { to: string; label: string; icon?: IconName; active: boolean };
/** A top-menu section with the pages inside it (shown as tabs under the menu when the section is open). */
/** `sideMenu`: reached from the vertical menu, not shown in the top menu, but its pages are still tabs under it. */
type Section = NavItem & { sub: NavItem[]; sideMenu?: boolean; action?: NavItem };

/**
 * Navigation. Every section is in the horizontal menu across the top; the pages inside a section are tabs under it.
 * The vertical menu (the Menu button on phones) holds your account, the campaign and its add-ons.
 *   DM view:     Home · [Vault, in the vertical menu] (Items, Lore documents, NPCs, Encounters) · Notes (DM notes, Player notes,
 *                Library bookmarks) · Party (Overview, each character, Party inventory) · Location (Info, NPCs,
 *                Points of interest, Map) · Library. Play has Exploration and Combat in both views.
 *   Player view: Home · Play (Exploration, Combat; Character sheet action) · Journal · Location
 *                (Overview, NPCs, Points of interest, Map) · Library.
 * Which one you get comes from your sign-in: DMs get the DM view (and can open any player's view from the home page);
 * players only ever get their own player view.
 */
function useSections(): Section[] {
  const { cid, pid, isPlayer, mine } = useCurrentCampaign();
  const { pathname: path, search } = useLocation();
  const isDmOf = mine?.role === 'dm';
  const players = useQuery<Player[]>(cid && isDmOf ? `/api/campaigns/${cid}/players` : null).data ?? [];
  const lootDrops = useMenuAddons(cid ?? null, null, isDmOf).some((a) => a.key === LOOT);
  const page = (to: string, label: string): NavItem => ({ to, label, active: path === to });
  const under = (...prefixes: string[]) => prefixes.some((x) => path === x || path.startsWith(x + '/'));
  const section = (to: string, label: string, icon: IconName | undefined, active: boolean, sub: NavItem[] = []): Section => ({ to, label, icon, active, sub });
  const library = section('/compendium/creatures', 'Library', 'search', under('/compendium'));
  const play = (b: string) => section(`${b}/play/exploration`, 'Play', 'play', under(`${b}/play`, `${b}/combat`), [
    { ...page(`${b}/play/exploration`, 'Exploration'), active: under(`${b}/play/exploration`) || path === `${b}/play` },
    { ...page(`${b}/combat`, 'Combat'), active: under(`${b}/combat`) },
  ]);

  const viewing = isPlayer && pid ? pid : mine?.role === 'player' ? mine.player_id : null;
  if (cid && viewing && (mine?.role === 'player' || isDmOf)) {
    const b = `/c/${cid}/p/${viewing}`;
    return [
      section(`${b}/home`, 'Home', 'home', path === '/' || path === `${b}/home`),
      { ...play(b), active: under(`${b}/play`, `${b}/combat`, `${b}/sheet`, `${b}/inventory`),
        action: page(`${b}/play/character-sheet`, 'Character sheet') },
      section(`${b}/notes`, 'Journal', 'edit', under(`${b}/notes`)),
      section(`${b}/here`, 'Location', 'pin', under(`${b}/here`, `${b}/map`), [
        page(`${b}/here`, 'Overview'), page(`${b}/here/npcs`, 'NPCs'), page(`${b}/here/places`, 'Points of interest'), page(`${b}/map`, 'Map'),
      ]),
      library,
    ];
  }
  if (cid && isDmOf) {
    const b = `/c/${cid}/dm`;
    // The Location tabs stay on the location being viewed (?at=<id>).
    const at = new URLSearchParams(search).get('at');
    const keep = under(`${b}/location`) && at ? `?at=${encodeURIComponent(at)}` : '';
    const locPage = (to: string, label: string): NavItem => ({ to: to + keep, label, active: path === to });
    return [
      section(b, 'Home', 'home', path === b || path === '/'),
      play(b),
      // Vault is in the vertical menu (owner, 2026-12-16); its pages are still tabs here.
      { ...section(`${b}/vault`, 'Vault', 'vault', under(`${b}/vault`), [
        page(`${b}/vault`, 'Items'), page(`${b}/vault/lore`, 'Lore documents'), { ...page(`${b}/vault/npcs`, 'NPCs'), active: under(`${b}/vault/npcs`) },
        page(`${b}/vault/encounters`, 'Encounters'),
        // Loot Drops add-on: saved drops live in the Vault while it is switched on.
        ...(lootDrops ? [{ ...page(`${b}/vault/loot-drops`, 'Loot Drops'), active: under(`${b}/vault/loot-drops`) }] : []),
      ]), sideMenu: true },
      section(`${b}/notes`, 'Journal', 'edit', under(`${b}/notes`), [
        page(`${b}/notes`, 'DM notes'), page(`${b}/notes/quests`, 'Quests'), page(`${b}/notes/players`, 'Player notes'), page(`${b}/notes/bookmarks`, 'Library bookmarks'),
      ]),
      section(`${b}/party`, 'Party', 'heart', under(`${b}/party`), [
        page(`${b}/party`, 'Overview'),
        ...players.map((p) => page(`${b}/party/${p.id}`, p.name)),
        page(`${b}/party/inventory`, 'Party inventory'),
      ]),
      section(`${b}/location`, 'Location', 'pin', under(`${b}/location`, `${b}/map`), [
        locPage(`${b}/location`, 'Info'), locPage(`${b}/location/npcs`, 'NPCs'), locPage(`${b}/location/places`, 'Points of interest'),
        page(`${b}/map`, 'Map'),
      ]),
      library,
    ];
  }
  return [section('/', 'Home', 'home', path === '/'), library];
}

/** The campaign's name, centered in the top bar. For its DM (not while scrying) it opens the Campaign page. */
function CampaignTitle() {
  const { mine, pid, scrying } = useCurrentCampaign();
  const path = useLocation().pathname;
  if (!mine) return <span />;
  const cls = 'min-w-0 truncate font-display text-base font-bold md:max-w-[28rem] md:text-lg';
  const to = mine.role === 'dm' && !scrying ? `/c/${mine.id}/dm/settings`
    : `/c/${mine.id}/p/${pid ?? mine.player_id}/campaign`;
  return (
    <Link to={to} aria-current={path === to ? 'page' : undefined} title="Campaign"
      className={`${cls} block min-h-[44px] rounded-lg px-1 text-center leading-[44px] md:px-2 underline-offset-4 hover:underline focus-visible:outline-2`}>
      {mine.name}
    </Link>
  );
}

const SIDEBAR_KEY = 'character-tablet.sidebar';

function useSidebar(): [boolean, () => void] {
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem(SIDEBAR_KEY) !== 'closed'; } catch { return true; }
  });
  const toggle = () => setOpen((o) => {
    try { localStorage.setItem(SIDEBAR_KEY, o ? 'closed' : 'open'); } catch { /* storage may be unavailable */ }
    return !o;
  });
  return [open, toggle];
}

export function Shell() {
  const { cid, pid, isDm } = useRole();
  const current = useCurrentCampaign();
  const { me, membership } = useAuth();
  const loc = useLocation();
  const mine = membership(cid);
  const sections = useSections();
  const [sideOpen, toggleSide] = useSidebar();
  const isPublic = PUBLIC.some((p) => loc.pathname === p || loc.pathname.startsWith(p + '/'));
  // Signed in from a create-account link but no user name yet: only the user-name step is available.
  const signedOut = (me === null || !!me?.needs_username) && !isPublic;
  const scry = useScrying();

  // Scrying starts when a DM opens a player's view, and ends when they open another campaign (or stop it on the
  // Scrying page). Moving around the side menu, the Library or Account settings keeps it on.
  // Scrying is an add-on: with it switched off, a DM can't open a player's view and any scrying in that campaign stops.
  const dmHere = mine?.role === 'dm';
  const scryingOn = useScryingOn(cid ?? null, dmHere);
  useEffect(() => {
    if (cid && dmHere && scryingOn === false && scry?.cid === cid) stopScrying();
    else if (cid && dmHere && pid && scryingOn) startScrying(cid, pid);
    else if (cid && scry && cid !== scry.cid) stopScrying();
  }, [cid, pid, dmHere, scry, scryingOn]);
  if (me && cid && dmHere && pid && scryingOn === false) {
    return <Navigate to={`/c/${cid}/dm/scrying`} replace />;
  }

  // While scrying, a DM page of that campaign (a link, a notification) opens the player's matching page instead;
  // only the Scrying page stays reachable, because that's where scrying stops.
  if (me && scry && dmHere && isDm && cid === scry.cid && scryingOn !== false && !loc.pathname.startsWith(`/c/${cid}/dm/scrying`) && loc.pathname !== `/c/${cid}/dm/addons/scrying`) {
    return <Navigate to={playerPathFor(loc.pathname, scry.cid, scry.pid)} replace />;
  }

  // Players only get their own character's views.
  if (me && cid && mine?.role === 'player' && (isDm || (pid && pid !== mine.player_id))) {
    return <Navigate to={`/c/${cid}/p/${mine.player_id}/sheet`} replace />;
  }

  const signedIn = !!me && !me.needs_username && !signedOut;
  const open = sections.find((s) => s.active && s.sub.length > 0);

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:p-3 focus:bg-card">Skip to content</a>
      {signedIn && (
        <div className="no-print sticky top-0 z-20">
          {/* Left: app name and view badge. Center: the campaign title (a DM's opens the Campaign page). Right: profile, Menu. */}
          <header className="grid min-h-[52px] grid-cols-[auto_minmax(0,1fr)_auto] items-center md:grid-cols-[1fr_auto_1fr] gap-2 bg-chrome px-3 py-1 text-chrome-ink md:px-4">
            <div className="flex min-w-0 items-center gap-2">
              <span className={`font-display text-lg font-bold ${current.mine ? 'hidden lg:inline' : ''}`}>{APP_NAME}</span>
              <ViewBadge />
            </div>
            <CampaignTitle />
            <div className="flex shrink-0 items-center justify-end gap-2"><ProfileMenu /><PhoneMenu /></div>
          </header>
          <nav aria-label="Sections" className="flex h-[48px] gap-1 overflow-x-auto border-b border-rule bg-card px-2 md:px-4">
            {sections.filter((n) => !n.sideMenu).map((n) => (
              <Link key={n.to} to={n.to} aria-current={n.active ? 'page' : undefined}
                className={`flex min-h-[44px] shrink-0 items-center gap-2 border-b-4 px-3 font-semibold ${n.active ? 'border-accent text-accent' : 'border-transparent text-ink-soft hover:text-ink'}`}>
                {n.icon && <Icon name={n.icon} size={18} />}{n.label}
              </Link>
            ))}
          </nav>
        </div>
      )}
      <div className="flex flex-1">
        {signedIn && (
          <aside aria-label="Account" className={`no-print hidden shrink-0 flex-col gap-1 bg-chrome p-2 text-chrome-ink md:sticky md:top-[100px] md:flex md:h-[calc(100dvh-100px)] md:overflow-y-auto ${sideOpen ? 'md:w-60 lg:w-64' : 'md:w-16'}`}>
            <button type="button" className="btn btn-ghost justify-start hover:bg-chrome-2" aria-expanded={sideOpen} onClick={toggleSide}
              aria-label={sideOpen ? 'Collapse the side menu' : 'Expand the side menu'} title={sideOpen ? 'Collapse' : 'Expand'}>
              <Icon name="back" className={sideOpen ? '' : 'rotate-180'} />
              {sideOpen && <span>Collapse</span>}
            </button>
            <SideMenu wide={sideOpen} />
          </aside>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-3 pt-3 pb-8 md:px-6 md:pt-6" tabIndex={-1}>
            {signedIn && open && (
              <div className="no-print mb-3 flex flex-wrap items-center justify-between gap-2">
                <nav aria-label={`${open.label} pages`} className="-mx-1 flex min-w-0 gap-1 overflow-x-auto px-1 pb-1">
                  {open.sub.map((n) => (
                    <Link key={n.to} to={n.to} aria-current={n.active ? 'page' : undefined} className={`btn shrink-0 ${n.active ? 'btn-primary' : ''}`}>{n.label}</Link>
                  ))}
                </nav>
                {open.action && <Link className="btn shrink-0" to={open.action.to} aria-current={open.action.active ? 'page' : undefined}><Icon name="scroll" size={18} />{open.action.label}</Link>}
              </div>
            )}
            <div>
              <Suspense fallback={<p className="p-6 text-ink-soft" role="status">Loading…</p>}>
                {me === undefined && !isPublic ? <p className="p-6 text-ink-soft" role="status">Loading…</p>
                  : signedOut ? (me?.needs_username ? <ChooseUsername /> : <LoginPage />) : <Outlet />}
              </Suspense>
            </div>
          </main>
        </div>
      </div>
      <UpdatePrompt />
    </div>
  );
}
