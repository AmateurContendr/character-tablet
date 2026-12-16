import { expect, test } from '@playwright/test';
import { apiCall, signIn } from './helpers';

test('lore documents, note sharing and notifications on the profile picture', async ({ page, browser }) => {
  const project = test.info().project.name;
  const title = `Wanted poster ${project}`;
  await signIn(page);
  const players = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/players');
  const corvin = players.find((p) => p.name.startsWith('Corvin'))!;
  const email = `corvin-${project}@example.com`;
  // Leftovers from an earlier, interrupted run.
  for (const m of await apiCall<{ id: number; email: string }[]>(page, 'GET', '/api/campaigns/1/members')) {
    if (m.email.startsWith('corvin-')) await apiCall(page, 'DELETE', `/api/campaigns/1/members/${m.id}`);
  }
  for (const d of await apiCall<{ id: number; title: string }[]>(page, 'GET', '/api/campaigns/1/lore')) {
    if (d.title.startsWith('Wanted poster')) await apiCall(page, 'DELETE', `/api/campaigns/1/lore/${d.id}`);
  }
  await apiCall(page, 'POST', '/api/campaigns/1/members', { email, role: 'player', player_id: corvin.id });

  // The player is told they were added.
  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  await signIn(player, email);
  await player.goto(`/#/c/1/p/${corvin.id}/sheet`);
  await expect(player.getByRole('button', { name: /^Profile and notifications, \d+ unread$/ })).toBeVisible();

  // DM: write a lore document in a handwriting font on stone, and share it with Corvin.
  await page.goto('/#/c/1/dm/vault/lore');
  await page.getByRole('button', { name: 'Create lore document' }).click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel('Title', { exact: true }).fill(title);
  await editor.getByLabel(/^Description/).fill('Nailed to the tavern door');
  await editor.getByLabel('Body').fill('Reward for the river thief. Ask for Odile.');
  await editor.getByLabel('Font').selectOption('caveat');
  await editor.getByLabel('Background').selectOption('stone');
  await expect(editor.getByRole('article', { name: title })).toHaveClass(/lore-font-caveat.*lore-bg-stone/);
  await editor.getByRole('button', { name: 'Create lore document' }).click();
  const row = page.getByRole('list', { name: 'Lore documents' }).getByRole('listitem').filter({ hasText: title });
  await expect(row).toContainText('Not shared');
  await row.getByRole('button', { name: 'Share' }).click();
  await page.getByRole('dialog').getByLabel('Corvin Ashfall').check();
  await page.getByRole('dialog').getByRole('button', { name: 'Save sharing' }).click();
  await expect(row).toContainText('Shared with Corvin Ashfall');

  // Player: the profile menu lists it; following it opens the lore tab with the document.
  await player.reload();
  await player.getByRole('button', { name: /^Profile and notifications/ }).click();
  const log = player.getByRole('region', { name: 'Profile and notifications' });
  await expect(log).toContainText(/User ID #\d+/);
  await expect(log.getByRole('link', { name: /About & Legal/ })).toHaveCount(0); // only in the vertical menu
  await expect(log.getByRole('link', { name: 'Account settings', exact: true })).toBeVisible(); // a gear, top right
  await expect(log.getByRole('link', { name: 'Account settings', exact: true })).toHaveText('');
  await log.getByRole('button', { name: new RegExp(`^The DM shared a lore document with you: ${title}`) }).click();
  await expect(player.getByRole('article', { name: title })).toContainText('Reward for the river thief.');
  // Notification History keeps it (read now), with its date.
  await player.goto('/#/notifications');
  await expect(player.getByRole('heading', { name: 'Notification History' })).toBeVisible();
  await expect(player.getByRole('listitem').filter({ hasText: `The DM shared a lore document with you: ${title}` }).locator('time')).toBeVisible();
  await player.goto(`/#/c/1/p/${corvin.id}/notes`);

  // Player: share their notes with Brisa.
  await player.getByRole('tab', { name: 'Notes', exact: true }).click();
  await player.getByRole('button', { name: /^Share/ }).click();
  await player.getByRole('dialog').getByLabel('Brisa Tamsworth').check();
  await player.getByRole('dialog').getByRole('button', { name: 'Save sharing' }).click();
  await expect(player.getByRole('button', { name: 'Share (1)' })).toBeVisible();
  await ctx.close();

  // DM previews Brisa: Corvin's notes are under Shared notes.
  const brisa = players.find((p) => p.name.startsWith('Brisa'))!;
  await page.goto(`/#/c/1/p/${brisa.id}/notes?tab=shared`);
  await expect(page.getByRole('heading', { name: "Corvin Ashfall's notes" })).toBeVisible();

  // Clean up so the other device project starts the same.
  const docs = await apiCall<{ id: number; title: string }[]>(page, 'GET', '/api/campaigns/1/lore');
  await apiCall(page, 'DELETE', `/api/campaigns/1/lore/${docs.find((d) => d.title === title)!.id}`);
  await apiCall(page, 'PUT', `/api/campaigns/1/as-player/${corvin.id}/notes/sharing`, { player_ids: [] });
  const members = await apiCall<{ id: number; email: string }[]>(page, 'GET', '/api/campaigns/1/members');
  await apiCall(page, 'DELETE', `/api/campaigns/1/members/${members.find((m) => m.email === email)!.id}`);
});
