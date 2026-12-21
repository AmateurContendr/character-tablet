import { expect, test } from '@playwright/test';
import { apiCall, signIn } from './helpers';

test('friends: send a request, accept it, and invite a friend to a campaign', async ({ page, browser }) => {
  const project = test.info().project.name;
  const friendName = `pal_${project}`;
  await signIn(page); // first, so the DM owns the sample campaign on a fresh database
  const ctx = await browser.newContext();
  const pal = await ctx.newPage();
  await signIn(pal, `pal-${project}@example.com`, friendName);

  // The DM sends a friend request from Account settings › Friends.
  await page.goto('/#/account');
  await page.getByRole('tab', { name: /Friends/ }).click();
  await expect(page).toHaveURL(/#\/account\/friends/);
  await page.getByLabel('User name, email or user ID').fill(friendName);
  await page.getByRole('button', { name: 'Send friend request' }).click();
  await expect(page.getByText(`Friend request sent to ${friendName}.`)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Requests you sent' })).toContainText(friendName);

  // The friend accepts it (the Friends tab shows how many things are waiting).
  await pal.goto('/#/account');
  await expect(pal.getByRole('tab', { name: 'Friends (1)' })).toBeVisible();
  await pal.goto('/#/account/friends');
  await pal.getByRole('list', { name: 'Friend requests' }).getByRole('button', { name: 'Accept' }).click();
  await expect(pal.getByRole('list', { name: 'Your friends' })).toContainText('dm');

  // The DM invites the friend as a player who picks a free character.
  await page.goto('/#/c/1/dm/settings');
  await page.getByRole('button', { name: 'Add player', exact: true }).click();
  await page.getByLabel('Character').selectOption({ label: 'They choose a free character' });
  await page.getByLabel('Friend', { exact: true }).selectOption({ label: friendName });
  await page.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.getByRole('list', { name: 'Open invites' })).toContainText(friendName);

  // The friend picks a character and joins.
  await pal.reload(); // already on the Friends tab

  const invites = pal.getByRole('list', { name: 'Campaign invites' });
  await expect(invites).toContainText('invited you to join The Gullwater Reach as a player');
  const select = invites.getByLabel('Your character');
  const first = await select.locator('option').nth(1).textContent();
  await select.selectOption({ index: 1 });
  await invites.getByRole('button', { name: 'Join The Gullwater Reach' }).click();
  await expect(pal.getByRole('heading', { name: first! })).toBeVisible();
  await expect(pal.getByRole('banner').getByText('Player view', { exact: true })).toBeVisible();
  await ctx.close();

  // Clean up so the other device project can run the same test.
  const members = await apiCall<{ id: number; username: string }[]>(page, 'GET', '/api/campaigns/1/members');
  await apiCall(page, 'DELETE', `/api/campaigns/1/members/${members.find((m) => m.username === friendName)!.id}`);
});
