import { expect, test } from '@playwright/test';
import { apiCall, makeDm, previewPlayer, signIn } from './helpers';

// Original placeholder pack written for this test.
const PACK = { name: 'Lantern Lore', spells: [{ name: 'Moth Glow', level: 0 }] };

test('Home: upload a content pack, create a campaign on it, make a character and bring it in', async ({ page, browser }) => {
  const who = `home-${test.info().project.name}`;
  await signIn(page, `${who}@example.com`);
  await makeDm(browser, who); // only DMs can create campaigns
  await page.reload();
  const tiles = page.getByRole('list', { name: 'What would you like to do?' });
  for (const name of [/^Campaigns$/, /^Characters/, /^Library/]) await expect(tiles.getByRole('link', { name })).toBeVisible();
  // Four equal tiles in a 2x2 grid: Campaigns | Characters, Library | Content (owner, 2026-12-17).
  await page.mouse.move(0, 0); // no tile hovered (a hovered tile grows a little)
  await page.waitForTimeout(400);
  const boxes = await Promise.all(['Campaigns', 'Characters', 'Library', 'Content'].map((n) => tiles.getByRole('link', { name: n }).boundingBox()));
  const [a, b, c, d] = boxes.map((x) => x!) as [NonNullable<(typeof boxes)[0]>, NonNullable<(typeof boxes)[0]>, NonNullable<(typeof boxes)[0]>, NonNullable<(typeof boxes)[0]>];
  for (const x of [b, c, d]) { expect(Math.round(x.width)).toBe(Math.round(a.width)); expect(Math.round(x.height)).toBe(Math.round(a.height)); }
  expect(Math.round(b.y)).toBe(Math.round(a.y)); expect(b.x).toBeGreaterThan(a.x);
  expect(Math.round(c.x)).toBe(Math.round(a.x)); expect(c.y).toBeGreaterThan(a.y);
  expect(Math.round(d.y)).toBe(Math.round(c.y));
  // The hints stay hidden until a tile is hovered or focused.
  await expect(tiles.getByText('Spells, creatures, weapons')).toBeHidden();
  // No Sign out on the Home page: it was too easy to hit by accident (owner, 2026-12-19). Sign out lives in the
  // profile picture menu and Account settings.
  await expect(page.getByRole('main').getByRole('button', { name: /Sign out/ })).toHaveCount(0);

  await tiles.getByRole('link', { name: 'Content' }).click();
  await page.getByLabel('Upload content pack').setInputFiles({
    name: 'lantern.tabletpack', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(PACK)),
  });
  const pack = page.getByRole('row').filter({ hasText: 'Lantern Lore' });
  for (const action of ['Disable', 'Enable']) {
    await pack.getByRole('button').click();
    await page.getByRole('button', { name: action, exact: true }).click();
    await expect(page.getByRole('table', { name: action === 'Disable' ? 'Disabled packs' : 'Enabled packs' })).toContainText('Lantern Lore');
  }
  await page.getByRole('link', { name: 'Back to home' }).click();

  // Create campaign: installed packs are ticked.
  await tiles.getByRole('link', { name: 'Campaigns', exact: true }).click();
  await page.getByRole('link', { name: 'Create New Campaign' }).click();
  await expect(page.getByLabel(/Lantern Lore/)).toBeChecked();
  await page.getByLabel('Start an empty campaign named').fill(`${who} table`);
  await page.getByRole('button', { name: 'Create campaign' }).click();
  await expect(page).toHaveURL(/#\/c\/\d+\/dm$/);

  // Characters: a blank character built with the pack, then into the campaign as a copy.
  await page.goto('/#/characters/new');
  await page.getByLabel('Name').fill('Wick');
  await page.getByLabel(/Lantern Lore/).check();
  await page.getByRole('button', { name: 'Create character' }).click();
  await expect(page).toHaveURL(/#\/characters$/);
  const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Wick' }) });
  await expect(card).toContainText('Needs: Lantern Lore');
  const row = card.getByRole('listitem').filter({ hasText: `${who} table` });
  await expect(row).toContainText('Compatible');
  await row.getByRole('button', { name: 'Add to party' }).click();
  await expect(card.getByText('Added a copy of Wick to the party.')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Save back to my account' })).toBeVisible();
});

test('Combat stays available and Vault can be disabled and restored without losing its pages', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm/addons');
  await expect(page.getByRole('main').getByRole('heading', { name: 'Combat', exact: true })).toHaveCount(0);
  await page.goto('/#/c/1/dm/combat');
  await expect(page.getByRole('heading', { name: 'Combat', level: 1 })).toBeVisible();
  await page.goto('/#/c/1/dm/addons');
  for (const name of ['Vault']) {
    const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) });
    await card.getByRole('button', { name: 'Switch off' }).click();
    await expect(card.getByRole('button', { name: 'Switch on' })).toBeVisible();
    await page.goto('/#/c/1/dm/' + name.toLowerCase());
    await expect(page.getByText(name + ' is turned off for this view.')).toBeVisible();
    await page.getByRole('link', { name: 'Manage add-ons' }).click();
    await card.getByRole('button', { name: 'Switch on' }).click();
    await expect(card.getByRole('link', { name: 'Open' })).toBeVisible();
  }
});


test('illustrated Home, shared characters and quick rules', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm');
  const tiles = page.getByRole('list', { name: 'What would you like to do?' });
  await expect(tiles.locator('img')).toHaveCount(4);
  await expect(page.getByRole('list', { name: 'Players' })).toContainText('Hollis');
  await expect(page.getByRole('heading', { name: 'Current location' })).toBeVisible();
  await tiles.getByRole('link', { name: 'Library' }).click();
  await page.getByRole('tab', { name: 'Rules', exact: true }).click();
  const search = page.getByLabel('Search rules');
  for (const [query, title, phrase] of [
    ['running', 'Dash (running)', 'extra movement'],
    ['turn resources', 'Turn resources', 'Bonus Action'],
    ['help action', 'Help action', 'Assist an Attack Roll'],
    ['movement speed', 'Movement speed', 'Special Speeds'],
    ['initiative', 'Initiative', 'Dexterity'],
  ] as const) {
    await search.fill(query);
    const topic = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: title }) }).first();
    await topic.locator('summary').click();
    await expect(topic).toContainText(phrase);
  }
  await previewPlayer(page, 'Hollis Underbough');
  await expect(page.getByRole('heading', { level: 1, name: 'Hollis Underbough' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Home' }).click();
  await expect(page.getByRole('list', { name: 'Players' })).toContainText('Hollis Underbough (you)');
  await expect(page.getByRole('heading', { name: 'Current location' })).toBeVisible();
  await tiles.getByRole('link', { name: 'Characters' }).click();
  await expect(page.getByRole('heading', { name: 'My Characters' })).toBeVisible();
  const other = page.getByRole('region', { name: 'Other Characters' });
  await expect(other).toContainText('Brisa Tamsworth');
  await expect(other).not.toContainText('Hollis Underbough');
  await expect(other.getByText('Edit', { exact: true })).toHaveCount(0);
  await other.getByRole('button', { name: 'View Brisa Tamsworth' }).click();
  await expect(page.getByRole('dialog', { name: 'Brisa Tamsworth' })).toContainText('Shared items');
});


test('Content imports campaigns and downloads campaign files', async ({ page, browser }) => {
  const who = `content-${test.info().project.name}`;
  await signIn(page, `${who}@example.com`);
  await makeDm(browser, who);
  await page.reload();
  await apiCall(page, 'POST', '/api/campaigns', { name: 'Home Table' });
  await page.goto('/#/content-packs'); // old URL still works
  await expect(page).toHaveURL(/#\/content$/);
  await expect(page.getByRole('heading', { name: 'Content', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Other exportable campaigns' })).toContainText('Home Table');
  await page.getByLabel('Upload campaign').setInputFiles({
    name: 'new-campaign.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ campaign: { name: 'Imported Table' } })),
  });
  const imported = page.getByRole('table', { name: 'Imported campaigns' });
  await expect(imported).toContainText('Imported Table');
  const downloaded = page.waitForEvent('download');
  await imported.getByRole('button', { name: 'Export Imported Table' }).click();
  expect((await downloaded).suggestedFilename()).toBe('imported-table.tablet');
});
