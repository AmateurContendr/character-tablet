import { expect, test } from '@playwright/test';
import { apiCall, signIn } from './helpers';

type Enc = { id: number; participants: { id: number; creature_id: number }[] };

test('Combat moves: the DM picks a combatant, Multiattack spends half an action, symbols restore; a player acts on their turn and drinks a potion', async ({ page }) => {
  await signIn(page);
  const players = await apiCall<{ id: number; name: string; inventory_container_id: number }[]>(page, 'GET', '/api/campaigns/1/players');
  const pc = players[1]!;
  const npc = await apiCall<{ id: number }>(page, 'POST', '/api/campaigns/1/npcs/from-statblock', { statblock_key: 'srd-2024_bandit-captain', name: 'E2E Captain' });
  let enc = await apiCall<Enc>(page, 'POST', '/api/campaigns/1/encounters', { name: 'E2E Skirmish', creature_ids: [pc.id, npc.id] });
  const part = Object.fromEntries(enc.participants.map((p) => [p.creature_id, p.id]));
  await apiCall(page, 'PUT', `/api/encounters/${enc.id}/order`, { participant_ids: [part[npc.id], part[pc.id]] });
  enc = await apiCall<Enc>(page, 'POST', `/api/encounters/${enc.id}/start`);
  const potion = await apiCall<{ id: number }>(page, 'POST', '/api/campaigns/1/items', {
    name: 'Potion of Healing', type: 'potion', quantity: 1, container_id: pc.inventory_container_id,
  });
  try {
    await page.goto(`/#/c/1/dm/combat?run=${enc.id}`);
    // With the Battle map add-on on, pick the Tracker layout; with it off, Combat is the tracker alone.
    const tracker = page.getByRole('radio', { name: 'Tracker' });
    if (await tracker.count()) await tracker.click();
    const panel = page.getByRole('region', { name: 'Moves' });
    // Whoever's turn it is: the captain, with its stat-block Multiattack.
    await expect(panel.getByRole('heading', { name: 'E2E Captain' })).toBeVisible();
    await expect(panel.getByText('Multiattack.', { exact: true })).toBeVisible();
    await panel.getByRole('button', { name: /^Scimitar \(Multiattack\)/ }).click();
    await expect(panel.getByRole('button', { name: /^Action: half spent for E2E Captain/ })).toBeVisible();
    await panel.getByRole('button', { name: /^Scimitar \(Multiattack\)/ }).click();
    await expect(panel.getByRole('button', { name: /^Action: spent for E2E Captain/ })).toBeVisible();
    // The DM restores the action by tapping its circle, and removes the Reaction by tapping the !.
    await panel.getByRole('button', { name: /^Action: spent for E2E Captain/ }).click();
    await expect(panel.getByRole('button', { name: /^Action: unused for E2E Captain/ })).toBeVisible();
    await panel.getByRole('button', { name: /^Reaction: unused for E2E Captain/ }).click();
    await expect(panel.getByRole('button', { name: /^Reaction: used for E2E Captain/ })).toBeVisible();

    // Switch to the player character without moving the turn, then move the turn on: the panel follows it.
    await page.getByRole('button', { name: `Show moves for ${pc.name}` }).click();
    await expect(panel.getByRole('heading', { name: pc.name })).toBeVisible();
    await page.getByRole('button', { name: 'Next turn ▶' }).click();
    await expect(panel.getByText('Their turn')).toBeVisible();

    // The player's own page: initiative on one side, their moves on the other.
    await page.goto(`/#/c/1/p/${pc.id}/combat`);
    await expect(page.getByRole('list', { name: 'Initiative order' })).toBeVisible();
    await expect(page.getByText('Your turn', { exact: true })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Ability checks' })).toContainText('Perception');
    await page.getByRole('button', { name: /^Dodge/ }).click();
    await expect(page.getByRole('img', { name: new RegExp(`^Action: spent.*for ${pc.name}`) })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Dash/ })).toBeDisabled();
    await page.getByRole('button', { name: 'Drink a potion' }).click();
    await page.getByRole('button', { name: 'Drink Potion of Healing' }).click();
    await expect(page.getByRole('img', { name: new RegExp(`Bonus Action: used.*for ${pc.name}`) })).toBeVisible();
    await expect(page.getByText('No potions in inventory')).toBeVisible();
  } finally {
    await apiCall(page, 'POST', `/api/encounters/${enc.id}/end`).catch(() => undefined);
    await apiCall(page, 'DELETE', `/api/encounters/${enc.id}`).catch(() => undefined);
    await apiCall(page, 'DELETE', `/api/items/${potion.id}`).catch(() => undefined);
    await apiCall(page, 'DELETE', `/api/creatures/${npc.id}`).catch(() => undefined);
  }
});
