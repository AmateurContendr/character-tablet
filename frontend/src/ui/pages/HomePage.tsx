import { useEffect, useId } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { PacksStatus } from '@/api/types';
import { APP_NAME } from '@/config';
import { PageHeader } from '@/ui/components/PageHeader';
import { Icon, type IconName } from '@/ui/components/Icon';
import { FILE_TYPES } from '@/ui/components/tabletFiles';
import { leaveCampaign } from '@/ui/layout/CampaignMenu';
import { useAuth } from '@/ui/auth';

/**
 * One of the four equal Home tiles (owner, 2026-12-17). Only the icon and title show; the one-line hint appears when
 * a mouse hovers the tile or the keyboard focuses it, and the tile lights up and grows a little. Phones have no
 * hover, so there the hint stays hidden and a tap acts straight away. Screen readers always get the hint as the
 * tile's description.
 */
function Tile({ icon, title, text, to }: {
  icon: IconName; title: string; text: string; to: string;
}) {
  const hintId = useId();
  const body = (
    <>
      <span className="flex flex-col items-center gap-1 font-display text-lg font-semibold leading-tight md:flex-row md:gap-2"><Icon name={icon} />{title}</span>
      <span
        id={hintId}
        aria-hidden
        className="hidden max-h-0 overflow-hidden text-center text-sm text-ink-soft opacity-0 transition-all duration-200 md:block group-hover:max-h-16 group-hover:opacity-100 group-focus-visible:max-h-16 group-focus-visible:opacity-100"
      >
        {text}
      </span>
    </>
  );
  const cls = 'group card flex h-24 w-full flex-col items-center justify-center gap-1 px-3 py-2 text-center text-accent transition duration-200 md:h-32 '
    + 'hover:z-10 hover:scale-[1.04] hover:border-accent hover:bg-accent/5 hover:shadow-lg '
    + 'focus-visible:z-10 focus-visible:scale-[1.04] focus-visible:border-accent focus-visible:bg-accent/5 focus-visible:shadow-lg '
    + 'motion-reduce:hover:scale-100 motion-reduce:focus-visible:scale-100';
  return (
    <li className="relative">
      <Link to={to} className={cls} aria-describedby={hintId}>{body}</Link>
    </li>
  );
}

export default function HomePage() {
  const packs = useQuery<PacksStatus>('/api/compendium/packs');
  const { me, signOut } = useAuth();
  useEffect(() => { leaveCampaign(); }, []);
  const packCount = packs.data?.packs.filter(p => p.installed).length ?? 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Home"
        pinActions
        actions={<button type="button" className="btn" onClick={() => void signOut()} title={me ? `Signed in as ${me.username ?? me.email}` : undefined}><Icon name="back" size={18} /> Sign out</button>}
        subtitle={`${me?.display_name || me?.username ? `Welcome, ${me.display_name || me.username}. ` : ''}${APP_NAME}: campaign manager for the DM and players. Works with the 2024 SRD rules.`}
      />

      <ul className="grid grid-cols-2 gap-3" aria-label="What would you like to do?">
        <Tile icon="book" title="Campaigns" text="Open, manage, create or import campaigns." to="/campaigns" />
        <Tile icon="users" title="Characters" text="Create or manage your characters, and bring them into compatible campaigns." to="/characters" />
        <Tile icon="search" title="Library" text="Spells, creatures, weapons, items, food and your homebrew." to="/compendium/creatures" />
        <Tile icon="upload" title="Content Packs" text={`Upload a ${FILE_TYPES.pack} file or manage your packs. ${packCount ? `${packCount} enabled.` : 'None enabled.'}`} to="/content-packs" />
      </ul>
    </div>
  );
}
