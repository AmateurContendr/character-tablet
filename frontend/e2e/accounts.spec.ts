import { expect, test } from '@playwright/test';
import { apiCall, DM_EMAIL, signIn } from './helpers';

test('signed-out visitors get the sign-in form, and the link signs them in', async ({ page }) => {
  await page.goto('/#/c/1/dm');
  await expect(page.getByRole('heading', { name: /Sign in to/ })).toBeVisible();
  await expect(page.getByText(/Back end/).first()).toBeVisible(); // no email server in tests
  await page.getByLabel('Email or user name').fill(DM_EMAIL);
  await page.getByRole('button', { name: 'Send me a sign-in link' }).click();
  await expect(page.getByText(/Your (sign-in|create-account) link is in the/)).toBeVisible();
  await signIn(page);
  await expect(page.getByText('You are a DM').first()).toBeVisible();
  await page.goto('/#/');
  await page.getByRole('button', { name: 'Sign out' }).filter({ visible: true }).click();
  await expect(page.getByRole('heading', { name: /Sign in to/ })).toBeVisible();
});

test('an invited player sees only their own character', async ({ page, browser }) => {
  await signIn(page);
  const players = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/players');
  const hollis = players.find((p) => p.name.startsWith('Hollis'))!;
  const email = `hollis-${test.info().project.name}@example.com`;
  await page.goto('/#/c/1/dm/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Campaign settings' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'DMs' })).toContainText('dm@example.com');
  await page.getByLabel('Email or user name').fill(email);
  await page.getByLabel('Access', { exact: true }).selectOption({ label: 'Player of Hollis Underbough' });
  await page.getByRole('button', { name: 'Give access' }).click();
  await expect(page.getByRole('list', { name: 'Players' }).getByText(email)).toBeVisible();

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  await signIn(player, email);
  await expect(player.getByText('You are a player')).toBeVisible();
  await expect(player.getByRole('button', { name: 'View as a player…' })).toHaveCount(0);
  await player.getByRole('link', { name: 'Open my character' }).click();
  await expect(player.getByRole('heading', { name: 'Hollis Underbough' })).toBeVisible();
  await expect(player.getByRole('banner').getByText('Player view', { exact: true })).toBeVisible();
  await expect(player.getByText('DM view', { exact: true })).toHaveCount(0);
  // Typing a DM address sends the player back to their own sheet.
  await player.goto('/#/c/1/dm');
  await expect(player).toHaveURL(new RegExp(`#/c/1/p/${hollis.id}/sheet`));
  await ctx.close();

  // Clean up so the other device project can run the same test.
  const members = await apiCall<{ id: number; email: string }[]>(page, 'GET', '/api/campaigns/1/members');
  await apiCall(page, 'DELETE', `/api/campaigns/1/members/${members.find((m) => m.email === email)!.id}`);
});

test('a new email creates an account with a user name, then the user name signs in', async ({ page }) => {
  const project = test.info().project.name;
  const email = `newbie-${project}@example.com`;
  const username = `Newbie_${project}`;
  await page.goto('/#/');
  await page.getByLabel('Email or user name').fill(email);
  await page.getByRole('button', { name: 'Send me a sign-in link' }).click();
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await expect(page.getByText(`No account uses ${email} yet.`)).toBeVisible();

  await signIn(page, email, username); // opens the link and chooses the user name
  await expect(page.getByText(username).filter({ visible: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).filter({ visible: true }).click();

  await page.getByLabel('Email or user name').fill(username.toLowerCase());
  await page.getByRole('button', { name: 'Send me a sign-in link' }).click();
  await expect(page.getByRole('heading', { name: /Sign in to/ })).toBeVisible();
  await expect(page.getByText(/Your sign-in link is in the/)).toBeVisible();

  await page.getByRole('button', { name: 'Use a different email or user name' }).click();
  await page.getByLabel('Email or user name').fill('nobody_called_this');
  await page.getByRole('button', { name: 'Send me a sign-in link' }).click();
  await expect(page.getByText(/No account has that user name/)).toBeVisible();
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

test('campaign menu: import a campaign, see it as current, and switch back', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/');
  // Original placeholder campaign written for this test.
  const file = {
    campaign: { name: 'E2E Lantern Town', description: 'Imported in a test.' },
    locations: [{ name: 'Lantern Square', revealed: true }],
    players: [{ name: 'Tess Wick', race: 'Human', class_key: 'srd-2024_rogue' }],
    npcs: [{ name: 'Old Fennick', location: 'Lantern Square', revealed: true }],
    items: [{ name: 'Brass Lantern', description: 'Gift to Tess from the town.' }],
  };
  await page.getByLabel('Choose campaign file').setInputFiles({
    name: 'campaign.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(page).toHaveURL(/#\/c\/\d+\/dm$/);
  const cid = Number(/#\/c\/(\d+)\/dm/.exec(page.url())![1]);
  const menu = page.getByRole('button', { name: /Campaign:/ });
  await expect(menu).toContainText('E2E Lantern Town');
  await expect(page.getByRole('banner').getByText('DM view', { exact: true })).toBeVisible();

  // On pages outside a campaign you stay "in" the last one.
  await page.goto('/#/compendium');
  await expect(menu).toContainText('E2E Lantern Town');

  await menu.click();
  await page.getByRole('link', { name: /The Gullwater Reach/ }).click();
  await expect(page).toHaveURL(/#\/c\/1\/dm$/);
  await expect(menu).not.toContainText('E2E Lantern Town');
  await apiCall(page, 'DELETE', `/api/campaigns/${cid}`);
});
