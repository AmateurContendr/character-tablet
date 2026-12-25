import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ContentPacksPage from './ContentPacksPage';
import { download } from '@/ui/components/tabletFiles';

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn(async () => undefined) }));
vi.mock('@/ui/auth', () => ({ useAuth: () => ({ refresh, me: { can_create: true } }) }));
vi.mock('@/ui/components/tabletFiles', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/components/tabletFiles')>(),
  download: vi.fn(async () => undefined),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('Content page', () => {
  it('groups exportable DM campaigns, uploads a campaign and refreshes the lists', async () => {
    const campaigns = [
      { id: 1, name: 'Created table', role: 'dm', imported_at: null },
      { id: 2, name: 'Imported table', role: 'dm', imported_at: '2026-12-19T12:00:00Z' },
      { id: 3, name: 'Player table', role: 'player', imported_at: null },
    ];
    const newCampaign = { id: 4, name: 'New import', role: 'dm', imported_at: '2026-12-19T13:00:00Z' };
    const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith('/api/compendium/installations')) return Response.json([]);
      if (path.endsWith('/api/campaigns')) return Response.json(campaigns);
      if (path.endsWith('/api/account/import-campaign')) {
        expect(init?.method).toBe('POST');
        expect((init?.body as FormData).get('file')).toBeInstanceOf(File);
        campaigns.push(newCampaign);
        return Response.json(newCampaign, { status: 201 });
      }
      throw new Error('Unexpected request: ' + path);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<MemoryRouter><ContentPacksPage /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Content', level: 1 })).toBeTruthy();
    const imported = await screen.findByRole('table', { name: 'Imported campaigns' });
    const other = screen.getByRole('table', { name: 'Other exportable campaigns' });
    expect(within(imported).getByText('Imported table')).toBeTruthy();
    expect(within(other).getByText('Created table')).toBeTruthy();
    expect(screen.queryByText('Player table')).toBeNull();
    expect(within(other).queryByText('Imported table')).toBeNull();
    fireEvent.click(within(imported).getByRole('button', { name: 'Export Imported table' }));
    await waitFor(() => expect(download).toHaveBeenCalledWith('/api/campaigns/2/file', 'campaign.tablet'));

    expect(screen.getByRole('button', { name: 'Upload content pack' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Upload campaign'), {
      target: { files: [new File(['{}'], 'example.tablet')] },
    });
    expect(await within(imported).findByText('New import')).toBeTruthy();
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'Imported New import.');
    expect(refresh).toHaveBeenCalled();
  });
});
