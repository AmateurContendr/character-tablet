import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Suspense } from 'react';
import { APP_NAME } from '@/config';
import { Icon, type IconName } from '@/ui/components/Icon';
import { Footer } from './Footer';
import { useTheme } from '@/ui/theme';
import { UpdatePrompt } from '@/ui/components/UpdatePrompt';
import { useQuery } from '@/api/client';
import type { Campaign, Player } from '@/api/types';
import { useRole } from '@/ui/role';

type NavItem = { to: string; label: string; icon: IconName; end?: boolean };

function navFor(cid: number | null, pid: number | null, isDm: boolean): NavItem[] {
  if (cid && isDm) return [
    { to: `/c/${cid}/dm`, label: 'Campaign', icon: 'book', end: true },
    { to: `/c/${cid}/dm/combat`, label: 'Combat', icon: 'shield' },
    { to: `/c/${cid}/dm/roleplay`, label: 'Roleplay', icon: 'heart' },
  ];
  if (cid && pid) return [
    { to: `/c/${cid}/p/${pid}/combat`, label: 'Combat', icon: 'shield' },
    { to: `/c/${cid}/p/${pid}/sheet`, label: 'Character', icon: 'scroll' },
  ];
  return [
    { to: '/', label: 'Campaigns', icon: 'home', end: true },
    { to: '/about', label: 'About', icon: 'info' },
  ];
}

/** "Viewing as DM / as Player X" switcher. No logins in v1: this only changes which views are shown. */
function RoleSwitcher() {
  const { cid, pid, isDm } = useRole();
  const nav = useNavigate();
  const loc = useLocation();
  const players = useQuery<Player[]>(cid ? `/api/campaigns/${cid}/players` : null).data ?? [];
  if (!cid) return null;
  const value = isDm ? 'dm' : pid ? `p${pid}` : '';
  const combat = loc.pathname.endsWith('/combat');
  return (
    <div className="flex items-center gap-2">
      <label htmlFor="role" className="label whitespace-nowrap">Viewing as</label>
      <select id="role" className="field min-w-0 py-1" value={value} onChange={(e) => {
        const v = e.target.value;
        if (v === 'dm') nav(`/c/${cid}/dm${combat ? '/combat' : ''}`);
        else nav(`/c/${cid}/p/${v.slice(1)}/${combat ? 'combat' : 'sheet'}`);
      }}>
        <option value="dm">DM</option>
        {players.map((p) => <option key={p.id} value={`p${p.id}`}>Player: {p.name}</option>)}
      </select>
    </div>
  );
}

function linkClass({ isActive }: { isActive: boolean }) {
  return ['flex items-center gap-3 rounded-lg px-3 min-h-[44px] font-semibold', isActive ? 'bg-accent text-accent-ink' : 'text-ink hover:bg-paper-2'].join(' ');
}
function bottomClass({ isActive }: { isActive: boolean }) {
  return ['flex flex-1 flex-col items-center justify-center gap-0.5 min-h-[56px] text-[0.78rem] font-semibold', isActive ? 'text-accent' : 'text-ink-soft'].join(' ');
}

export function Shell() {
  const { cid, pid, isDm } = useRole();
  const [theme, , toggleTheme] = useTheme();
  const campaign = useQuery<Campaign>(cid ? `/api/campaigns/${cid}` : null).data;
  const items = navFor(cid, pid, isDm);

  return (
    <div className="min-h-dvh md:flex">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:p-3 focus:bg-card">Skip to content</a>
      <aside className="no-print hidden md:flex md:w-60 lg:w-64 shrink-0 flex-col gap-1 border-r border-rule bg-paper-2/60 p-3 sticky top-0 h-dvh overflow-y-auto">
        <div className="px-2 py-3 font-display text-xl font-bold text-accent">{APP_NAME}</div>
        {campaign && <div className="px-2 pb-2 font-semibold">{campaign.name}</div>}
        <nav aria-label="Main" className="flex flex-col gap-1">
          {items.map((n) => <NavLink key={n.to} to={n.to} end={n.end} className={linkClass}><Icon name={n.icon} /> {n.label}</NavLink>)}
          {cid && <NavLink to="/" className={linkClass} end><Icon name="back" /> All campaigns</NavLink>}
        </nav>
        <button type="button" className="btn btn-ghost mt-auto justify-start" onClick={toggleTheme}>
          <Icon name={theme === 'candlelit' ? 'sun' : 'moon'} />
          {theme === 'candlelit' ? 'Parchment theme' : 'Candlelit theme'}
        </button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {cid && (
          <div className="no-print sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-rule bg-card/95 px-3 py-2 backdrop-blur md:px-6">
            <span className="font-display font-semibold md:hidden">{campaign?.name ?? APP_NAME}</span>
            <RoleSwitcher />
          </div>
        )}
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-3 pt-3 pb-28 md:px-6 md:pt-6 md:pb-8" tabIndex={-1}>
          <div className="min-h-[calc(100dvh-7rem)]">
            <Suspense fallback={<p className="p-6 text-ink-soft" role="status">Loading…</p>}>
              <Outlet />
            </Suspense>
          </div>
          <Footer />
        </main>
      </div>

      <nav aria-label="Main" className="no-print fixed inset-x-0 bottom-0 z-30 flex border-t border-rule bg-card/95 backdrop-blur safe-bottom md:hidden">
        {cid && <NavLink to="/" className={bottomClass} end><Icon name="home" /> <span>Home</span></NavLink>}
        {items.map((n) => <NavLink key={n.to} to={n.to} end={n.end} className={bottomClass}><Icon name={n.icon} /> <span>{n.label}</span></NavLink>)}
      </nav>
      <UpdatePrompt />
    </div>
  );
}
