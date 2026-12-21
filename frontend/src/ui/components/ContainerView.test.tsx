import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { ContainerTree, Item } from '@/api/types';
import { ContainerView } from './common';

const item = (over: Partial<Item>): Item => ({
  id: 1, campaign_id: 1, name: 'Invented brass key', type: 'Gear', quantity: 1, weight: 0, value_cp: 0, rarity: '', description: '',
  magic_properties: '', requires_attunement: false, attuned_to_id: null, container_id: 1, location_id: null, source: 'custom',
  srd_key: null, source_label: null, ...over,
});
const vault = (items: Item[]): ContainerTree => ({
  id: 1, campaign_id: 1, name: 'Vault', type: 'vault', owner_creature_id: null, owner_location_id: null, parent_id: null, notes: '',
  hidden_from_players: true, items, coins: {}, containers: [], total_weight: 0,
});

it('never says User-created on held items, but keeps a named source', () => {
  render(<ContainerView c={vault([
    item({}),
    item({ id: 2, name: 'Crowbar', source_label: 'SRD 5.2.1', source_is_reference: true }),
    item({ id: 3, name: 'Rope', source: 'srd', source_label: 'SRD 5.2.1' }),
  ])} />);
  expect(screen.getByText('Invented brass key')).toBeTruthy();
  expect(screen.queryByText('User-created')).toBeNull();
  expect(screen.getByText('Reference source')).toBeTruthy();
  expect(screen.getAllByText('Origin')).toHaveLength(1);
});
