import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Player } from '@/api/types';
import { Suspense, lazy, useState } from 'react';
import { APP_NAME } from '@/config';
import { Icon, type IconName } from '@/ui/components/Icon';
import { Footer } from './Footer';
import { UpdatePrompt } from '@/ui/components/UpdatePrompt';
import { useRole } from '@/ui/role';
import { useAuth } from '@/ui/auth';
import { CampaignMenu, useCurrentCampaign, ViewBadge } from './CampaignMenu';
import { NotificationBell } from './NotificationBell';

const LoginPage = lazy(() => import('@/ui/pages/LoginPage'));
const ChooseUsername = lazy(() => import('@/ui/pages/ChooseUsername'));

/** Pages anyone can open without signing in. */
const PUBLIC = ['/about', '/legal', '/privacy', '/auth/verify'];

type NavItem = { to: string; label: string; icon?: IconName; active: boolean };
/** A top-menu section with the pages inside it (shown as tabs under the menu when the section is open). */
type Section = NavItem & { sub: NavItem[] };

/**
 * Navigation. Every section is in the horizontal menu across the top; the pages inside a section (Party › each
 * character, Current Location › NPCs and so on) are tabs under it. The vertical menu only holds your account.
 *   DM view:     Notes · Party (Overview, Party inventory, each character) · Current Location (Overview, NPCs,
 *                Points of interest) · Map · Compendium. Campaign settings are in the campaign menu.
 *   Player view: Notes · Character sheet · Inventory (All items, Shared items, Personal items) · Current Location
 *                (Overview, NPCs, Points of interest) · Map · Compendium.
 * Which one you get comes from your sign-in: DMs get the DM view (and can open any player's view from the home page);
 * players only ever get their own player view.
 */
function useSections(): Section[] {
  const { cid, pid, isPlayer, mine } = useCurrentCampaign();
  const path = useLocation().pathname;
  const isDmOf = mine?.role === 'dm';
  const players = useQuery<Player[]>(cid && isDmOf ? `/api/campaigns/${cid}/players` : null).data ?? [];
  const page = (to: string, label: string): NavItem => ({ to, label, active: path === to });
  const under = (...prefixes: string[]) => prefixes.some((x) => path === x || path.startsWith(x + '/'));
  const section = (to: string, label: string, icon: IconName, active: boolean, sub: NavItem[] = []): Section => ({ to, label, icon, active, sub });
  const compendium = section('/compendium', 'Compendium', 'search', under('/compendium'));

  const viewing = isPlayer && pid ? pid : mine?.role === 'player' ? mine.player_id : null;
  if (cid && viewing && (mine?.role === 'player' || isDmOf)) {
    const b = `/c/${cid}/p/${viewing}`;
    return [
      section(`${b}/notes`, 'Notes', 'edit', under(`${b}/notes`)),
      section(`${b}/sheet`, 'Character sheet', 'scroll', under(`${b}/sheet`)),
      section(`${b}/inventory`, 'Inventory', 'bag', under(`${b}/inventory`), [
        page(`${b}/inventory`, 'All items'), page(`${b}/inventory/shared`, 'Shared items'), page(`${b}/inventory/personal`, 'Personal items'),
      ]),
      section(`${b}/here`, 'Current Location', 'home', under(`${b}/here`), [
        page(`${b}/here`, 'Overview'), page(`${b}/here/npcs`, 'NPCs'), page(`${b}/here/places`, 'Points of interest'),
      ]),
      section(`${b}/map`, 'Map', 'map', under(`${b}/map`)),
      compendium,
    ];
  }
  if (cid && isDmOf) {
    const b = `/c/${cid}/dm`;
    return [
      section(`${b}/notes`, 'Notes', 'edit', under(`${b}/notes`)),
      section(b, 'Party', 'heart', path === b || under(`${b}/inventory`, `${b}/players`), [
        page(b, 'Overview'), page(`${b}/inventory`, 'Party inventory'),
        ...players.map((p) => ({ ...page(`${b}/players/${p.id}`, p.name), active: under(`${b}/players/${p.id}`) })),
      ]),
      section(`${b}/here`, 'Current Location', 'home', under(`${b}/here`, `${b}/npcs`, `${b}/places`), [
        page(`${b}/here`, 'Overview'), { ...page(`${b}/npcs`, 'NPCs'), active: under(`${b}/npcs`) }, page(`${b}/places`, 'Points of interest'),
      ]),
      section(`${b}/map`, 'Map', 'map', under(`${b}/map`)),
      compendium,
    ];
  }
  return [section('/', 'Campaigns', 'book', path === '/'), compendium];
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

  // Players only get their own character's views.
  if (me && cid && mine?.role === 'player' && (isDm || (pid && pid !== mine.player_id))) {
    return <Navigate to={`/c/${cid}/p/${mine.player_id}/sheet`} replace />;
  }

  const signedIn = !!me && !signedOut;
  const open = sections.find((s) => s.active && s.sub.length > 0);
  const onAccount = loc.pathname === '/account';

  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:p-3 focus:bg-card">Skip to content</a>
      {signedIn && (
        <div className="no-print sticky top-0 z-20">
          <header className="flex min-h-[52px] flex-wrap items-center gap-2 bg-chrome px-3 py-2 text-chrome-ink md:h-[52px] md:flex-nowrap md:px-4">
            <span className={`font-display text-lg font-bold ${current.inCampaignPage ? 'hidden md:inline' : ''}`}>{APP_NAME}</span>
            <ViewBadge />
            <div className="ml-auto flex shrink-0 items-center gap-2"><NotificationBell /><CampaignMenu /></div>
          </header>
          <nav aria-label="Sections" className="flex h-[48px] gap-1 overflow-x-auto border-b border-rule bg-card px-2 md:px-4">
            {sections.map((n) => (
              <Link key={n.to} to={n.to} aria-current={n.active ? 'page' : undefined}
                className={`flex min-h-[44px] shrink-0 items-center gap-2 border-b-4 px-3 font-semibold ${n.active ? 'border-accent text-accent' : 'border-transparent text-ink-soft hover:text-ink'}`}>
                {n.icon && <Icon name={n.icon} size={18} />}{n.label}
              </Link>
            ))}
          </nav>
        </div>
      )}
      <div className="md:flex">
        {signedIn && (
          <aside aria-label="Account" className={`no-print hidden shrink-0 flex-col gap-1 bg-chrome p-2 text-chrome-ink md:sticky md:top-[100px] md:flex md:h-[calc(100dvh-100px)] ${sideOpen ? 'md:w-60 lg:w-64' : 'md:w-16'}`}>
            <button type="button" className="btn btn-ghost justify-start hover:bg-chrome-2" aria-expanded={sideOpen} onClick={toggleSide}
              aria-label={sideOpen ? 'Collapse the side menu' : 'Expand the side menu'} title={sideOpen ? 'Collapse' : 'Expand'}>
              <Icon name="back" className={sideOpen ? '' : 'rotate-180'} />
              {sideOpen && <span>Collapse</span>}
            </button>
            {sideOpen && (
              <p className="truncate px-3 pt-2 text-sm text-chrome-soft" title={me.email}>
                Signed in as <strong className="text-chrome-ink">{me.username ?? me.email}</strong>
              </p>
            )}
            <Link to="/account" aria-current={onAccount ? 'page' : undefined} aria-label={sideOpen ? undefined : 'Account settings'} title="Account settings"
              className={`flex min-h-[44px] items-center gap-3 rounded-lg px-3 font-semibold ${onAccount ? 'bg-accent text-accent-ink' : 'hover:bg-chrome-2'}`}>
              <Icon name="cog" />{sideOpen && <span>Account settings</span>}
            </Link>
          </aside>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-3 pt-3 pb-8 md:px-6 md:pt-6" tabIndex={-1}>
            {signedIn && open && (
              <nav aria-label={`${open.label} pages`} className="no-print -mx-1 mb-3 flex gap-1 overflow-x-auto px-1 pb-1">
                {open.sub.map((n) => (
                  <Link key={n.to} to={n.to} aria-current={n.active ? 'page' : undefined} className={`btn shrink-0 ${n.active ? 'btn-primary' : ''}`}>{n.label}</Link>
                ))}
              </nav>
            )}
            <div className="min-h-[calc(100dvh-7rem)]">
              <Suspense fallback={<p className="p-6 text-ink-soft" role="status">Loading…</p>}>
                {me === undefined && !isPublic ? <p className="p-6 text-ink-soft" role="status">Loading…</p>
                  : signedOut ? (me?.needs_username ? <ChooseUsername /> : <LoginPage />) : <Outlet />}
              </Suspense>
            </div>
            <Footer />
          </main>
        </div>
      </div>
      <UpdatePrompt />
    </div>
  );
}
