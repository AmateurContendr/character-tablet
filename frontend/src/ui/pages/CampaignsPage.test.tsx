import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CampaignsPage from './CampaignsPage';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('pages through character previews and hides navigation when the party fits', async () => {
  const characters = ['Ari', 'Bo', 'Cy'].map((name, id) => ({
    name, id, gender: 'Female', level: 3, class_name: 'Wizard', has_portrait: true,
  }));
  const campaign = { id: 7, name: 'Journey', role: 'player', player_id: 1, characters,
    description: 'A long journey', created_at: '2026-01-02T12:00:00', last_updated: '2026-02-03T12:00:00' };
  vi.stubGlobal('fetch', async () => Response.json([campaign, { ...campaign, id: 8, role: 'dm', name: 'Solo', characters: characters.slice(0, 1) }]));
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: (entries: unknown[]) => void) {}
    observe() { this.callback([{ contentRect: { width: 270 } }]); }
    disconnect() {}
  });
  render(<MemoryRouter><CampaignsPage /></MemoryRouter>);
  expect(await screen.findByText('Bo')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'View' }).getAttribute('href')).toBe('/c/8/dm');
  expect(screen.getByRole('link', { name: 'Manage' }).getAttribute('href')).toBe('/c/8/dm/settings');
  expect(screen.queryByText(/Scrying/)).toBeNull();
  expect(screen.queryByText('Cy')).toBeNull();
  expect(screen.queryByLabelText('Previous characters')).toBeNull();
  expect(screen.getByLabelText('Next characters').closest('li')).toBe(screen.getByText('Bo').closest('li'));
  fireEvent.click(screen.getByLabelText('Next characters'));
  expect(screen.getByText('Cy')).toBeTruthy();
  expect(screen.queryByLabelText('Next characters')).toBeNull();
  expect(screen.getByLabelText('Previous characters').closest('li')).toBe(screen.getByText('Bo').closest('li'));
  fireEvent.click(screen.getByLabelText('Previous characters'));
  expect(screen.queryByText('Cy')).toBeNull();
});
