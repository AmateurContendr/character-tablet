import { expect, type Page } from '@playwright/test';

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
  const home = page.getByRole('heading', { name: 'All campaigns' });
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

/** A DM opens a player's view from the home page: "View as a player…", pick the player, open. */
export async function previewPlayer(page: Page, name: string, campaign = 'The Gullwater Reach') {
  await page.goto('/#/');
  const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: campaign }) });
  await card.getByRole('button', { name: 'View as a player…' }).click();
  const select = card.getByLabel('Which player’s view?');
  const value = await select.locator('option', { hasText: name }).first().getAttribute('value');
  await select.selectOption(value!);
  await card.getByRole('button', { name: 'Open player view' }).click();
}

/** Follow a sidebar link: the sidebar on desktop, the Menu drawer on phones. */
export async function openNav(page: Page, name: string) {
  const menu = page.getByRole('navigation', { name: 'Quick links' }).getByRole('button', { name: 'Menu' });
  if (await menu.isVisible()) {
    await menu.click();
    await page.getByRole('dialog').getByRole('link', { name, exact: true }).click();
  } else {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true }).click();
  }
}
