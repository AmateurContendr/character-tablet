import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { Icon, type IconName } from '@/ui/components/Icon';
import { useAuth } from '@/ui/auth';
import { useCurrentCampaign } from './CampaignMenu';
import { SCRYING, useMenuAddons, useScryingOn } from '@/ui/pages/addons/api';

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

/**
 * The vertical menu: the campaign you're in (its name opens the Campaign page for a DM, with View All Campaigns;
 * your character for a player), Combat (DM or player), Vault and Scrying for a DM, View All Campaigns for players, switched-on add-ons,
 * and pinned to the bottom the DM's Add-ons page, Account settings and a quiet About & Legal link (SRD attribution,
 * licenses, the AGPL source-code link and privacy).
 * There is no page footer.
 */
export function SideMenu({ wide, tone = 'chrome', onGo }: { wide: boolean; tone?: Tone; onGo?: () => void }) {
  const { me } = useAuth();
  const { mine, pid, isPlayer, scrying } = useCurrentCampaign();
  const path = useLocation().pathname;
  const isDmOf = mine?.role === 'dm';
  // A player's own add-ons; the DM gets theirs, or a player's while previewing that player's view.
  const viewPid = isPlayer && pid ? pid : mine?.role === 'player' ? mine.player_id : null;
  // One Scrying entry (owner's rule): a DM's always opens the DM Scrying page (it stands in the campaign section, also
  // while scrying), a player's always opens the player Scrying page (in the add-ons list).
  const addons = useMenuAddons(mine?.id ?? null, viewPid, isDmOf).filter((a) => !isDmOf || a.key !== SCRYING);
  const scryingOn = useScryingOn(mine?.id ?? null, isDmOf);
  if (!me) return null;
  const soft = tone === 'chrome' ? 'text-chrome-soft' : 'text-ink-soft';
  // While scrying, the campaign link stays in the player's view (as the player's own menu would).
  const campaignTo = mine ? (scrying && pid ? `/c/${mine.id}/p/${pid}/sheet` : mine.role === 'dm' ? `/c/${mine.id}/dm/settings` : `/c/${mine.id}/p/${mine.player_id}/sheet`) : null;
  return (
    <>
      <nav aria-label="Campaign" className="mt-2 flex flex-col gap-1">
        {/* Home: outside every campaign (campaigns, characters, content packs). */}
        <MenuLink to="/" icon="home" label="Home" sub={mine ? 'Leave this campaign' : undefined} wide={wide} tone={tone} onGo={onGo} active={path === '/'} />
        {mine && campaignTo && (
          <MenuLink to={campaignTo} icon="book" label={mine.name} wide={wide} tone={tone} onGo={onGo} active={path === campaignTo}
            sub={scrying ? 'Scrying: their character' : mine.role === 'dm' ? 'Campaign' : `Playing ${mine.player_name ?? 'a character'}`} />
        )}
        {mine && (viewPid || isDmOf) && (() => {
          // Combat: the player's own combat view (also while a DM is scrying), else the DM's.
          const to = viewPid ? `/c/${mine.id}/p/${viewPid}/combat` : `/c/${mine.id}/dm/combat`;
          return <MenuLink to={to} icon="flame" label="Combat" wide={wide} tone={tone} onGo={onGo} active={path.startsWith(to)} />;
        })()}
        {mine && isDmOf && !viewPid && (
          <MenuLink to={`/c/${mine.id}/dm/vault`} icon="vault" label="Vault" wide={wide} tone={tone} onGo={onGo}
            active={path.startsWith(`/c/${mine.id}/dm/vault`)} />
        )}
        {mine && isDmOf && (scryingOn || scrying) && (
          <MenuLink to={scrying && pid ? `/c/${mine.id}/dm/scrying/${pid}` : `/c/${mine.id}/dm/scrying`} icon="orb" label="Scrying" sub={scrying ? 'On: stop it here' : 'See what a player sees'} wide={wide} tone={tone} onGo={onGo}
            active={path.startsWith(`/c/${mine.id}/dm/scrying`)} />
        )}
        {/* DMs reach View All Campaigns from the Campaign page; players have no Campaign page, so it's here for them. */}
        {!isDmOf && (
          <MenuLink to="/campaigns/all" icon="library" label="View All Campaigns" wide={wide} tone={tone} onGo={onGo} active={path === '/campaigns/all'} />
        )}
      </nav>
      {mine && addons.length > 0 && (
        <nav aria-label="Add-ons" className={`mt-2 flex flex-col gap-1 border-t pt-2 ${tone === 'chrome' ? 'border-chrome-2' : 'border-rule'}`}>
          {wide && <h2 className={`px-3 text-sm font-bold uppercase tracking-wide ${soft}`}>Add-ons</h2>}
          {addons.map((a) => {
            const to = viewPid ? `/c/${mine.id}/p/${viewPid}/addons/${a.key}` : `/c/${mine.id}/dm/addons/${a.key}`;
            return <MenuLink key={a.key} to={to} icon={a.icon} label={a.title} wide={wide} tone={tone} onGo={onGo} active={path === to || path.startsWith(`${to}/`)} />;
          })}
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
