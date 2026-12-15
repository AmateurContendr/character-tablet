import { lazy } from 'react';
import { createHashRouter, RouterProvider } from 'react-router-dom';
import { Shell } from './layout/Shell';
import CampaignsPage from './pages/CampaignsPage';
import { AuthProvider } from './auth';

const AboutPage = lazy(() => import('./pages/AboutPage'));
const PrivacyPage = lazy(() => import('./pages/PrivacyPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));
const DmCampaignPage = lazy(() => import('./pages/dm/DmCampaignPage'));
const DmCombatPage = lazy(() => import('./pages/dm/DmCombatPage'));
const DmRoleplayPage = lazy(() => import('./pages/dm/DmRoleplayPage'));
const DmMapPage = lazy(() => import('./pages/dm/DmMapPage'));
const PlayerCombatPage = lazy(() => import('./pages/player/PlayerCombatPage'));
const PlayerSheetPage = lazy(() => import('./pages/player/PlayerSheetPage'));
const VerifyPage = lazy(() => import('./pages/VerifyPage'));
const CompendiumPage = lazy(() => import('./pages/CompendiumPage'));
const AccountPage = lazy(() => import('./pages/AccountPage'));
const AddonsPage = lazy(() => import('./pages/addons/AddonsPage'));
const ShardTrackerPage = lazy(() => import('./pages/addons/ShardTrackerPage'));
const CommissionsPage = lazy(() => import('./pages/addons/CommissionsPage'));

const router = createHashRouter([
  {
    path: '/',
    element: <Shell />,
    children: [
      { index: true, element: <CampaignsPage /> },
      { path: 'about', element: <AboutPage /> },
      { path: 'legal', element: <AboutPage /> },
      { path: 'privacy', element: <PrivacyPage /> },
      { path: 'auth/verify', element: <VerifyPage /> },
      { path: 'account', element: <AccountPage /> },
      { path: 'compendium', element: <CompendiumPage /> },
      { path: 'compendium/:tab', element: <CompendiumPage /> },
      { path: 'c/:cid/dm', element: <DmCampaignPage section="party" /> },
      { path: 'c/:cid/dm/notes', element: <DmCampaignPage section="notes" /> },
      { path: 'c/:cid/dm/inventory', element: <DmCampaignPage section="inventory" /> },
      { path: 'c/:cid/dm/players/:pid', element: <DmCampaignPage section="player" /> },
      { path: 'c/:cid/dm/here', element: <DmCampaignPage section="here" /> },
      { path: 'c/:cid/dm/npcs', element: <DmCampaignPage section="npcs" /> },
      { path: 'c/:cid/dm/npcs/new', element: <DmCampaignPage section="npc-new" /> },
      { path: 'c/:cid/dm/places', element: <DmCampaignPage section="places" /> },
      { path: 'c/:cid/dm/settings', element: <DmCampaignPage section="settings" /> },
      { path: 'c/:cid/dm/combat', element: <DmCombatPage /> },
      { path: 'c/:cid/dm/roleplay', element: <DmRoleplayPage /> },
      { path: 'c/:cid/dm/map', element: <DmMapPage /> },
      { path: 'c/:cid/dm/addons', element: <AddonsPage /> },
      { path: 'c/:cid/dm/addons/shard-tracker', element: <ShardTrackerPage /> },
      { path: 'c/:cid/dm/addons/item-commission', element: <CommissionsPage /> },
      { path: 'c/:cid/p/:pid/addons/shard-tracker', element: <ShardTrackerPage /> },
      { path: 'c/:cid/p/:pid/addons/item-commission', element: <CommissionsPage /> },
      { path: 'c/:cid/p/:pid/combat', element: <PlayerCombatPage /> },
      { path: 'c/:cid/p/:pid/notes', element: <PlayerSheetPage section="notes" /> },
      { path: 'c/:cid/p/:pid/sheet', element: <PlayerSheetPage section="sheet" /> },
      { path: 'c/:cid/p/:pid/inventory', element: <PlayerSheetPage section="inventory" /> },
      { path: 'c/:cid/p/:pid/inventory/shared', element: <PlayerSheetPage section="shared" /> },
      { path: 'c/:cid/p/:pid/inventory/personal', element: <PlayerSheetPage section="personal" /> },
      { path: 'c/:cid/p/:pid/here', element: <PlayerSheetPage section="here" /> },
      { path: 'c/:cid/p/:pid/here/npcs', element: <PlayerSheetPage section="npcs" /> },
      { path: 'c/:cid/p/:pid/here/places', element: <PlayerSheetPage section="places" /> },
      { path: 'c/:cid/p/:pid/map', element: <PlayerSheetPage section="map" /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export function App() {
  return <AuthProvider><RouterProvider router={router} /></AuthProvider>;
}
