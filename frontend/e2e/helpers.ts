import { expect, type Page } from '@playwright/test';
import { zip } from './files';

export const DM_EMAIL = 'dm@example.com';

/** Ask for a sign-in link (the test back end returns it) and open it, like clicking the emailed link. */
export async function signIn(page: Page, email = DM_EMAIL, username?: string) {
  await page.goto('/#/about');
  const link = await page.evaluate(async (address) => {
    const r = await fetch('/api/auth/request-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Character-Tablet': '1' },
      body: JSON.stringify({ identifier: address }),
    });
    return (await r.json()).link as string;
  }, email);
  expect(link).toContain('#/auth/verify?token=');
  await page.goto(link);
  // A first sign-in finishes creating the account by choosing a user name.
  const home = page.getByRole('heading', { level: 1, name: 'Home', exact: true });
  const pick = page.getByRole('heading', { name: 'Choose your user name' });
  await expect(home.or(pick)).toBeVisible();
  if (await pick.isVisible()) {
    await page.getByLabel('User name').fill(username ?? email.split('@')[0]!.replace(/[^A-Za-z0-9_.-]/g, '-'));
    await page.getByRole('button', { name: 'Create account' }).click();
  }
  await expect(home).toBeVisible();
}

/** Call the API from the signed-in page (same cookies). */
export async function apiCall<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  return page.evaluate(async ({ method, path, body }) => {
    const r = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Character-Tablet': '1' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
    return r.status === 204 ? null : r.json();
  }, { method, path, body }) as Promise<T>;
}

/** A DM scries a player from Campaigns: "Scrying…", pick the player, Scry. */
export async function previewPlayer(page: Page, name: string, campaign = 'The Gullwater Reach') {
  await page.goto('/#/campaigns');
  const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: campaign }) });
  await card.getByRole('button', { name: 'Scrying…' }).click();
  const select = card.getByLabel('Which player’s view?');
  const value = await select.locator('option', { hasText: name }).first().getAttribute('value');
  await select.selectOption(value!);
  await card.getByRole('button', { name: 'Scry' }).click();
}

/** End Scrying from the Scrying page (the only place it stops, apart from opening another campaign). */
export async function stopScrying(page: Page, cid = 1) {
  await page.goto(`/#/c/${cid}/dm/scrying`);
  await page.getByRole('button', { name: 'Stop scrying' }).click();
  await expect(page.getByRole('banner').getByText('DM view', { exact: true })).toBeVisible();
}

/** Follow a sidebar link: the sidebar on desktop, the Menu drawer on phones. */
/** Pages that live inside a top-menu section, as tabs under it. */
const PARENT: Record<string, string> = {
  NPCs: 'Location', 'Points of interest': 'Location', Map: 'Location', 'Party inventory': 'Party',
  'Lore documents': 'Vault', 'Player notes': 'Journal', 'Library bookmarks': 'Journal', 'DM notes': 'Journal',
  'Character sheet': 'Character', 'All items': 'Character', 'Shared items': 'Character', 'Personal items': 'Character',
};

const SIDE_MENU_SECTIONS = new Set(['Vault']);

/** Go to a section in the top menu, or to a page inside one (opening its section first when needed). Pass the section
 * when the page's name is in more than one (DM view: Vault › NPCs and Location › NPCs). */
export async function openNav(page: Page, name: string, parentSection?: string) {
  const top = page.getByRole('navigation', { name: 'Sections' });
  const parent = parentSection ?? PARENT[name];
  if (!parent) {
    await top.getByRole('link', { name, exact: true }).click();
    return;
  }
  const sub = page.getByRole('navigation', { name: `${parent} pages` });
  if (!(await sub.isVisible())) {
    // Some sections (the DM's Vault) are opened from the vertical menu instead of the top menu.
    if (SIDE_MENU_SECTIONS.has(parent)) await (await openSideMenu(page)).getByRole('link', { name: parent, exact: true }).click();
    else await top.getByRole('link', { name: parent, exact: true }).click();
  }
  await sub.getByRole('link', { name, exact: true }).click();
}

/** Sign out from Account settings. */
export async function signOut(page: Page) {
  await page.goto('/#/account');
  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
}

/** The vertical menu: the side menu on desktop, the Menu sheet on phones. Returns where its links are. */
export async function openSideMenu(page: Page) {
  const menuButton = page.getByRole('banner').getByRole('button', { name: 'Menu' });
  if (await menuButton.isVisible()) {
    await menuButton.click();
    return page.getByRole('dialog', { name: 'Menu' });
  }
  return page.getByRole('complementary', { name: 'Account' });
}

/** The one Import (Account settings › Import & export): bring in a .tablet, .tabletpack or .tabletbackup file. */
export async function importFile(page: Page, name: string, buffer: Buffer) {
  await page.goto('/#/account');
  await page.getByLabel('Import a file').setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
  await expect(page.getByRole('status').filter({ hasText: /^(Added|Imported|Restored)/ })).toBeVisible();
}

/** A .tabletpack (pack.json plus files) made in the test from original placeholder content. */
export function tabletpack(pack: Record<string, unknown>, files: Record<string, Buffer> = {}): Buffer {
  return zip({ 'pack.json': Buffer.from(JSON.stringify(pack)), ...files });
}
