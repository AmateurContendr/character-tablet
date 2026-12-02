import { lazy } from 'react';
import { createHashRouter, Navigate, RouterProvider, useParams } from 'react-router-dom';
import { Shell } from './layout/Shell';

const HomePage = lazy(() => import('./pages/HomePage'));
const AboutPage = lazy(() => import('./pages/AboutPage'));
const PrivacyPage = lazy(() => import('./pages/PrivacyPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const ReferencePage = lazy(() => import('./pages/ReferencePage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));
const CreatePage = lazy(() => import('./pages/CreatePage'));
const CharacterLayout = lazy(() => import('./pages/character/CharacterLayout'));
const SheetPage = lazy(() => import('./pages/character/SheetPage'));
const FeaturesPage = lazy(() => import('./pages/character/FeaturesPage'));
const EditPage = lazy(() => import('./pages/character/EditPage'));

function CharacterIndex() {
  const { id } = useParams();
  return <Navigate to={`/c/${id}/sheet`} replace />;
}

const router = createHashRouter([
  {
    path: '/',
    element: <Shell />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'reference', element: <ReferencePage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'about', element: <AboutPage /> },
      { path: 'legal', element: <AboutPage /> },
      { path: 'privacy', element: <PrivacyPage /> },
      { path: 'new', element: <CreatePage /> },
      {
        path: 'c/:id',
        element: <CharacterLayout />,
        children: [
          { index: true, element: <CharacterIndex /> },
          { path: 'sheet', element: <SheetPage /> },
          { path: 'features', element: <FeaturesPage /> },
          { path: 'edit', element: <EditPage /> },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
