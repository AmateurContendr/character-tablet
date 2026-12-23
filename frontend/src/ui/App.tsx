import { lazy, Suspense } from 'react';
import { createHashRouter, Navigate, RouterProvider, useParams } from 'react-router-dom';
import { CampaignOverview, ToolRoute } from './layout/CampaignRoutes';
import { Shell } from './layout/Shell';
import HomePage from './pages/HomePage';
import { AuthProvider } from './auth';

const CampaignSummaryPage = lazy(() => import('./pages/CampaignSummaryPage'));
const CampaignsPage = lazy(() => import('./pages/CampaignsPage'));

const ContentPacksPage = lazy(() => import('./pages/ContentPacksPage'));
const AllCampaignsPage = lazy(() => import('./pages/AllCampaignsPage'));
const CharactersPage = lazy(() => import('./pages/CharactersPage'));
const CharacterEditorPage = lazy(() => import('./pages/CharactersPage').then((m) => ({ default: m.CharacterEditorPage })));
const NewCampaignPage = lazy(() => import('./pages/NewCampaignPage'));
const AboutPage = lazy(() => import('./pages/AboutPage'));
const InvitePage = lazy(() => import('./pages/InvitePage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));
const DmCampaignPage = lazy(() => import('./pages/dm/DmCampaignPage'));
const DmVaultPage = lazy(() => import('./pages/dm/DmVaultPage'));
const DmLocationPage = lazy(() => import('./pages/dm/DmLocationPage'));
const DmCombatPage = lazy(() => import('./pages/dm/DmCombatPage'));
const DmEncounterBuilderPage = lazy(() => import('./pages/dm/DmEncounterBuilderPage'));
const DmVaultEncountersPage = lazy(() => import('./pages/dm/DmVaultEncountersPage'));
const DmVaultLootDropsPage = lazy(() => import('./pages/dm/DmVaultLootDropsPage'));
const DmRoleplayPage = lazy(() => import('./pages/dm/DmRoleplayPage'));
const DmMapPage = lazy(() => import('./pages/dm/DmMapPage'));
const PresentScenePage = lazy(() => import('./pages/PresentScenePage'));
const PlayerCombatPage = lazy(() => import('./pages/player/PlayerCombatPage'));
const PlayerSheetPage = lazy(() => import('./pages/player/PlayerSheetPage'));
const CharacterEditReviewPage = lazy(() => import('./pages/CharacterEditsPage').then(m => ({ default: m.CharacterEditReviewPage })));
const VerifyPage = lazy(() => import('./pages/VerifyPage'));
const GoogleDonePage = lazy(() => import('./pages/VerifyPage').then((m) => ({ default: m.GoogleDonePage })));
const CompendiumPage = lazy(() => import('./pages/CompendiumPage'));
const HomebrewEditorPage = lazy(() => import('./pages/HomebrewEditorPage'));
const BookPage = lazy(() => import('./pages/BooksPage'));
const AccountPage = lazy(() => import('./pages/AccountPage'));
const NotificationHistoryPage = lazy(() => import('./pages/NotificationHistoryPage'));
const ScryingPage = lazy(() => import('./pages/dm/ScryingPage'));
const AddonsPage = lazy(() => import('./pages/addons/AddonsPage'));
const ShardTrackerPage = lazy(() => import('./pages/addons/ShardTrackerPage'));
const CommissionsPage = lazy(() => import('./pages/addons/CommissionsPage'));
const LootDropsPage = lazy(() => import('./pages/addons/LootDropsPage'));
const ShopsPage = lazy(() => import('./pages/addons/ShopsPage'));
const QuestsPage = lazy(() => import('./pages/addons/QuestsPage'));
const SessionsPage = lazy(() => import('./pages/addons/SessionsPage'));
const DowntimePage = lazy(() => import('./pages/addons/DowntimePage'));
const DiceRollerPage = lazy(() => import('./pages/addons/DiceRollerPage'));
const RandomEncountersPage = lazy(() => import('./pages/addons/RandomEncountersPage'));
const CalendarPage = lazy(() => import('./pages/addons/CalendarPage'));
const CurrencyPage = lazy(() => import('./pages/addons/CurrencyPage'));
const TravelPage = lazy(() => import('./pages/addons/TravelPage'));
const ScrollScribePage = lazy(() => import('./pages/addons/ScrollScribePage'));
const FactionsPage = lazy(() => import('./pages/addons/FactionsPage'));
const RelationshipsPage = lazy(() => import('./pages/addons/RelationshipsPage'));
const BastionPage = lazy(() => import('./pages/addons/BastionPage'));
const SendingStonesPage = lazy(() => import('./pages/addons/SendingStonesPage'));
const BattleMapPage = lazy(() => import('./pages/addons/BattleMapPage'));
const TeammatesPage = lazy(() => import('./pages/addons/TeammatesPage'));

const router = createHashRouter([
  // A scene for a second screen or a stream: no menus (Combat › Tabletop › Present on another screen).
  { path: '/present/c/:cid/scene/:sid', element: <Suspense fallback={null}><PresentScenePage /></Suspense> },
  {
    path: '/',
    element: <Shell />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'campaigns', element: <CampaignsPage /> },
      { path: 'content', element: <ContentPacksPage /> },
      { path: 'content-packs', element: <Navigate to="/content" replace /> },
      { path: 'c/:cid/p/:pid/campaign', element: <CampaignOverview /> },
      { path: 'c/:cid/dm/addons/combat', element: <Moved to="combat" /> },
      { path: 'c/:cid/dm/addons/vault', element: <Moved to="vault" /> },
      { path: 'campaigns/new', element: <NewCampaignPage /> },
      { path: 'campaigns/:summaryId/summary', element: <CampaignSummaryPage /> },
      { path: 'campaigns/all', element: <AllCampaignsPage /> },
      { path: 'characters', element: <CharactersPage /> },
      { path: 'characters/new', element: <CharacterEditorPage /> },
      { path: 'characters/:id', element: <CharacterEditorPage /> },
      { path: 'about', element: <AboutPage /> },
      { path: 'legal', element: <AboutPage /> },
      { path: 'privacy', element: <Navigate to="/about" replace /> }, // Privacy is part of About & Legal now
      { path: 'auth/verify', element: <VerifyPage /> },
      { path: 'auth/google', element: <GoogleDonePage /> },
      { path: 'account', element: <AccountPage /> },
      { path: 'account/friends', element: <AccountPage tab="friends" /> },
      { path: 'friends', element: <Navigate to="/account/friends" replace /> },
      { path: 'invite/:token', element: <InvitePage /> },
      { path: 'notifications', element: <NotificationHistoryPage /> },
      { path: 'compendium', element: <CompendiumPage /> },
      { path: 'compendium/:tab', element: <CompendiumPage /> },
      { path: 'compendium/books/:bid', element: <BookPage /> },
      { path: 'compendium/homebrew/new', element: <HomebrewEditorPage /> },
      { path: 'compendium/homebrew/:id', element: <HomebrewEditorPage /> },
      // DM view top menu: [campaign title] (Home) · Vault · Notes · Party · Location · Library · Combat · Map.
      { path: 'c/:cid/dm', element: <HomePage /> },
      { path: 'c/:cid/p/:pid/home', element: <HomePage /> },
      { path: 'c/:cid/dm/vault', element: <ToolRoute tool="vault"><DmVaultPage /></ToolRoute> },
      { path: 'c/:cid/dm/vault/lore', element: <ToolRoute tool="vault"><DmCampaignPage section="lore" /></ToolRoute> },
      { path: 'c/:cid/dm/vault/encounters', element: <ToolRoute tool="vault"><DmVaultEncountersPage /></ToolRoute> },
      { path: 'c/:cid/dm/vault/loot-drops', element: <ToolRoute tool="vault"><DmVaultLootDropsPage /></ToolRoute> },
      { path: 'c/:cid/dm/vault/loot-drops/:did', element: <ToolRoute tool="vault"><DmVaultLootDropsPage /></ToolRoute> },
      { path: 'c/:cid/dm/vault/npcs', element: <ToolRoute tool="vault"><DmCampaignPage section="npcs" /></ToolRoute> },
      { path: 'c/:cid/dm/vault/npcs/new', element: <ToolRoute tool="vault"><DmCampaignPage section="npc-new" /></ToolRoute> },
      { path: 'c/:cid/dm/notes', element: <DmCampaignPage section="notes" /> },
      { path: 'c/:cid/dm/notes/quests', element: <QuestsPage /> },
      { path: 'c/:cid/dm/notes/players', element: <DmCampaignPage section="player-notes" /> },
      { path: 'c/:cid/dm/notes/bookmarks', element: <DmCampaignPage section="bookmarks" /> },
      // Old Party links and already-sent notifications still open their equivalent pages in Play.
      { path: 'c/:cid/dm/party', element: <Moved to="play/exploration" /> },
      { path: 'c/:cid/dm/party/inventory', element: <Moved to="play/exploration/inventory" /> },
      { path: 'c/:cid/dm/party/character-edits', element: <Moved to="play/exploration/character-edits" /> },
      { path: 'c/:cid/dm/party/:pid', element: <Moved to="play/exploration/characters/:pid" /> },
      { path: 'c/:cid/dm/location', element: <DmLocationPage tab="info" /> },
      { path: 'c/:cid/dm/location/npcs', element: <DmLocationPage tab="npcs" /> },
      { path: 'c/:cid/dm/location/places', element: <DmLocationPage tab="places" /> },
      { path: 'c/:cid/dm/settings', element: <DmCampaignPage section="settings" /> },
      // Scrying: the DM's look at what a player sees (side menu).
      { path: 'c/:cid/dm/scrying', element: <ScryingPage /> },
      { path: 'c/:cid/dm/scrying/:pid', element: <ScryingPage /> },
      { path: 'c/:cid/dm/addons/scrying', element: <Moved to="scrying" /> },
      { path: 'c/:cid/p/:pid/addons/scrying', element: <TeammatesPage /> },
      { path: 'c/:cid/p/:pid/addons/scrying/:tid', element: <TeammatesPage /> },
      // Addresses from before the DM menu changed (bookmarks, notifications).
      { path: 'c/:cid/dm/here', element: <Moved to="location" /> },
      { path: 'c/:cid/dm/places', element: <Moved to="location/places" /> },
      { path: 'c/:cid/dm/npcs', element: <Moved to="vault/npcs" /> },
      { path: 'c/:cid/dm/npcs/new', element: <Moved to="vault/npcs/new" /> },
      { path: 'c/:cid/dm/inventory', element: <Moved to="play/exploration/inventory" /> },
      { path: 'c/:cid/dm/players/:pid', element: <Moved to="play/exploration/characters/:pid" /> },
      { path: 'c/:cid/dm/play', element: <Navigate to="exploration" replace /> },
      { path: 'c/:cid/dm/play/exploration', element: <DmCampaignPage section="exploration" /> },
      { path: 'c/:cid/dm/play/exploration/inventory', element: <DmCampaignPage section="inventory" /> },
      { path: 'c/:cid/dm/play/exploration/character-edits', element: <CharacterEditReviewPage /> },
      { path: 'c/:cid/dm/play/exploration/characters/:pid', element: <DmCampaignPage section="player" /> },
      { path: 'c/:cid/dm/combat', element: <DmCombatPage /> },
      { path: 'c/:cid/dm/combat/new', element: <DmEncounterBuilderPage key="new" /> },
      { path: 'c/:cid/dm/combat/:eid/edit', element: <DmEncounterBuilderPage /> },
      { path: 'c/:cid/dm/roleplay', element: <DmRoleplayPage /> },
      { path: 'c/:cid/dm/map', element: <DmMapPage /> },
      { path: 'c/:cid/dm/addons', element: <AddonsPage /> },
      { path: 'c/:cid/dm/addons/shard-tracker', element: <ShardTrackerPage /> },
      { path: 'c/:cid/dm/addons/loot-drops', element: <LootDropsPage /> },
      { path: 'c/:cid/dm/addons/item-commission', element: <CommissionsPage tab="options" /> },
      { path: 'c/:cid/dm/addons/item-commission/orders', element: <CommissionsPage tab="orders" /> },
      { path: 'c/:cid/dm/addons/item-commission/edit', element: <CommissionsPage tab="edit" /> },
      { path: 'c/:cid/dm/addons/item-commission/order/:step', element: <CommissionsPage tab="order" /> },
      { path: 'c/:cid/dm/addons/shop', element: <ShopsPage /> },
      { path: 'c/:cid/dm/addons/sessions', element: <SessionsPage /> },
      { path: 'c/:cid/p/:pid/addons/sessions', element: <SessionsPage /> },
      { path: 'c/:cid/dm/addons/downtime', element: <DowntimePage /> },
      { path: 'c/:cid/p/:pid/addons/downtime', element: <DowntimePage /> },
      { path: 'c/:cid/dm/addons/dice-roller', element: <DiceRollerPage /> },
      { path: 'c/:cid/dm/addons/random-encounters', element: <RandomEncountersPage /> },
      { path: 'c/:cid/dm/addons/calendar/timeline', element: <CalendarPage timeline /> },
      { path: 'c/:cid/p/:pid/addons/calendar/timeline', element: <CalendarPage timeline /> },
      { path: 'c/:cid/dm/addons/calendar', element: <CalendarPage /> },
      { path: 'c/:cid/dm/addons/currency', element: <CurrencyPage /> },
      { path: 'c/:cid/dm/addons/travel', element: <TravelPage /> },
      { path: 'c/:cid/dm/addons/scroll-scribe', element: <ScrollScribePage /> },
      { path: 'c/:cid/p/:pid/addons/calendar', element: <CalendarPage /> },
      { path: 'c/:cid/p/:pid/addons/currency', element: <CurrencyPage /> },
      { path: 'c/:cid/p/:pid/addons/travel', element: <TravelPage /> },
      { path: 'c/:cid/dm/addons/factions', element: <FactionsPage /> },
      { path: 'c/:cid/p/:pid/addons/factions', element: <FactionsPage /> },
      { path: 'c/:cid/dm/addons/relationships', element: <RelationshipsPage /> },
      { path: 'c/:cid/p/:pid/addons/relationships', element: <RelationshipsPage /> },
      { path: 'c/:cid/dm/addons/bastion', element: <BastionPage /> },
      { path: 'c/:cid/p/:pid/addons/bastion', element: <BastionPage /> },
      { path: 'c/:cid/dm/addons/sending-stones', element: <SendingStonesPage /> },
      { path: 'c/:cid/p/:pid/addons/sending-stones', element: <SendingStonesPage /> },
      { path: 'c/:cid/dm/addons/battle-map', element: <BattleMapPage /> },
      { path: 'c/:cid/dm/addons/battle-map/:scene', element: <BattleMapPage /> },
      { path: 'c/:cid/p/:pid/addons/battle-map', element: <BattleMapPage /> },
      { path: 'c/:cid/dm/addons/shop/:sid', element: <ShopsPage /> },
      { path: 'c/:cid/p/:pid/addons/shop', element: <ShopsPage /> },
      { path: 'c/:cid/p/:pid/addons/shop/:sid', element: <ShopsPage /> },
      { path: 'c/:cid/p/:pid/addons/shard-tracker', element: <ShardTrackerPage /> },
      { path: 'c/:cid/p/:pid/addons/item-commission', element: <CommissionsPage tab="options" /> },
      { path: 'c/:cid/p/:pid/addons/item-commission/orders', element: <CommissionsPage tab="orders" /> },
      { path: 'c/:cid/p/:pid/addons/item-commission/order/:step', element: <CommissionsPage tab="order" /> },
      { path: 'c/:cid/p/:pid/play', element: <Navigate to="exploration" replace /> },
      { path: 'c/:cid/p/:pid/play/exploration', element: <PlayerSheetPage section="exploration" /> },
      { path: 'c/:cid/p/:pid/play/character-sheet', element: <OldCharacterEditor /> },
      { path: 'c/:cid/p/:pid/sheet/edit', element: <PlayerSheetPage section="edit" /> },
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

function OldCharacterEditor() {
  const { cid, pid } = useParams();
  return <Navigate to={`/c/${cid}/p/${pid}/sheet/edit`} replace />;
}

/** Sends an old DM address to its new place (":pid" fills in the character). */
function Moved({ to }: { to: string }) {
  const { cid, pid } = useParams();
  return <Navigate to={`/c/${cid}/dm/${to.replace(':pid', pid ?? '')}`} replace />;
}

export function App() {
  return <AuthProvider><RouterProvider router={router} /></AuthProvider>;
}
