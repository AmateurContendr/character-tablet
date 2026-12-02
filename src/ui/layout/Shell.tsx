import { NavLink, Outlet, useMatch } from 'react-router-dom';
import { Suspense } from 'react';
import { APP_NAME } from '@/config';
import { Icon, type IconName } from '@/ui/components/Icon';
import { Footer } from './Footer';
import { useTheme } from '@/ui/theme';
import { UpdatePrompt } from '@/ui/components/UpdatePrompt';

type NavItem = { to: string; label: string; icon: IconName; end?: boolean };

const appNav: NavItem[] = [
  { to: '/', label: 'Characters', icon: 'home', end: true },
  { to: '/reference', label: 'Reference', icon: 'book' },
  { to: '/settings', label: 'Settings', icon: 'cog' },
  { to: '/about', label: 'About', icon: 'info' },
];

function characterNav(id: string): NavItem[] {
  return [
    { to: `/c/${id}/play`, label: 'Play', icon: 'heart' },
    { to: `/c/${id}/sheet`, label: 'Sheet', icon: 'scroll' },
    { to: `/c/${id}/spells`, label: 'Spells', icon: 'flame' },
    { to: `/c/${id}/gear`, label: 'Gear', icon: 'bag' },
    { to: `/c/${id}/features`, label: 'Features', icon: 'star' },
  ];
}

function linkClass({ isActive }: { isActive: boolean }) {
  return [
    'flex items-center gap-3 rounded-lg px-3 min-h-[44px] font-semibold',
    isActive ? 'bg-accent text-accent-ink' : 'text-ink hover:bg-paper-2',
  ].join(' ');
}

function bottomClass({ isActive }: { isActive: boolean }) {
  return [
    'flex flex-1 flex-col items-center justify-center gap-0.5 min-h-[56px] text-[0.78rem] font-semibold',
    isActive ? 'text-accent' : 'text-ink-soft',
  ].join(' ');
}

export function Shell() {
  const match = useMatch('/c/:id/*');
  const charId = match?.params.id;
  const [theme, , toggleTheme] = useTheme();
  const primary = charId ? characterNav(charId) : appNav;

  return (
    <div className="min-h-dvh md:flex">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:p-3 focus:bg-card">Skip to content</a>

      {/* Sidebar (wide screens) */}
      <aside className="no-print hidden md:flex md:w-60 lg:w-64 shrink-0 flex-col gap-1 border-r border-rule bg-paper-2/60 p-3 sticky top-0 h-dvh overflow-y-auto">
        <div className="px-2 py-3 font-display text-xl font-bold text-accent">{APP_NAME}</div>
        <nav aria-label="Main" className="flex flex-col gap-1">
          {charId && (
            <>
              <NavLink to="/" className={linkClass} end>
                <Icon name="back" /> All characters
              </NavLink>
              <div className="mt-2 mb-1 px-3 text-xs font-bold uppercase tracking-wider text-ink-soft">Character</div>
            </>
          )}
          {primary.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={linkClass}>
              <Icon name={n.icon} /> {n.label}
            </NavLink>
          ))}
          {charId && (
            <>
              <NavLink to={`/c/${charId}/level-up`} className={linkClass}><Icon name="up" /> Level up</NavLink>
              <NavLink to={`/c/${charId}/print`} className={linkClass}><Icon name="print" /> Print</NavLink>
              <div className="mt-3 mb-1 px-3 text-xs font-bold uppercase tracking-wider text-ink-soft">App</div>
              {appNav.slice(1).map((n) => (
                <NavLink key={n.to} to={n.to} className={linkClass}><Icon name={n.icon} /> {n.label}</NavLink>
              ))}
            </>
          )}
        </nav>
        <button type="button" className="btn btn-ghost mt-auto justify-start" onClick={toggleTheme}>
          <Icon name={theme === 'candlelit' ? 'sun' : 'moon'} />
          {theme === 'candlelit' ? 'Switch to Parchment theme' : 'Switch to Candlelit theme'}
        </button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-3 pt-3 pb-28 md:px-6 md:pt-6 md:pb-8" tabIndex={-1}>
          {/* Reserve a screen of height so the footer doesn't jump when lazy content arrives (CLS). */}
          <div className="min-h-[calc(100dvh-7rem)]">
            <Suspense fallback={<p className="p-6 text-ink-soft" role="status">Loading…</p>}>
              <Outlet />
            </Suspense>
          </div>
          <Footer />
        </main>
      </div>

      {/* Bottom navigation (phones) */}
      <nav aria-label="Main" className="no-print fixed inset-x-0 bottom-0 z-30 flex border-t border-rule bg-card/95 backdrop-blur safe-bottom md:hidden">
        {charId && (
          <NavLink to="/" className={bottomClass} end>
            <Icon name="home" /> <span>Home<span className="sr-only"> (all characters)</span></span>
          </NavLink>
        )}
        {primary.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={bottomClass}>
            <Icon name={n.icon} /> <span>{n.label}</span>
          </NavLink>
        ))}
      </nav>
      <UpdatePrompt />
    </div>
  );
}
