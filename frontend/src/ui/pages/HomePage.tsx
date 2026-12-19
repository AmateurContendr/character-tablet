import { lazy, useId } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@/api/client';
import type { PacksStatus } from '@/api/types';
import { APP_NAME } from '@/config';
import { PageHeader } from '@/ui/components/PageHeader';
import { FILE_TYPES } from '@/ui/components/tabletFiles';
import { useCurrentCampaign } from '@/ui/layout/CampaignMenu';
import { useAuth } from '@/ui/auth';

import campaigns from '@/assets/home/campaigns.jpg';
import characters from '@/assets/home/characters.jpg';
import library from '@/assets/home/library.jpg';
import packsImage from '@/assets/home/content-packs.jpg';

const CampaignSummary = lazy(() => import('./dm/DmHomePage'));

/**
 * One of the four equal Home tiles (owner, 2026-12-17). Only the title shows; the one-line hint appears when
 * a mouse hovers the tile or the keyboard focuses it, and the tile lights up and grows a little. Phones have no
 * hover, so there the hint stays hidden and a tap acts straight away. Screen readers always get the hint as the
 * tile's description.
 */
function Tile({ image, title, text, to }: {
  image: string; title: string; text: string; to: string;
}) {
  const hintId = useId();
  return (
    <li className="relative">
      <Link to={to} aria-describedby={hintId}
        className="group relative isolate flex aspect-[1.65] min-h-24 w-full flex-col items-center justify-end overflow-hidden rounded-xl bg-[#100e10] px-2 pb-2 text-center text-white shadow-md transition duration-200 hover:z-10 hover:shadow-xl focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-safe:hover:scale-[1.025] motion-safe:focus-visible:scale-[1.025] sm:aspect-[2.3] md:aspect-[3] md:px-4 md:pb-4">
        <img src={image} alt="" className="absolute inset-x-0 top-0 -z-20 h-[70%] w-full object-cover sm:h-[88%] md:h-full" />
        <span aria-hidden className={`absolute inset-0 -z-10 bg-linear-to-t from-[#100e10] to-transparent md:group-hover:bg-black/40 md:group-focus-visible:bg-black/40 ${image === characters || image === library
          ? 'from-30% to-42% sm:from-10% sm:to-30% md:from-0% md:via-black/70 md:via-15% md:to-28%'
          : 'from-30% to-60% md:from-0% md:via-black/65 md:via-20% md:to-60%'}`} />
        <span className="font-display text-sm font-bold leading-tight text-white drop-shadow-md sm:text-lg md:text-xl">
          {title}
        </span>
        <span id={hintId} aria-hidden
          className="hidden max-h-0 overflow-hidden text-sm text-white opacity-0 transition-all duration-200 md:block group-hover:max-h-16 group-hover:opacity-100 group-focus-visible:max-h-16 group-focus-visible:opacity-100">
          {text}
        </span>
      </Link>
    </li>
  );
}

export default function HomePage() {
  const packs = useQuery<PacksStatus>('/api/compendium/packs');
  const { me } = useAuth();
  const { mine, pid, isPlayer, inCampaignPage } = useCurrentCampaign();
  const packCount = packs.data?.packs.filter(p => p.installed).length ?? 0;

  return (
    <div className="space-y-4">
      {!inCampaignPage && <PageHeader
        title="Home"
        subtitle={`${me?.display_name || me?.username ? `Welcome, ${me.display_name || me.username}. ` : ''}${APP_NAME}: campaign manager for the DM and players. Works with the 2024 SRD rules.`}
      />}

      <ul className="grid grid-cols-2 gap-3" aria-label="What would you like to do?">
        <Tile image={campaigns} title="Campaigns" text="Open, manage, create or import campaigns." to="/campaigns" />
        <Tile image={characters} title="Characters" text="Manage your characters and view your teammates." to="/characters" />
        <Tile image={library} title="Library" text="Spells, creatures, weapons, items, food, rules and your homebrew." to="/compendium/creatures" />
        <Tile image={packsImage} title="Content Packs" text={`Upload a ${FILE_TYPES.pack} file or manage your packs. ${packCount ? `${packCount} enabled.` : 'None enabled.'}`} to="/content-packs" />
      </ul>
      {mine && <CampaignSummary key={mine.id + '-' + pid} campaign={mine} pid={isPlayer ? pid : null} primary={inCampaignPage} />}
    </div>
  );
}
