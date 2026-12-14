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
      { path: 'compendium', element: <CompendiumPage /> },
      { path: 'compendium/:tab', element: <CompendiumPage /> },
      { path: 'c/:cid/dm', element: <DmCampaignPage /> },
      { path: 'c/:cid/dm/combat', element: <DmCombatPage /> },
      { path: 'c/:cid/dm/roleplay', element: <DmRoleplayPage /> },
      { path: 'c/:cid/dm/map', element: <DmMapPage /> },
      { path: 'c/:cid/p/:pid/combat', element: <PlayerCombatPage /> },
      { path: 'c/:cid/p/:pid/sheet', element: <PlayerSheetPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export function App() {
  return <AuthProvider><RouterProvider router={router} /></AuthProvider>;
}
