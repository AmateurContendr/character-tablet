import { expect, test } from '@playwright/test';
import { openSideMenu, signIn } from './helpers';

// Create Encounter (two pages), the SRD 5.2.1 difficulty, the encounter list (filter, sort, preview, options), Play.
test('Create Encounter: players’ side, enemies from the Library, difficulty, location; then list, edit, play, delete', async ({ page }, info) => {
  const name = `Goblin raid ${info.project.name}`;
  await signIn(page);
  await page.goto('/#/c/1/dm');
  await (await openSideMenu(page)).getByRole('link', { name: 'Combat' }).click();
  await page.getByRole('link', { name: '+ Create Encounter' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Create Encounter' })).toBeVisible();

  // Page 1: the whole party starts on the players' side.
  await expect(page.getByRole('heading', { name: 'Player characters' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Hollis Underbough/ })).toBeChecked();
  await page.getByRole('button', { name: /Next: Enemy side/ }).click();

  // Page 2: search the Library and filter by type and CR.
  await page.getByLabel('Search the Library').fill('goblin');
  await page.getByLabel('Creature type').selectOption('Fey');
  await page.getByLabel('CR', { exact: true }).selectOption('1/4');
  const lib = page.getByRole('list', { name: 'Library creatures' });
  await expect(lib.getByRole('listitem')).toHaveCount(1);
  await lib.getByRole('button', { name: 'Add Goblin Warrior' }).click();
  await page.getByRole('button', { name: 'One more Goblin Warrior' }).click();
  await expect(page.getByLabel('2 Goblin Warrior')).toBeVisible();
  const diff = page.getByLabel('Encounter difficulty');
  await expect(diff).toContainText('100 XP of enemies');
  await expect(diff).toContainText(/Low|Moderate|High/);
  await expect(diff).toContainText('SRD 5.2.1');

  await expect(page.getByRole('button', { name: 'Create Encounter' })).toBeDisabled();
  await page.getByLabel('Name').fill(name);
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
  await expect(sheet.getByText('Owl-crest key')).toBeVisible();
  await expect(sheet.getByLabel('Give the loot coins to')).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).click();

  // Options › Edit: add a third goblin, save.
  await list.getByRole('button', { name: `Options for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Edit encounter' })).toBeVisible();
  await page.getByRole('button', { name: /Next: Enemy side/ }).click();
  await page.getByRole('button', { name: 'One more Goblin Warrior' }).click();
  await expect(page.getByLabel('Encounter difficulty')).toContainText('150 XP of enemies');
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
