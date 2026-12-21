import { expect, test } from '@playwright/test';
import { apiCall, openSideMenu, previewPlayer, signIn, stopScrying } from './helpers';

test('profile picture menu, demo players, and Scrying a player to delete a notification', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm');
  // The profile picture replaces the bell; it opens on hover (mouse) or tap, with user name and user ID.
  const avatar = page.getByRole('banner').getByRole('button', { name: /^Profile and notifications/ });
  if (test.info().project.name === 'desktop') await avatar.hover(); else await avatar.click();
  const panel = page.getByRole('region', { name: 'Profile and notifications' });
  await expect(panel).toContainText(/User ID #\d+/);
  await expect(panel.getByRole('link', { name: 'Notification History' })).toBeVisible();
  // Sign out lives here and in Account settings, not on the Home page (owner, 2026-12-19).
  await expect(panel.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.goto('/#/content');
  await page.getByRole('button', { name: 'Install demo campaign' }).click();
  await page.getByRole('link', { name: 'Open demo campaign' }).click();
  await expect(page).toHaveURL(/#\/c\/\d+\/dm\/settings$/);
  const cid = Number(page.url().split('/').at(-3));
  await expect(page.getByRole('list', { name: 'Players' }).getByText('Demo').first()).toBeVisible();

  // Scrying, from the vertical menu.
  const menu = await openSideMenu(page);
  await menu.getByRole('link', { name: /^Scrying/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Scrying' })).toBeVisible();
  const players = await apiCall<{ id: number; name: string }[]>(page, 'GET', `/api/campaigns/${cid}/players`);
  expect(players.length).toBeGreaterThan(1);
  const roster = page.getByRole('region', { name: 'Players', exact: true });
  for (const player of players) {
    const card = roster.getByRole('region', { name: player.name, exact: true });
    await expect(card.getByRole('heading', { level: 2, name: player.name })).toBeVisible();
    await expect(card.getByRole('link', { name: /^Scry .*'s view$/ })).toBeVisible();
  }
  const first = roster.getByRole('region', { name: players[0]!.name, exact: true });
  const log = first.getByRole('listitem').filter({ hasText: 'Demo notification' });
  await expect(log).toHaveCount(1);
  await log.getByRole('button', { name: /^Delete/ }).click();
  await expect(log).toHaveCount(0);
  await first.getByRole('link', { name: /^Scry .*'s view$/ }).click();
  const badge = page.getByRole('banner').getByText('Scrying', { exact: true });
  await expect(badge).toBeVisible();

  // Scrying stays on through the vertical menu, the Library, and DM links; only the Scrying page stops it.
  await (await openSideMenu(page)).getByRole('link', { name: 'Account settings' }).click();
  await expect(badge).toBeVisible();
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Library', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Character', exact: true })).toBeVisible();
  await expect(badge).toBeVisible();
  await page.goto(`/#/c/${cid}/dm/vault`);
  await expect(page).toHaveURL(/#\/c\/\d+\/p\/\d+\/inventory/);
  await expect(badge).toBeVisible();
  // The Scrying status at the top opens the Scrying page.
  await badge.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Scrying' })).toBeVisible();
  for (const player of players) await expect(roster.getByRole('heading', { level: 2, name: player.name, exact: true })).toBeVisible();
  await stopScrying(page, cid);
  await apiCall(page, 'DELETE', `/api/campaigns/${cid}`, { name: 'The Gullwater Reach (Demo)' });
  const pending = await apiCall<{ id: number; token: string }[]>(page, 'GET', '/api/pending-campaigns');
  await apiCall(page, 'DELETE', `/api/campaigns/${cid}/pending/${pending.find(c => c.id === cid)!.token}`);
});

test('Scrying is an add-on, and players can scry teammates read-only', async ({ page }) => {
  await signIn(page);
  type P = { id: number; name: string; notes: string; backstory: string };
  const players = await apiCall<P[]>(page, 'GET', '/api/campaigns/1/players');
  const [me, mate] = [players[0]!, players[1]!];
  await apiCall(page, 'PATCH', `/api/players/${mate.id}`, { notes: 'Secret plan in my notes', backstory: 'Hidden past' });
  try {
    // Switched off: no Scrying in the menu, and the Scrying page says how to switch it on.
    await apiCall(page, 'PATCH', '/api/campaigns/1/addons/scrying', { enabled: false });
    await page.goto('/#/c/1/dm');
    const menu = await openSideMenu(page);
    await expect(menu.getByRole('link', { name: /^Scrying/ })).toHaveCount(0);
    await page.goto('/#/c/1/dm/scrying');
    await expect(page.getByText('Scrying is an add-on.')).toBeVisible();

    // On, with Enable for Players: the player's Scrying page shows a teammate without their private things.
    await apiCall(page, 'PATCH', '/api/campaigns/1/addons/scrying', { enabled: true, visible_to_players: true });
    await page.reload(); // the API call above bypassed the app, so load the add-on list again
    await previewPlayer(page, me.name);
    await page.goto(`/#/c/1/p/${me.id}/addons/scrying/${mate.id}`);
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 2, name: mate.name })).toBeVisible();
    await expect(main.getByText('Read-only')).toBeVisible();
    await expect(main.getByRole('heading', { name: 'Abilities' })).toBeVisible();
    await expect(main).not.toContainText('Secret plan in my notes');
    await expect(main).not.toContainText('Hidden past');
    await expect(main.getByRole('link', { name: me.name, exact: true })).toHaveCount(0);
    // The DM, while scrying, still has one Scrying entry, and it opens the DM Scrying page.
    const side = await openSideMenu(page);
    await expect(side.getByRole('link', { name: /^Scrying/ })).toHaveCount(1);
    await side.getByRole('link', { name: /^Scrying/ }).click();
    await expect(page).toHaveURL(/#\/c\/1\/dm\/scrying/);
    await stopScrying(page);
  } finally {
    await apiCall(page, 'PATCH', '/api/campaigns/1/addons/scrying', { enabled: true, visible_to_players: false });
    await apiCall(page, 'PATCH', `/api/players/${mate.id}`, { notes: mate.notes, backstory: mate.backstory });
  }
});
