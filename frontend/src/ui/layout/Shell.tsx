import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { Player } from '@/api/types';
import { Suspense, lazy } from 'react';
import { APP_NAME } from '@/config';
import { Icon, type IconName } from '@/ui/components/Icon';
import { Footer } from './Footer';
import { useTheme } from '@/ui/theme';
import { UpdatePrompt } from '@/ui/components/UpdatePrompt';
import { useRole } from '@/ui/role';
import { useAuth } from '@/ui/auth';
import { CampaignMenu, useCurrentCampaign, ViewBadge, ViewSwitcher } from './CampaignMenu';

const LoginPage = lazy(() => import('@/ui/pages/LoginPage'));

/** Pages anyone can open without signing in. */
const PUBLIC = ['/about', '/legal', '/privacy', '/auth/verify'];

type NavItem = { to: string; label: string; icon?: IconName; active: boolean; sub?: boolean; heading?: boolean };

/**
 * The campaign navigation. For a DM:
 *   DM VIEW
 *     - each character (opens that player's view)
 *   Map
 *   Compendium
 * Players get their own character and the Compendium. Combat and Roleplay are tabs at the top of those views.
 */
function useNav(): { top: NavItem[]; bottom: NavItem[] } {
  const { cid, pid, mine } = useCurrentCampaign();
  const path = useLocation().pathname;
  const isDmOf = mine?.role === 'dm';
  const players = useQuery<Player[]>(cid && isDmOf ? `/api/campaigns/${cid}/players` : null).data ?? [];
  const compendium: NavItem = { to: '/compendium', label: 'Compendium', icon: 'search', active: path.startsWith('/compendium') };
  if (cid && isDmOf) {
    const map = `/c/${cid}/dm/map`;
    return {
      top: [
        { to: `/c/${cid}/dm`, label: 'DM view', icon: 'book', heading: true, active: path.startsWith(`/c/${cid}/dm`) && !path.startsWith(map) },
        ...players.map((p) => ({
          to: `/c/${cid}/p/${p.id}/sheet`, label: p.name, sub: true, active: path.startsWith(`/c/${cid}/p/${p.id}/`),
        })),
      ],
      bottom: [{ to: map, label: 'Map', icon: 'map', active: path.startsWith(map) }, compendium],
    };
  }
  if (cid && mine?.role === 'player' && (pid ?? mine.player_id)) {
    const own = pid ?? mine.player_id;
    return {
      top: [
        { to: '', label: 'Player view', heading: true, active: false },
        { to: `/c/${cid}/p/${own}/sheet`, label: mine.player_name ?? 'My character', icon: 'scroll', sub: true, active: path.startsWith(`/c/${cid}/p/${own}/`) },
      ],
      bottom: [compendium],
    };
  }
  return { top: [], bottom: [compendium, { to: '/about', label: 'About', icon: 'info', active: path === '/about' }] };
}

function SideLink({ n }: { n: NavItem }) {
  const base = 'flex items-center gap-3 rounded-lg min-h-[44px] font-semibold';
  const look = n.active ? 'bg-accent text-white dark:text-accent-ink' : 'text-chrome-ink hover:bg-chrome-2';
  const shape = n.heading ? 'px-3 uppercase tracking-wider text-sm' : n.sub ? 'ml-4 border-l-2 border-chrome-2 pl-4 pr-3' : 'px-3';
  if (!n.to) return <p className="px-3 pt-2 text-sm font-semibold uppercase tracking-wider text-chrome-soft">{n.label}</p>;
  return (
    <Link to={n.to} aria-current={n.active ? 'page' : undefined} className={`${base} ${look} ${shape}`}>
      {n.icon && <Icon name={n.icon} />}<span className="truncate">{n.label}</span>
    </Link>
  );
}

/** Tabs across the top of the DM pages and the player pages, for the parts not in the sidebar. */
function SectionTabs() {
  const { cid, pid, isDm } = useRole();
  const path = useLocation().pathname;
  if (!cid || path.endsWith('/dm/map')) return null;
  const tabs = isDm
    ? [{ to: `/c/${cid}/dm`, label: 'Campaign' }, { to: `/c/${cid}/dm/combat`, label: 'Combat' }, { to: `/c/${cid}/dm/roleplay`, label: 'Roleplay' }]
    : pid ? [{ to: `/c/${cid}/p/${pid}/sheet`, label: 'Character' }, { to: `/c/${cid}/p/${pid}/combat`, label: 'Combat' }] : [];
  if (!tabs.length) return null;
  return (
    <nav aria-label={isDm ? 'DM pages' : 'Player pages'} className="no-print mb-4 flex flex-wrap gap-2">
      {tabs.map((x) => {
        const on = path === x.to;
        return <Link key={x.to} to={x.to} aria-current={on ? 'page' : undefined} className={`btn ${on ? 'btn-primary' : ''}`}>{x.label}</Link>;
      })}
    </nav>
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
  const isPublic = PUBLIC.some((p) => loc.pathname === p || loc.pathname.startsWith(p + '/'));
  const signedOut = me === null && !isPublic;

  // Players only get their own character's views.
  if (me && cid && mine?.role === 'player' && (isDm || (pid && pid !== mine.player_id))) {
    return <Navigate to={`/c/${cid}/p/${mine.player_id}/sheet`} replace />;
  }

  return (
    <div className="min-h-dvh md:flex">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:p-3 focus:bg-card">Skip to content</a>
      <aside className="no-print hidden md:flex md:w-60 lg:w-64 shrink-0 flex-col gap-1 bg-chrome text-chrome-ink p-3 sticky top-0 h-dvh overflow-y-auto">
        <div className="px-2 py-3 font-display text-xl font-bold text-chrome-ink">{APP_NAME}</div>
        {!signedOut && (
          <nav aria-label="Main" className="flex flex-col gap-1">
            {nav.top.map((n) => <SideLink key={n.label + n.to} n={n} />)}
            {nav.top.length > 0 && <hr className="my-2 border-chrome-2" />}
            {nav.bottom.map((n) => <SideLink key={n.to} n={n} />)}
          </nav>
        )}
        {me && (
          <div className="mt-auto space-y-1 border-t border-chrome-2 px-2 pt-3 text-sm">
            <p className="truncate text-chrome-soft" title={me.email}>Signed in as <strong className="text-chrome-ink">{me.email}</strong></p>
            <button type="button" className="btn btn-ghost w-full justify-start hover:bg-chrome-2" onClick={() => void signOut()}>Sign out</button>
          </div>
        )}
        <button type="button" className={`btn btn-ghost justify-start hover:bg-chrome-2 ${me ? '' : 'mt-auto'}`} onClick={toggleTheme}>
          <Icon name={theme === 'candlelit' ? 'sun' : 'moon'} />
          {theme === 'candlelit' ? 'Parchment theme' : 'Candlelit theme'}
        </button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {me && !signedOut && (
          <header className="no-print sticky top-0 z-20 flex min-h-[52px] flex-wrap items-center gap-2 bg-chrome px-3 py-2 text-chrome-ink md:px-6">
            {!current.inCampaignPage && <span className="font-display font-semibold md:hidden">{APP_NAME}</span>}
            <ViewBadge />
            <ViewSwitcher className="order-last w-full md:hidden" />
            <div className="ml-auto shrink-0"><CampaignMenu /></div>
          </header>
        )}
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-3 pt-3 pb-28 md:px-6 md:pt-6 md:pb-8" tabIndex={-1}>
          <div className="min-h-[calc(100dvh-7rem)]">
            <Suspense fallback={<p className="p-6 text-ink-soft" role="status">Loading…</p>}>
              {me === undefined && !isPublic ? <p className="p-6 text-ink-soft" role="status">Loading…</p>
                : signedOut ? <LoginPage /> : <><SectionTabs /><Outlet /></>}
            </Suspense>
          </div>
          <Footer />
        </main>
      </div>

      {!signedOut && <nav aria-label="Main" className="no-print fixed inset-x-0 bottom-0 z-30 flex border-t border-rule bg-card/95 backdrop-blur safe-bottom md:hidden">
        {[...nav.top.filter((n) => n.to && (n.heading || (n.sub && (n.active || n.icon)))), ...nav.bottom].map((n) => (
          <Link key={n.label + n.to} to={n.to} aria-current={n.active ? 'page' : undefined} className={bottomClass(n.active)}>
            <Icon name={n.icon ?? 'scroll'} /> <span className="max-w-[6rem] truncate">{n.label}</span>
          </Link>
        ))}
      </nav>}
      <UpdatePrompt />
    </div>
  );
}
