import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CampaignsPage from './CampaignsPage';

vi.mock('@/ui/auth', () => ({ useAuth: () => ({
  refresh: vi.fn(), me: { id: 99, campaigns: [] }, membership: (id: number) => id === 8 ? { id, role: 'dm' } : undefined,
}) }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('pages through character previews and hides navigation when the party fits', async () => {
  const characters = ['Ari', 'Bo', 'Cy'].map((name, id) => ({
    name, id, gender: 'Female', level: 3, class_name: 'Wizard', has_portrait: true,
  }));
  const campaign = { id: 7, name: 'Journey', role: 'player', player_id: 2, characters,
    description: 'A long journey', created_at: '2026-01-02T12:00:00', last_updated: '2026-02-03T12:00:00' };
  vi.stubGlobal('fetch', async (url: string) => Response.json(url.endsWith('/pending-campaigns') ? [] : [campaign, { ...campaign, id: 8, role: 'dm', name: 'Solo', characters: characters.slice(0, 1) }]));
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: (entries: unknown[]) => void) {}
    observe() { this.callback([{ contentRect: { width: 270 } }]); }
    disconnect() {}
  });
  render(<MemoryRouter><CampaignsPage /></MemoryRouter>);
  expect(await screen.findByText('Cy')).toBeTruthy();
  await waitFor(() => expect(screen.getByRole('list', { name: 'Journey characters' }).children.length).toBe(2));
  expect(screen.queryByText(/Locked out of a campaign/)).toBeNull();
  const first = screen.getByRole('list', { name: 'Journey characters' }).firstElementChild;
  expect(screen.getByText('Cy').closest('li')).toBe(first);
  expect(screen.getByText('You').closest('li')).toBe(first);
  expect(first?.classList.contains('border-accent')).toBe(true);
  fireEvent.click(screen.getByText('Solo').closest('li')!.querySelector('button')!);
  expect(screen.getByText('Active').closest('li')).toBe(screen.getByText('Solo').closest('li'));
  expect(screen.getByRole('link', { name: 'Open campaign' }).getAttribute('href')).toBe('/c/8/dm');
  expect(screen.getByRole('link', { name: 'Manage' }).getAttribute('href')).toBe('/c/8/dm/settings');
  expect(screen.queryByText(/Scrying/)).toBeNull();
  expect(screen.queryByText('Bo')).toBeNull();
  expect(screen.queryByLabelText('Previous characters')).toBeNull();
  expect(screen.getByLabelText('Next characters').closest('li')).toBe(screen.getByRole('list', { name: 'Journey characters' }).children[1]);
  fireEvent.click(screen.getByLabelText('Next characters'));
  expect(screen.getByText('Bo')).toBeTruthy();
  expect(screen.queryByLabelText('Next characters')).toBeNull();
  expect(screen.getByLabelText('Previous characters').closest('li')).toBe(screen.getByRole('list', { name: 'Journey characters' }).children[0]);
  fireEvent.click(screen.getByLabelText('Previous characters'));
  expect(screen.queryByText('Bo')).toBeNull();
});

it('shows pending actions, cancels permanent deletion and recovers the campaign', async () => {
  let pending = true;
  vi.stubGlobal('confirm', () => false);
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/recover')) pending = false;
    return Response.json(pending && url.endsWith('/pending-campaigns') ? [{ id: 3, name: 'Harbor', token: 'abc' }] : []);
  });
  vi.stubGlobal('fetch', fetch);
  render(<MemoryRouter><CampaignsPage /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Actions for Harbor'));
  fireEvent.click(screen.getByText('Delete now'));
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/pending/abc'))).toBe(false);
  fireEvent.click(screen.getByText('Recover'));
  await waitFor(() => expect(screen.queryByText('Pending deletion')).toBeNull());
  expect(fetch.mock.calls.some(([url]) => url.endsWith('/campaigns/3/pending/abc/recover'))).toBe(true);
});
