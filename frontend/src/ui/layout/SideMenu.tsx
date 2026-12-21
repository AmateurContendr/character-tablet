import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { Icon, type IconName } from '@/ui/components/Icon';
import { useAuth } from '@/ui/auth';
import { useCurrentCampaign } from './CampaignMenu';
import { groupAddons, SCRYING, useMenuAddons, useScryingOn, type AddonCategory } from '@/ui/pages/addons/api';

type Tone = 'chrome' | 'card';

function MenuLink({ to, icon, label, sub, wide, tone, active, onGo }: {
  to: string; icon: IconName; label: string; sub?: string; wide: boolean; tone: Tone; active: boolean; onGo?: () => void;
}) {
  const idle = tone === 'chrome' ? 'hover:bg-chrome-2' : 'hover:bg-paper-2';
  return (
    <Link to={to} onClick={onGo} aria-current={active ? 'page' : undefined} aria-label={wide ? undefined : label} title={label}
      className={`flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-1 font-semibold ${active ? 'bg-accent text-accent-ink' : idle}`}>
      <Icon name={icon} />
      {wide && (
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{label}</span>
          {sub && <span className={`text-sm font-normal ${active ? '' : tone === 'chrome' ? 'text-chrome-soft' : 'text-ink-soft'}`}>{sub}</span>}
        </span>
      )}
    </Link>
  );
}

/** Enabled campaign tools and account links. */
export function SideMenu({ wide, tone = 'chrome', onGo }: { wide: boolean; tone?: Tone; onGo?: () => void }) {
  const { me } = useAuth();
  const { mine, pid, isPlayer, scrying } = useCurrentCampaign();
  const path = useLocation().pathname;
  const isDmOf = mine?.role === 'dm';
  // A player's own add-ons; the DM gets theirs, or a player's while previewing that player's view.
  const viewPid = isPlayer && pid ? pid : mine?.role === 'player' ? mine.player_id : null;
  const tools = useMenuAddons(mine?.id ?? null, viewPid, isDmOf);
  const scryingOn = useScryingOn(mine?.id ?? null, isDmOf && !!viewPid);
  const addons = isDmOf && viewPid && (scryingOn || scrying)
    ? [...tools.filter(a => a.key !== SCRYING), { key: SCRYING, title: 'Scrying', icon: 'orb' as const, category: 'DM Tools' as const }]
    : tools;
  const base = mine && (viewPid || isDmOf) ? (viewPid ? `/c/${mine.id}/p/${viewPid}` : `/c/${mine.id}/dm`) : null;
  const active = (to: string) => path === to || path.startsWith(`${to}/`);
  const entries: { key: string; title: string; icon: IconName; category: AddonCategory }[] = base
    ? [{ key: 'notes', title: 'Journal', icon: 'edit', category: 'Notes & Trackers' }, ...addons.filter(a => a.key !== 'combat')]
    : [];
  if (!me) return null;
  const soft = tone === 'chrome' ? 'text-chrome-soft' : 'text-ink-soft';
  return (
    <>
      {mine && base && (
        <nav aria-label="Campaign tools" className={`mt-2 flex flex-col gap-1 border-t pt-2 ${tone === 'chrome' ? 'border-chrome-2' : 'border-rule'}`}>
          <MenuLink to={`${base}/combat`} icon="flame" label="Combat" wide={wide} tone={tone} onGo={onGo} active={active(`${base}/combat`)} />
          {groupAddons(entries).map(({ category, entries: group }) => (
            <section key={category} aria-label={category} className="flex flex-col gap-1 pt-2">
              {wide && <h2 className={`px-3 text-sm font-bold uppercase tracking-wide ${soft}`}>{category}</h2>}
              {group.map(a => {
                const to = a.key === SCRYING && isDmOf
                  ? `/c/${mine.id}/dm/scrying${scrying && pid ? '/' + pid : ''}`
                  : a.key === 'notes' || a.key === 'vault' ? `${base}/${a.key}` : `${base}/addons/${a.key}`;
                return <MenuLink key={a.key} to={to} icon={a.icon} label={a.title} wide={wide} tone={tone} onGo={onGo} active={active(to)} />;
              })}
            </section>
          ))}
        </nav>
      )}
      {/* Pinned to the bottom (the app has no page footer): the DM's Add-ons page, then a divider, Account settings,
          and last a small, quiet About & Legal link (credits, licenses, source code and privacy). */}
      <div className="mt-auto flex flex-col gap-1 pt-2">
        {mine && isDmOf && !viewPid && (
          <MenuLink to={`/c/${mine.id}/dm/addons`} icon="puzzle" label="Add-ons" sub="Browse and switch on tools" wide={wide} tone={tone} onGo={onGo}
            active={path === `/c/${mine.id}/dm/addons`} />
        )}
        <div className={`border-t pt-2 ${tone === 'chrome' ? 'border-chrome-2' : 'border-rule'}`}>
          <MenuLink to="/account" icon="cog" label="Account settings" wide={wide} tone={tone} onGo={onGo} active={path === '/account' || path === '/account/friends'} />
        </div>
        <nav aria-label="About this app">
          <Link to="/about" onClick={onGo} aria-current={path === '/about' ? 'page' : undefined} title="About & Legal" aria-label={wide ? undefined : 'About & Legal'}
            className={`flex min-h-[44px] items-center gap-2 rounded-lg px-3 text-xs underline-offset-2 hover:underline ${soft}`}>
            {wide ? 'About & Legal' : <Icon name="info" size={16} />}
          </Link>
        </nav>
      </div>
    </>
  );
}

/** On phones the vertical menu opens from a Menu button in the header. */
export function PhoneMenu() {
  const [open, setOpen] = useState(false);
  return (
    <div className="md:hidden">
      <button type="button" className="btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <Icon name="menu" size={20} /> Menu
      </button>
      <BottomSheet open={open} onClose={() => setOpen(false)} title="Menu">
        <SideMenu wide tone="card" onGo={() => setOpen(false)} />
      </BottomSheet>
    </div>
  );
}
