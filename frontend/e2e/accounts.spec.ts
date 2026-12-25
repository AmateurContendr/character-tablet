import { expect, test } from '@playwright/test';
import { apiCall, letCreate, DM_EMAIL, openNav, openSideMenu, signIn, signOut } from './helpers';

test('signed-out visitors get the sign-in form, and the link signs them in', async ({ page }) => {
  await page.goto('/#/c/1/dm');
  await expect(page.getByRole('heading', { name: /Sign in to/ })).toBeVisible();
  await expect(page.getByText(/Back end/).first()).toBeVisible(); // no email server in tests
  await page.getByLabel('Email or user name').fill(DM_EMAIL);
  await page.getByRole('button', { name: 'Send me a sign-in link' }).click();
  await expect(page.getByText(/Your (sign-in|create-account) link is in the/)).toBeVisible();
  await signIn(page);
  await page.getByRole('link', { name: 'Campaigns', exact: true }).click();
  await expect(page.getByText('You are the DM').first()).toBeVisible();
  await signOut(page);
  await expect(page.getByRole('heading', { name: /Sign in to/ })).toBeVisible();
});

test('an invite link signs a new player up, and they see only their own character', async ({ page, browser }) => {
  await signIn(page);
  const players = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/players');
  const hollis = players.find((p) => p.name.startsWith('Hollis'))!;
  const project = test.info().project.name;
  const email = `hollis-${project}@example.com`;
  await page.goto('/#/c/1/dm/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'The Gullwater Reach' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Players' })).toContainText('dm@example.com');
  await expect(page.getByRole('button', { name: 'Give access' })).toHaveCount(0); // invites only
  await page.getByRole('button', { name: 'Add player', exact: true }).click();
  await page.getByLabel('Character').selectOption({ label: 'Hollis Underbough' });
  await page.getByLabel('Email address (optional)').fill(email);
  await page.getByRole('button', { name: 'Email the link' }).click();
  await expect(page.getByText(`the email to ${email} is in the Back end window`)).toBeVisible();
  const link = await page.getByLabel('Invite link').inputValue();
  expect(link).toContain('/api/join/'); // the join page forwards to #/invite/ (no Cloudflare gate here)
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Open invites' })).toContainText(`Link emailed to ${email}`);

  const ctx = await browser.newContext();
  const player = await ctx.newPage();
  await player.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await expect(player.getByText('invited you to join')).toContainText('as the player of Hollis Underbough');
  await player.getByLabel('Email or user name').fill(email);
  await player.getByRole('button', { name: 'Send me a sign-in link' }).click();
  await expect(player.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  // Open the sign-in link (the test back end hands it out instead of emailing it): it comes back to the invite.
  const signInLink = await player.evaluate(async (address) => {
    const r = await fetch('/api/auth/request-link', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Character-Tablet': '1' },
      body: JSON.stringify({ identifier: address }),
    });
    return (await r.json()).link as string;
  }, email);
  await player.goto(signInLink);
  await player.getByLabel('User name').fill(`hollis_${project}`);
  await player.getByRole('button', { name: 'Create account' }).click();
  await player.getByRole('button', { name: 'Join The Gullwater Reach' }).click();
  await expect(player).toHaveURL(new RegExp(`#/c/1/p/${hollis.id}/sheet`));
  await expect(player.getByRole('heading', { name: 'Hollis Underbough' })).toBeVisible();
  await expect(player.getByRole('banner').getByText('Player view', { exact: true })).toBeVisible();
  await expect(player.getByText('DM view', { exact: true })).toHaveCount(0);
  // Typing a DM address sends the player back to their own sheet.
  await player.goto('/#/c/1/dm');
  await expect(player).toHaveURL(new RegExp(`#/c/1/p/${hollis.id}/sheet`));
  // The link worked once.
  await player.goto(link.replace(/^https?:\/\/[^/]+/, ''));
  await expect(player.getByText(/expired, was already used, or was cancelled/)).toBeVisible();
  await ctx.close();

  await page.reload();
  await expect(page.getByRole('list', { name: 'Players' }).getByText(email)).toBeVisible();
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
  await page.goto('/#/account');
  await expect(page.getByText(username).filter({ visible: true }).first()).toBeVisible();
  await signOut(page);

  await page.getByLabel('Email or user name').fill(username.toLowerCase());
  await page.getByRole('button', { name: 'Send me a sign-in link' }).click();
  await expect(page.getByRole('heading', { name: /Sign in to/ })).toBeVisible();
  await expect(page.getByText(/Your sign-in link is in the/)).toBeVisible();

  await page.getByRole('button', { name: 'Use a different email or user name' }).click();
  await page.getByLabel('Email or user name').fill('nobody_called_this');
  await page.getByRole('button', { name: 'Send me a sign-in link' }).click();
  await expect(page.getByText(/No account has that user name/)).toBeVisible();
});

test('account settings: change email by confirming a link, and recover a campaign with a DM recovery key', async ({ page, browser }) => {
  const project = test.info().project.name;
  // The DM makes a recovery key for the sample campaign.
  await signIn(page);
  await page.goto('/#/account');
  await page.locator('#key-campaign').selectOption('1');
  page.once('dialog', (d) => void d.accept()); // "Make a new key?" when one already exists
  await page.getByRole('button', { name: /Make (a recovery key|a new key)/ }).click();
  const key = (await page.getByLabel('Recovery key', { exact: true }).textContent())!.trim();
  expect(key).toMatch(/^[0-9A-F]{4}(-[0-9A-F]{4}){5}$/);

  // Someone locked out signs in with a new account, changes its email, then uses the key.
  const ctx = await browser.newContext();
  const p2 = await ctx.newPage();
  const username = `Rescued_${project}`;
  await signIn(p2, `locked-${project}@example.com`, username);
  await letCreate(browser, username); // the key doesn't get around the Admin
  await p2.goto('/#/account');
  await p2.getByLabel('New email address').fill(`fresh-${project}@example.com`);
  await p2.getByRole('button', { name: 'Change email' }).click();
  await expect(p2.getByText(/confirmation link for/)).toBeVisible();
  const link = await p2.evaluate(async (email) => {
    const r = await fetch('/api/auth/change-email', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Character-Tablet': '1' }, body: JSON.stringify({ email }),
    });
    return (await r.json()).link as string;
  }, `fresh-${project}@example.com`);
  await p2.goto(link);
  await expect(p2.getByText(`Done: your account now uses fresh-${project}@example.com.`)).toBeVisible();

  await p2.getByLabel('DM recovery key').fill(key.toLowerCase());
  await p2.getByRole('button', { name: 'Recover campaign' }).click();
  await expect(p2).toHaveURL(/#\/c\/1\/dm$/);
  await expect(p2.getByRole('banner').getByText('DM view', { exact: true })).toBeVisible();

  // The rescued account is the campaign's DM now. Hand it back so the other tests can use it.
  const back = await apiCall<{ key: string }>(p2, 'POST', '/api/campaigns/1/recovery-key');
  await apiCall(page, 'POST', '/api/auth/recover-campaign', { key: back.key });
  await ctx.close();
  const members = await apiCall<{ id: number; username: string | null }[]>(page, 'GET', '/api/campaigns/1/members');
  await apiCall(page, 'DELETE', `/api/campaigns/1/members/${members.find((m) => m.username === username)!.id}`);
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
  await expect(page.getByText(/Versatile \(1d10\)\./).first()).toBeVisible();
});

test('compendium: filter creatures and read a stat block', async ({ page }) => {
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
  await expect(page.getByRole('button', { name: /as NPC$/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Copy as homebrew' })).toHaveCount(0);
});

test('compendium: filter potions by rarity, then look up a condition', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/compendium/potions');
  await page.getByLabel('Rarity').selectOption('Very Rare');
  await expect(page.getByRole('button', { name: /^Potion of Climbing/ })).toHaveCount(0);
  await page.getByRole('button', { name: /^Potion of Flying/ }).click();
  await expect(page.getByText('Fly Speed equal to your Speed', { exact: false })).toBeVisible();

  await page.goto('/#/compendium/conditions'); // not a Library tab any more, but still opens
  await page.getByLabel('Search conditions').fill('blind');
  await page.getByRole('button', { name: 'Blinded', exact: true }).click();
  await expect(page.getByText('While you have the Blinded condition', { exact: false })).toBeVisible();
});

test('compendium items: mundane, wondrous and other magic items', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/compendium/items');
  const kinds = page.getByRole('group', { name: 'Kind of item' });
  const list = page.getByRole('table', { name: 'Items' });
  await kinds.getByRole('button', { name: 'Wondrous' }).click();
  await page.getByLabel('Search items').fill('amulet of health');
  await list.getByRole('button', { name: /^Amulet of Health/ }).click();
  await expect(list.getByText('Wondrous item', { exact: true })).toBeVisible();
  await kinds.getByRole('button', { name: 'Mundane' }).click();
  await expect(list.getByRole('button', { name: /^Amulet of Health/ })).toHaveCount(0);
  await expect(page.getByLabel('Rarity')).toHaveCount(0);
  await page.getByLabel('Search items').fill('rope');
  await expect(list.getByRole('button', { name: /^Rope/ }).first()).toBeVisible();
  await kinds.getByRole('button', { name: 'Other magic item' }).click();
  await page.getByLabel('Search items').fill('');
  await page.getByLabel('Category').selectOption('Ring');
  await expect(list.getByRole('button', { name: /^Ring of/ }).first()).toBeVisible();
});

test('compendium bookmarks show up in the Bookmarks tab of Notes', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/compendium/spells');
  await page.getByLabel('Search spells').fill('fireball');
  const star = page.getByRole('button', { name: 'Bookmark Fireball', exact: true });
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/#/compendium/conditions'); // not a Library tab any more, but still opens
  await page.getByLabel('Search conditions').fill('blind');
  await page.getByRole('button', { name: 'Bookmark Blinded', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Bookmark Blinded', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.goto('/#/c/1/dm/notes');
  await openNav(page, 'Library bookmarks');
  await expect(page.getByRole('list', { name: 'Bookmarked conditions' }).getByRole('button', { name: 'Blinded', exact: true })).toBeVisible();
  await page.getByRole('list', { name: 'Bookmarked spells' }).getByRole('button', { name: 'Fireball', exact: true }).click();
  await expect(page.getByText('a ball of bat guano and sulfur', { exact: false })).toBeVisible();

  // Un-bookmark both, so the other device project starts clean.
  await page.getByRole('button', { name: 'Bookmark Fireball', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Bookmarked spells' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Bookmark Blinded', exact: true }).click();
  await expect(page.getByText('Nothing bookmarked yet.', { exact: false })).toBeVisible();
});

test('account settings: dark mode and color themes', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/account');
  const html = page.locator('html');
  await page.getByRole('switch', { name: 'Dark mode' }).check();
  await expect(html).toHaveAttribute('data-mode', 'dark');
  await page.getByRole('radio', { name: 'Forest' }).check();
  await expect(html).toHaveAttribute('data-palette', 'forest');
  await page.reload();
  await expect(html).toHaveAttribute('data-mode', 'dark');
  await expect(html).toHaveAttribute('data-palette', 'forest');
  await page.getByRole('switch', { name: 'Dark mode' }).uncheck();
  await page.getByRole('radio', { name: 'Parchment' }).check();
  await expect(html).toHaveAttribute('data-mode', 'light');
});

test('DM notes: the Player notes tab shows every player', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm/notes');
  await openNav(page, 'Player notes');
  await expect(page.getByRole('heading', { name: 'Hollis Underbough' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Brisa Tamsworth' })).toBeVisible();
});

test('top bar: the current campaign opens its Campaign page, and View All Campaigns lists every campaign', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/');
  await page.getByRole('link', { name: 'Campaigns', exact: true }).click();
  await page.getByRole('link', { name: 'Create New Campaign' }).click();
  // Original placeholder campaign written for this test.
  const file = {
    campaign: { name: 'E2E Lantern Town', description: 'Imported in a test.' },
    locations: [{ name: 'Lantern Square', revealed: true }],
    players: [{ name: 'Tess Wick', race: 'Human', class_key: 'srd-2024_rogue' }],
    npcs: [{ name: 'Old Fennick', location: 'Lantern Square', revealed: true }],
    items: [{ name: 'Brass Lantern', description: 'Gift to Tess from the town.' }],
  };
  await page.getByLabel('Import a campaign').setInputFiles({
    name: 'campaign.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(page).toHaveURL(/#\/c\/\d+\/dm$/);
  const cid = Number(/#\/c\/(\d+)\/dm/.exec(page.url())![1]);
  await expect(page.getByRole('banner').getByText('DM view', { exact: true })).toBeVisible();

  // On pages outside a campaign you stay "in" the last one; its name opens the Campaign page.
  await page.goto('/#/compendium');
  await page.getByRole('banner').getByRole('link', { name: /E2E Lantern Town/ }).click();
  await expect(page).toHaveURL(new RegExp(`#/c/${cid}/dm/settings$`));
  await expect(page.getByRole('heading', { level: 1, name: 'E2E Lantern Town' })).toBeVisible();

  await expect(page.getByRole('heading', { name: 'DM recovery key' })).toHaveCount(0);
  await page.goto('/#/campaigns');
  const active = page.locator('li[aria-current="true"]');
  await expect(active).toContainText('E2E Lantern Town');
  const other = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'The Gullwater Reach' }) });
  await other.getByRole('button', { name: 'Set Active' }).click();
  await expect(active).toContainText('The Gullwater Reach');
  await page.reload();
  await expect(active).toContainText('The Gullwater Reach');
  await active.getByRole('link', { name: 'Manage' }).click();

  // The Campaign page's View All Campaigns lists every campaign in a table.
  await page.getByRole('link', { name: 'View All Campaigns' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'All Campaigns' })).toBeVisible();
  const table = page.getByRole('table', { name: 'Your campaigns' });
  await expect(table.getByRole('columnheader')).toHaveText(['Title', 'Your role', 'Players (incl. DMs)', 'Last updated']);
  await expect(table.getByRole('row').filter({ hasText: 'E2E Lantern Town' })).toContainText('DM');
  await table.getByRole('link', { name: 'The Gullwater Reach' }).click();
  await expect(page).toHaveURL(/#\/c\/1\/dm$/);
  const menu = await openSideMenu(page);
  await expect(menu).not.toContainText('E2E Lantern Town');
  await apiCall(page, 'DELETE', `/api/campaigns/${cid}`, { name: file.campaign.name });
  const pending = await apiCall<{ id: number; token: string }[]>(page, 'GET', '/api/pending-campaigns');
  const token = pending.find(c => c.id === cid)!.token;
  await apiCall(page, 'DELETE', `/api/campaigns/${cid}/pending/${token}`);
});

test('the sign-in page has About & Legal in its bottom-right corner', async ({ page }) => {
  await page.goto('/#/');
  await expect(page.getByRole('heading', { name: /Sign in to/ })).toBeVisible();
  const link = page.getByRole('link', { name: 'About & Legal' });
  await expect(link).toBeVisible();
  const box = (await link.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x + box.width).toBeGreaterThan(view.width - 40);
  expect(box.y + box.height).toBeGreaterThan(view.height - 40);
  await link.click();
  await expect(page).toHaveURL(/#\/about$/);
});

test('Delete my account signs out, keeps the account 10 days, and signing in again keeps it', async ({ page }) => {
  const email = `typo-${test.info().project.name}@exampel.com`;
  const name = `typo-${test.info().project.name}`;
  await signIn(page, email, name);
  await page.goto('/#/account');
  await page.getByRole('button', { name: 'Delete my account…' }).click();
  await expect(page.getByText(/No campaign is deleted/)).toBeVisible();
  const go = page.getByRole('button', { name: 'Delete my account', exact: true });
  await expect(go).toBeDisabled();
  await page.getByLabel(/Type your user name/).fill(name);
  await go.click();
  await expect(page.getByRole('heading', { name: /Sign in to/ })).toBeVisible();
  await expect(page.getByText(/will be deleted on/)).toBeVisible();
  // Signing in during the 10 days brings the account back.
  const link = await page.evaluate(async (address) => {
    const r = await fetch('/api/auth/request-link', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Character-Tablet': '1' }, body: JSON.stringify({ identifier: address }),
    });
    return (await r.json()).link as string;
  }, email);
  await page.goto(link);
  await expect(page.getByText('Welcome back: your account is no longer being deleted.')).toBeVisible();
});

test('compendium: sort creatures by type, grouped under a heading per type', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/compendium/creatures');
  await page.getByLabel('Sort by').selectOption('type');
  const table = page.getByRole('table', { name: 'Creatures' });
  const groups = table.getByRole('rowheader').filter({ hasText: /\(\d+\)$/ });
  await expect(groups.first()).toHaveText(/^Aberration \(\d+\)$/);
  await expect(table.getByRole('rowheader', { name: /^Humanoid \(\d+\)$/ })).toBeVisible();
  await page.getByLabel('Sort by').selectOption('-type');
  await expect(groups.first()).toHaveText(/^Undead \(\d+\)$/);
});

test('creature portraits sit to the right of the stats without a frame', async ({ page }) => {
  await signIn(page);
  await page.route('**/api/compendium/creatures/*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), portrait: '/test-portrait.svg' } });
  });
  await page.route('**/test-portrait.svg', route => route.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"/>',
  }));
  await page.goto('/#/compendium/creatures');
  await page.getByRole('button', { name: /^Allosaurus/ }).click();
  const block = page.getByRole('article', { name: 'Allosaurus stat block' });
  const image = block.getByRole('img');
  await expect(image).toHaveJSProperty('naturalWidth', 600);
  await expect(image).toHaveCSS('border-top-width', '0px');
  const picture = (await image.boundingBox())!;
  const ac = (await block.getByText('AC', { exact: true }).boundingBox())!;
  expect(picture.x).toBeGreaterThan(ac.x + ac.width);
  expect(picture.y).toBeLessThanOrEqual(ac.y);
  expect(picture.y + picture.height).toBeGreaterThan(ac.y);
  expect(await block.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('remember me: unticked signs in with a cookie that ends with the browser', async ({ browser }) => {
  for (const remember of [true, false]) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto('/');
    await page.getByLabel('Email or user name').fill('dm@example.com');
    const box = page.getByRole('checkbox', { name: 'Remember me' });
    await expect(box).toBeChecked();
    if (!remember) await box.uncheck();
    const answer = page.waitForResponse('**/api/auth/request-link');
    await page.getByRole('button', { name: 'Send me a sign-in link' }).click();
    await page.goto((await (await answer).json()).link as string);
    await expect(page.getByRole('heading', { level: 1, name: 'Home', exact: true })).toBeVisible();
    const cookie = (await ctx.cookies()).find((c) => c.name === 'ct_session')!;
    expect(cookie.expires > 0).toBe(remember); // -1: a session cookie
    await ctx.close();
  }
});
