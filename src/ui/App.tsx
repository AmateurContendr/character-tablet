import { lazy } from 'react';
import { createHashRouter, Navigate, RouterProvider, useParams } from 'react-router-dom';
import { Shell } from './layout/Shell';

const HomePage = lazy(() => import('./pages/HomePage'));
const AboutPage = lazy(() => import('./pages/AboutPage'));
const PrivacyPage = lazy(() => import('./pages/PrivacyPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const ReferencePage = lazy(() => import('./pages/ReferencePage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));

function CharacterIndex() {
  const { id } = useParams();
  return <Navigate to={`/c/${id}/play`} replace />;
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
      { path: 'c/:id', element: <CharacterIndex /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
