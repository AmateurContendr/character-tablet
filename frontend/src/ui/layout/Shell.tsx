import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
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

type NavItem = { to: string; label: string; icon: IconName; end?: boolean };

function navFor(cid: number | null, pid: number | null, isDm: boolean): NavItem[] {
  if (cid && isDm) return [
    { to: `/c/${cid}/dm`, label: 'Campaign', icon: 'book', end: true },
    { to: `/c/${cid}/dm/combat`, label: 'Combat', icon: 'shield' },
    { to: `/c/${cid}/dm/roleplay`, label: 'Roleplay', icon: 'heart' },
    { to: '/compendium', label: 'Compendium', icon: 'search' },
  ];
  if (cid && pid) return [
    { to: `/c/${cid}/p/${pid}/combat`, label: 'Combat', icon: 'shield' },
    { to: `/c/${cid}/p/${pid}/sheet`, label: 'Character', icon: 'scroll' },
    { to: '/compendium', label: 'Compendium', icon: 'search' },
  ];
  return [
    { to: '/compendium', label: 'Compendium', icon: 'search' },
    { to: '/about', label: 'About', icon: 'info' },
  ];
}

function linkClass({ isActive }: { isActive: boolean }) {
  return ['flex items-center gap-3 rounded-lg px-3 min-h-[44px] font-semibold', isActive ? 'bg-accent text-white dark:text-accent-ink' : 'text-chrome-ink hover:bg-chrome-2'].join(' ');
}
function bottomClass({ isActive }: { isActive: boolean }) {
  return ['flex flex-1 flex-col items-center justify-center gap-0.5 min-h-[56px] text-[0.78rem] font-semibold', isActive ? 'text-accent' : 'text-ink-soft'].join(' ');
}

export function Shell() {
  const { cid, pid, isDm } = useRole();
  const current = useCurrentCampaign();
  const [theme, , toggleTheme] = useTheme();
  const { me, membership, signOut } = useAuth();
  const loc = useLocation();
  const mine = membership(cid);
  const items = navFor(current.cid, current.pid, current.isDm);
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
            {items.map((n) => <NavLink key={n.to} to={n.to} end={n.end} className={linkClass}><Icon name={n.icon} /> {n.label}</NavLink>)}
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
            <ViewSwitcher className="order-last w-full md:order-none md:w-auto" />
            <div className="ml-auto shrink-0"><CampaignMenu /></div>
          </header>
        )}
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-3 pt-3 pb-28 md:px-6 md:pt-6 md:pb-8" tabIndex={-1}>
          <div className="min-h-[calc(100dvh-7rem)]">
            <Suspense fallback={<p className="p-6 text-ink-soft" role="status">Loading…</p>}>
              {me === undefined && !isPublic ? <p className="p-6 text-ink-soft" role="status">Loading…</p>
                : signedOut ? <LoginPage /> : <Outlet />}
            </Suspense>
          </div>
          <Footer />
        </main>
      </div>

      {!signedOut && <nav aria-label="Main" className="no-print fixed inset-x-0 bottom-0 z-30 flex border-t border-rule bg-card/95 backdrop-blur safe-bottom md:hidden">
        {items.map((n) => <NavLink key={n.to} to={n.to} end={n.end} className={bottomClass}><Icon name={n.icon} /> <span>{n.label}</span></NavLink>)}
      </nav>}
      <UpdatePrompt />
    </div>
  );
}
