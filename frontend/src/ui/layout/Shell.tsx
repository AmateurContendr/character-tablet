import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Player } from '@/api/types';
import { Suspense, lazy, useState } from 'react';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { APP_NAME } from '@/config';
import { Icon, type IconName } from '@/ui/components/Icon';
import { Footer } from './Footer';
import { useTheme } from '@/ui/theme';
import { UpdatePrompt } from '@/ui/components/UpdatePrompt';
import { useRole } from '@/ui/role';
import { useAuth } from '@/ui/auth';
import { CampaignMenu, useCurrentCampaign, ViewBadge } from './CampaignMenu';

const LoginPage = lazy(() => import('@/ui/pages/LoginPage'));
const ChooseUsername = lazy(() => import('@/ui/pages/ChooseUsername'));

/** Pages anyone can open without signing in. */
const PUBLIC = ['/about', '/legal', '/privacy', '/auth/verify'];

type NavItem = { to: string; label: string; icon?: IconName; active: boolean; level?: 0 | 1 | 2; heading?: boolean };
type Nav = { main: NavItem[]; more: NavItem[]; phone: NavItem[]; top: NavItem[] };

/**
 * The sidebar, from the user's spec. DM view:
 *   DM notes · Party (› Party inventory, › each character) · Current location (› NPCs, › Points of interest) · Map · Compendium
 * Player view:
 *   Player notes · Character sheet · Character inventory (› Shared items, › Personal items)
 *   · Current location (› NPCs, › Points of interest) · Map · Compendium
 * Which one you get comes from your sign-in: DMs get the DM view (and can open any player's view from the home page);
 * players only ever get their own player view. Settings sit in a small "More" group.
 *
 * The DM view also has a horizontal menu across the top (Notes, Party, Current Location, Map, Compendium). Anything in
 * that menu is left out of the sidebar, which then only lists the sub-pages under group labels.
 */
function useNav(): Nav {
  const { cid, pid, isPlayer, mine } = useCurrentCampaign();
  const path = useLocation().pathname;
  const isDmOf = mine?.role === 'dm';
  const players = useQuery<Player[]>(cid && isDmOf ? `/api/campaigns/${cid}/players` : null).data ?? [];
  const item = (to: string, label: string, level: 0 | 1 | 2 = 1, icon?: IconName): NavItem => ({ to, label, level, icon, active: path === to });
  const compendium: NavItem = { ...item('/compendium', 'Compendium', 1, 'search'), active: path.startsWith('/compendium') };
  const viewing = isPlayer && pid ? pid : mine?.role === 'player' ? mine.player_id : null;
  if (cid && viewing && (mine?.role === 'player' || isDmOf)) {
    const b = `/c/${cid}/p/${viewing}`;
    const name = isDmOf ? players.find((p) => p.id === viewing)?.name : mine?.player_name;
    const main = [
      { to: '', label: name ? `Player view · ${name}` : 'Player view', heading: true, active: false },
      item(`${b}/notes`, 'Player notes', 1, 'edit'),
      item(`${b}/sheet`, 'Character sheet', 1, 'scroll'),
      item(`${b}/inventory`, 'Character inventory', 1, 'bag'),
      item(`${b}/inventory/shared`, 'Shared items', 2),
      item(`${b}/inventory/personal`, 'Personal items', 2),
      item(`${b}/here`, 'Current location', 1, 'home'),
      item(`${b}/here/npcs`, 'NPCs', 2),
      item(`${b}/here/places`, 'Points of interest', 2),
      item(`${b}/map`, 'Map', 1, 'map'),
      compendium,
    ];
    return { main, more: [], phone: [main[2]!, main[3]!, main[6]!, main[9]!], top: [] };
  }
  if (cid && isDmOf) {
    const b = `/c/${cid}/dm`;
    // Sidebar: only the sub-pages; their parent sections are in the horizontal menu.
    const main = [
      { to: '', label: 'Party', heading: true, active: false },
      item(`${b}/inventory`, 'Party inventory', 2),
      ...players.map((p) => item(`${b}/players/${p.id}`, p.name, 2)),
      { to: '', label: 'Current location', heading: true, active: false },
      item(`${b}/npcs`, 'NPCs', 2),
      item(`${b}/places`, 'Points of interest', 2),
    ];
    const more = [item(`${b}/settings`, 'Campaign settings', 1, 'cog')];
    // The horizontal menu across the top (DM view): the five main sections.
    const under = (...prefixes: string[]) => prefixes.some((x) => path === x || path.startsWith(x + '/'));
    const top: NavItem[] = [
      { to: `${b}/notes`, label: 'Notes', icon: 'edit', active: under(`${b}/notes`) },
      { to: b, label: 'Party', icon: 'heart', active: path === b || under(`${b}/inventory`, `${b}/players`) },
      { to: `${b}/here`, label: 'Current Location', icon: 'home', active: under(`${b}/here`, `${b}/npcs`, `${b}/places`) },
      { to: `${b}/map`, label: 'Map', icon: 'map', active: under(`${b}/map`) },
      { ...compendium, level: 1 },
    ];
    return { main, more, phone: [], top };
  }
  const about = item('/about', 'About', 1, 'info');
  return { main: [compendium, about], more: [], phone: [compendium, about], top: [] };
}

function SideLink({ n, onPick }: { n: NavItem; onPick?: () => void }) {
  if (n.heading || !n.to) return <p className="px-3 pt-2 pb-1 text-sm font-bold uppercase tracking-wider text-chrome-soft">{n.label}</p>;
  const look = n.active ? 'bg-accent text-white dark:text-accent-ink' : 'text-chrome-ink hover:bg-chrome-2';
  const shape = n.level === 2 ? 'ml-5 border-l-2 border-chrome-2 pl-3 pr-3 font-medium' : 'px-3 font-semibold';
  return (
    <Link to={n.to} onClick={onPick} aria-current={n.active ? 'page' : undefined} className={`flex min-h-[44px] items-center gap-3 rounded-lg ${look} ${shape}`}>
      {n.icon && <Icon name={n.icon} />}<span className="truncate">{n.label}</span>
    </Link>
  );
}

function NavTree({ nav, onPick }: { nav: Nav; onPick?: () => void }) {
  return (
    <>
      {nav.main.map((n) => <SideLink key={n.label + n.to} n={n} onPick={onPick} />)}
      {nav.more.length > 0 && (
        <>
          <p className="mt-3 border-t border-chrome-2 px-3 pt-3 pb-1 text-sm font-bold uppercase tracking-wider text-chrome-soft">More</p>
          {nav.more.map((n) => <SideLink key={n.to} n={n} onPick={onPick} />)}
        </>
      )}
    </>
  );
}

function bottomClass(active: boolean) {
  return ['flex flex-1 flex-col items-center justify-center gap-0.5 min-h-[56px] text-[0.78rem] font-semibold', active ? 'text-accent' : 'text-ink-soft'].join(' ');
}

export function Shell() {
  const { cid, pid, isDm } = useRole();
  const current = useCurrentCampaign();
  const [theme, , toggleTheme] = useTheme();
  const { me, membership, signOut } = useAuth();
  const loc = useLocation();
  const mine = membership(cid);
  const nav = useNav();
  const [menuOpen, setMenuOpen] = useState(false);
  const isPublic = PUBLIC.some((p) => loc.pathname === p || loc.pathname.startsWith(p + '/'));
  // Signed in from a create-account link but no user name yet: only the user-name step is available.
  const signedOut = (me === null || !!me?.needs_username) && !isPublic;

  // Players only get their own character's views.
  if (me && cid && mine?.role === 'player' && (isDm || (pid && pid !== mine.player_id))) {
    return <Navigate to={`/c/${cid}/p/${mine.player_id}/sheet`} replace />;
  }

  const hasHeader = !!me && !signedOut;
  const hasTop = hasHeader && nav.top.length > 0;
  // The sidebar sits under the full-width top bar: 52px header, plus the 48px horizontal menu when there is one.
  const below = hasTop ? 'md:top-[100px] md:h-[calc(100dvh-100px)]' : hasHeader ? 'md:top-[52px] md:h-[calc(100dvh-52px)]' : 'md:top-0 md:h-dvh';

  return (
    <div className="min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:p-3 focus:bg-card">Skip to content</a>
      {hasHeader && (
        <div className="no-print sticky top-0 z-20">
          <header className="flex min-h-[52px] flex-wrap items-center gap-2 bg-chrome px-3 py-2 text-chrome-ink md:h-[52px] md:flex-nowrap md:px-4">
            <span className={`font-display text-lg font-bold ${current.inCampaignPage ? 'hidden md:inline' : ''}`}>{APP_NAME}</span>
            <ViewBadge />
            <div className="ml-auto shrink-0"><CampaignMenu /></div>
          </header>
          {hasTop && (
            <nav aria-label="DM sections" className="flex h-[48px] gap-1 overflow-x-auto border-b border-rule bg-card px-2 md:px-4">
              {nav.top.map((n) => (
                <Link key={n.to} to={n.to} aria-current={n.active ? 'page' : undefined}
                  className={`flex min-h-[44px] shrink-0 items-center gap-2 border-b-4 px-3 font-semibold ${n.active ? 'border-accent text-accent' : 'border-transparent text-ink-soft hover:text-ink'}`}>
                  {n.icon && <Icon name={n.icon} size={18} />}{n.label}
                </Link>
              ))}
              <button type="button" className="ml-auto flex min-h-[44px] shrink-0 items-center gap-2 px-3 font-semibold text-ink-soft md:hidden" aria-haspopup="dialog" onClick={() => setMenuOpen(true)}>
                <Icon name="more" size={18} /> Menu
              </button>
            </nav>
          )}
        </div>
      )}
      <div className="md:flex">
      <aside className={`no-print hidden md:flex md:w-60 lg:w-64 shrink-0 flex-col gap-1 bg-chrome text-chrome-ink p-3 md:sticky overflow-y-auto ${below}`}>
        {!hasHeader && <div className="px-2 py-3 font-display text-xl font-bold text-chrome-ink">{APP_NAME}</div>}
        {!signedOut && (
          <nav aria-label="Main" className="flex flex-col gap-1">
            <NavTree nav={nav} />
          </nav>
        )}
        {me && (
          <div className="mt-auto space-y-1 border-t border-chrome-2 px-2 pt-3 text-sm">
            <p className="truncate text-chrome-soft" title={me.email}>Signed in as <strong className="text-chrome-ink">{me.username ?? me.email}</strong></p>
            <Link to="/account" aria-current={loc.pathname === '/account' ? 'page' : undefined} className="btn btn-ghost w-full justify-start hover:bg-chrome-2">
              <Icon name="cog" /> Account settings
            </Link>
            <button type="button" className="btn btn-ghost w-full justify-start hover:bg-chrome-2" onClick={() => void signOut()}>Sign out</button>
          </div>
        )}
        <button type="button" className={`btn btn-ghost justify-start hover:bg-chrome-2 ${me ? '' : 'mt-auto'}`} onClick={toggleTheme}>
          <Icon name={theme === 'candlelit' ? 'sun' : 'moon'} />
          {theme === 'candlelit' ? 'Parchment theme' : 'Candlelit theme'}
        </button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-3 pt-3 pb-28 md:px-6 md:pt-6 md:pb-8" tabIndex={-1}>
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

      {!signedOut && nav.phone.length > 0 && <nav aria-label="Quick links" className="no-print fixed inset-x-0 bottom-0 z-30 flex border-t border-rule bg-card/95 backdrop-blur safe-bottom md:hidden">
        {nav.phone.map((n) => (
          <Link key={n.label + n.to} to={n.to} aria-current={n.active ? 'page' : undefined} className={bottomClass(n.active)}>
            <Icon name={n.icon ?? 'scroll'} /> <span className="max-w-[6rem] truncate">{n.label}</span>
          </Link>
        ))}
        <button type="button" className={bottomClass(false)} aria-haspopup="dialog" onClick={() => setMenuOpen(true)}>
          <Icon name="more" /> <span>Menu</span>
        </button>
      </nav>}
      <BottomSheet open={menuOpen} onClose={() => setMenuOpen(false)} title="Menu">
        <nav aria-label="Main" className="-mx-1 flex flex-col gap-1 rounded-lg bg-chrome p-2 text-chrome-ink">
          <NavTree nav={nav} onPick={() => setMenuOpen(false)} />
        </nav>
      </BottomSheet>
      <UpdatePrompt />
    </div>
  );
}
