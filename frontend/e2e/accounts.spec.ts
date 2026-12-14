import { expect, test } from '@playwright/test';
import { apiCall, DM_EMAIL, signIn } from './helpers';

test('signed-out visitors get the sign-in form, and the link signs them in', async ({ page }) => {
  await page.goto('/#/c/1/dm');
  await expect(page.getByRole('heading', { name: /Sign in to/ })).toBeVisible();
  await expect(page.getByText(/Back end/).first()).toBeVisible(); // no email server in tests
  await page.getByLabel('Email address').fill(DM_EMAIL);
  await page.getByRole('button', { name: 'Send me a sign-in link' }).click();
  await expect(page.getByText(/Your sign-in link is in the/)).toBeVisible();
  await signIn(page);
  await expect(page.getByText('You are the DM').first()).toBeVisible();
  await page.goto('/#/');
  await page.getByRole('button', { name: 'Sign out' }).filter({ visible: true }).click();
  await expect(page.getByRole('heading', { name: /Sign in to/ })).toBeVisible();
});

test('an invited player sees only their own character', async ({ page, browser }) => {
  await signIn(page);
  const players = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/players');
  const hollis = players.find((p) => p.name.startsWith('Hollis'))!;
  const email = `hollis-${test.info().project.name}@example.com`;
  await page.goto('/#/c/1/dm');
  await page.getByRole('tab', { name: 'Players & access' }).click();
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Access', { exact: true }).selectOption({ label: 'Player of Hollis Underbough' });
  await page.getByRole('button', { name: 'Give access' }).click();
  await expect(page.getByText(email)).toBeVisible();

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  await signIn(player, email);
  await expect(player.getByText('You are a player')).toBeVisible();
  await player.getByRole('link', { name: 'Open my character' }).click();
  await expect(player.getByRole('heading', { name: 'Hollis Underbough' })).toBeVisible();
  await expect(player.getByText(/Playing as/)).toBeVisible();
  await expect(player.getByLabel('Viewing as')).toHaveCount(0);
  // Typing a DM address sends the player back to their own sheet.
  await player.goto('/#/c/1/dm');
  await expect(player).toHaveURL(new RegExp(`#/c/1/p/${hollis.id}/sheet`));
  await ctx.close();

  // Clean up so the other device project can run the same test.
  const members = await apiCall<{ id: number; email: string }[]>(page, 'GET', '/api/campaigns/1/members');
  await apiCall(page, 'DELETE', `/api/campaigns/1/members/${members.find((m) => m.email === email)!.id}`);
});

test('compendium: search spells and weapons and read the details', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/compendium/spells');
  await page.getByLabel('Search spells').fill('fireball');
  await page.getByRole('button', { name: /^Fireball/ }).click();
  await expect(page.getByText('a ball of bat guano and sulfur', { exact: false })).toBeVisible();
  await page.getByLabel('Search spells').fill('');
  await page.getByLabel('Level').selectOption({ label: 'Cantrip' });
  await expect(page.getByRole('button', { name: /^Fire Bolt/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Fireball/ })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Weapons' }).click();
  await page.getByLabel('Mastery').selectOption('Sap');
  await page.getByRole('button', { name: /^Longsword/ }).click();
  await expect(page.getByText('Mastery: Sap.')).toBeVisible();
  await expect(page.getByText(/Versatile \(1d10\)/).first()).toBeVisible();
});

test('compendium: filter creatures, read a stat block and add it to a campaign', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/compendium/creatures');
  await page.getByLabel('Type').selectOption('Dragon');
  await page.getByLabel('CR from').selectOption('17');
  await page.getByLabel('CR to').selectOption('17');
  await page.getByRole('button', { name: /^Adult Red Dragon/ }).click();
  const sb = page.getByRole('article', { name: 'Adult Red Dragon stat block' });
  await expect(sb.getByRole('heading', { name: 'Legendary Actions' })).toBeVisible();
  await expect(sb.getByText(/Fire Breath \(Recharge 5–6\)/)).toBeVisible();
  await expect(sb.getByText(/Passive Perception 23/)).toBeVisible();
  await page.getByRole('button', { name: /as NPC$/ }).click();
  await expect(page.getByText(/Added Adult Red Dragon to .* as an NPC\./)).toBeVisible();

  // Clean up so the other device project starts from the same campaign.
  const npcs = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/npcs?q=Adult Red Dragon');
  for (const n of npcs) await apiCall(page, 'DELETE', `/api/creatures/${n.id}`);
});

test('compendium: filter potions by rarity, then look up a condition', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/compendium/potions');
  await page.getByLabel('Rarity').selectOption('Very Rare');
  await expect(page.getByRole('button', { name: /^Potion of Climbing/ })).toHaveCount(0);
  await page.getByRole('button', { name: /^Potion of Flying/ }).click();
  await expect(page.getByText('Fly Speed equal to your Speed', { exact: false })).toBeVisible();

  await page.getByRole('tab', { name: 'Conditions' }).click();
  await page.getByLabel('Search conditions').fill('blind');
  await page.getByRole('button', { name: 'Blinded' }).click();
  await expect(page.getByText('While you have the Blinded condition', { exact: false })).toBeVisible();
});
