import { expect, test } from '@playwright/test';
import { openSideMenu, signIn } from './helpers';

// Create Encounter (T chart of sides, noncombatants, XP counter), the SRD 5.2.1 difficulty, the encounter list (filter, sort, preview, options), Play.
test('Create Encounter: players’ side, enemies from the Library, difficulty, location; then list, edit, play, delete', async ({ page }, info) => {
  const name = `Goblin raid ${info.project.name}`;
  await signIn(page);
  await page.goto('/#/c/1/dm');
  await (await openSideMenu(page)).getByRole('link', { name: 'Combat' }).click();
  await page.getByRole('link', { name: '+ Create Encounter' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Create Encounter' })).toBeVisible();

  // The whole party starts on the party side of the T chart, each with their level under the name.
  const party = page.getByRole('list', { name: 'Party side' });
  await expect(party.getByRole('button', { name: /^Hollis Underbough, Level \d+$/ })).toBeVisible();

  // Creature search on the left: search, filter by type and CR, then put it on the enemy side.
  await page.getByLabel('Search the Library').fill('goblin');
  await page.getByLabel('Creature type').selectOption('Fey');
  await page.getByLabel('CR', { exact: true }).selectOption('1/4');
  const lib = page.getByRole('list', { name: 'Library creatures' });
  await expect(lib.getByRole('listitem')).toHaveCount(1);
  await lib.getByRole('button', { name: 'Add Goblin Warrior' }).click();
  let opts = page.getByRole('dialog', { name: 'Goblin Warrior' });
  await opts.getByRole('button', { name: 'Add to enemy side' }).click();
  const enemies = page.getByRole('list', { name: 'Enemy side' });
  await enemies.getByRole('button', { name: 'Goblin Warrior, 50 XP' }).click();
  opts = page.getByRole('dialog', { name: 'Goblin Warrior' });
  await opts.getByRole('button', { name: 'One more Goblin Warrior' }).click();
  await expect(opts.getByLabel('2 Goblin Warrior')).toBeVisible();
  await opts.getByRole('button', { name: 'Close' }).click();
  await expect(enemies.getByRole('button', { name: 'Goblin Warrior ×2, 50 XP each' })).toBeVisible();
  await expect(page.getByLabel('Total enemy XP')).toHaveText('100 XP');
  const diff = page.getByLabel('Encounter difficulty');
  await expect(diff).toContainText(/Low|Moderate|High/);
  await expect(diff).toContainText('SRD 5.2.1');

  // Click a creature for its options: Hollis waits it out as a noncombatant (no XP, not in the budget).
  await party.getByRole('button', { name: /^Hollis Underbough/ }).click();
  await page.getByRole('dialog', { name: 'Hollis Underbough' }).getByRole('button', { name: 'Move to noncombatants' }).click();
  await expect(page.getByRole('list', { name: 'Noncombatants' })).toContainText('Hollis Underbough');
  await expect(page.getByLabel('Total enemy XP')).toHaveText('100 XP');

  await expect(page.getByRole('button', { name: 'Create Encounter' })).toBeDisabled();
  await page.getByLabel('Encounter name').fill(name);
  await page.getByLabel('Location (optional)').selectOption({ label: 'Fernbridge' });
  // Optional loot: a Library item, one of the DM's own, and coins.
  await page.getByText('Loot (optional)').click();
  await page.getByLabel('Add an item from the Library').fill('rope');
  await page.getByRole('list', { name: 'Library items' }).getByRole('button', { name: '+ Rope', exact: true }).click();
  await page.getByLabel('Add your own item').fill('Owl-crest key');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('gp', { exact: true }).fill('12');
  await expect(page.getByRole('list', { name: 'Loot to add' })).toContainText('Owl-crest key');
  await page.getByRole('button', { name: 'Create Encounter' }).click();

  // The encounter list: filter by location and sort.
  await expect(page.getByRole('heading', { level: 1, name: 'Combat' })).toBeVisible();
  const list = page.getByRole('list', { name: 'Encounters' });
  await expect(list.getByRole('button', { name: `Preview ${name}` })).toBeVisible();
  await page.getByLabel('Location', { exact: true }).selectOption({ label: 'The Hollow Well' });
  await expect(list.getByRole('button', { name: `Preview ${name}` })).toHaveCount(0);
  await page.getByLabel('Location', { exact: true }).selectOption({ label: 'Fernbridge' });
  await expect(list.getByRole('button', { name: `Preview ${name}` })).toBeVisible();
  await page.getByLabel('Sort by').selectOption('name');

  // Preview.
  await list.getByRole('button', { name: `Preview ${name}` }).click();
  const sheet = page.getByRole('dialog', { name });
  await expect(sheet.getByRole('list', { name: 'Enemy side' })).toContainText('2 × Goblin Warrior');
  await expect(sheet.getByRole('list', { name: 'Noncombatants' })).toContainText('Hollis Underbough');
  await expect(sheet.getByText('Owl-crest key')).toBeVisible();
  await expect(sheet.getByLabel('Give the loot coins to')).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).click();

  // Options › Edit: add a third goblin, save.
  await list.getByRole('button', { name: `Options for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Edit encounter' })).toBeVisible();
  await page.getByRole('list', { name: 'Enemy side' }).getByRole('button', { name: /^Goblin Warrior ×2/ }).click();
  await page.getByRole('dialog', { name: 'Goblin Warrior' }).getByRole('button', { name: 'One more Goblin Warrior' }).click();
  await page.getByRole('dialog', { name: 'Goblin Warrior' }).getByRole('button', { name: 'Close' }).click();
  await expect(page.getByLabel('Total enemy XP')).toHaveText('150 XP');
  await page.getByRole('button', { name: 'Save encounter' }).click();
  await expect(list.getByRole('button', { name: `Preview ${name}` })).toBeVisible();

  // Encounters are also in the Vault.
  await page.goto('/#/c/1/dm/vault/encounters');
  await expect(page.getByRole('heading', { level: 1, name: 'Encounters' })).toBeVisible();
  await page.getByRole('list', { name: 'Encounters' }).getByRole('button', { name: `Play ${name}` }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Combat' })).toBeVisible();

  // Play: the goblins join as NPCs and the encounter becomes the current one.
  await expect(page.getByRole('heading', { level: 3, name })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Initiative order' })).toContainText('Goblin Warrior');

  // Options › Delete asks first.
  await list.getByRole('button', { name: `Options for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const confirm = page.getByRole('dialog', { name: 'Are you sure?' });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(list.getByRole('button', { name: `Preview ${name}` })).toHaveCount(0);
});
