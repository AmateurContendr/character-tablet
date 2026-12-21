import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PlayerNotesLog } from './PlayerNotesLog';

describe('PlayerNotesLog', () => {
  it('groups by Central date rather than UTC and labels each note', () => {
    render(<PlayerNotesLog entries={[
      { id: 1, kind: 'player_note', body: 'First note', created_at: '2026-12-22T05:50:00Z', dm_only: false },
      { id: 2, kind: 'player_change', body: 'Change', created_at: '2026-12-22T05:55:00Z', dm_only: false },
      { id: 3, kind: 'message', body: 'Next day', created_at: '2026-12-22T06:01:00Z', dm_only: false },
    ]} />);
    expect(screen.getAllByRole('heading', { name: '12/21/2026' })).toHaveLength(1);
    expect(screen.getAllByRole('heading', { name: '12/22/2026' })).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Player note' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Player change' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Message' })).toBeTruthy();
    expect(screen.getByText(/11:55 pm cst/i)).toBeTruthy();
  });
});
