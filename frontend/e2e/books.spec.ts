import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { zip } from './files';
import { apiCall, signIn } from './helpers';

// Every word of these books is invented.
const SHOTS = process.env.SHOTS_DIR;
const BOOK = `# The Lantern Road

## Chapter 1: The Ferry

The ferryman Oswin waits at the dock and asks two silver coins for the crossing.

> Fog rolls over the water. Somewhere ahead, a bell rings twice.

### The dock

- A coil of wet rope
- A lamp with no oil

## Chapter 2: The Mill

${'The wheel turns although the stream is dry.\n\n'.repeat(30)}
| d4 | Sound in the loft |
| --- | --- |
| 1 | Creaking boards |
| 2 | A second bell |
`;

test('my books: upload, read, search, paste rich text, and stay private', async ({ page, browser }, info) => {
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/books-${info.project.name}-${name}.png` }); };
  await signIn(page);
  for (const b of await apiCall<{ id: number }[]>(page, 'GET', '/api/books')) await apiCall(page, 'DELETE', `/api/books/${b.id}`);

  await page.goto('/#/compendium/books');
  await expect(page.getByText('No books yet.')).toBeVisible();
  await page.locator('input[type=file]').first().setInputFiles({ name: 'lantern.md', mimeType: 'text/markdown', buffer: Buffer.from(BOOK) });
  await expect(page.getByRole('heading', { level: 1, name: 'The Lantern Road' })).toBeVisible();
  await expect(page.getByText('The ferryman Oswin waits')).toBeVisible();
  await shot('read');
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations).toEqual([]);

  // A search result opens its chapter at the place it was found.
  await page.getByLabel('Search this book').fill('second bell');
  await page.getByRole('list', { name: 'Search results' }).getByRole('button').click();
  await expect(page.getByRole('heading', { level: 2, name: 'Chapter 2: The Mill' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'A second bell' })).toBeInViewport();
  await shot('found');

  // Rich text pasted from a page keeps its headings, and they split it into chapters.
  await page.getByRole('button', { name: 'Add or edit' }).click();
  await page.getByRole('button', { name: 'Paste text' }).click();
  await page.getByRole('textbox', { name: 'Text', exact: true }).evaluate((el) => {
    const data = new DataTransfer();
    data.setData('text/html', '<h2>Marsh</h2><p>Reeds and <b>mud</b>.</p><h2>Tower</h2><p>A locked door.</p>');
    data.setData('text/plain', 'Marsh Reeds and mud.');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole('textbox', { name: 'Text', exact: true })).toHaveValue(/## Marsh\n\nReeds and \*\*mud\*\*\./);
  await shot('paste');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Marsh' })).toBeVisible();
  await page.getByRole('button', { name: /^Tower/ }).last().click();
  await expect(page.getByText('A locked door.')).toBeVisible();

  // Someone else signed in on another device sees nothing, even with the address.
  const address = page.url();
  const other = await browser.newPage();
  await signIn(other, 'reader@example.com');
  await other.goto(address);
  await expect(other.getByRole('alert')).toHaveText('Unknown book');
  await other.close();

  await page.goto('/#/compendium/books');
  await expect(page.getByRole('list', { name: 'My books' })).toContainText('4 chapters');
  await shot('list');
});

test('book pack: its creature is in the Library, and a newer file replaces it', async ({ page }, info) => {
  await signIn(page);
  for (const b of await apiCall<{ id: number }[]>(page, 'GET', '/api/books')) await apiCall(page, 'DELETE', `/api/books/${b.id}`);
  const file = (chapters: string[]) => ({
    name: 'marsh.bookpack', mimeType: 'application/octet-stream',
    buffer: zip({
      'book.json': Buffer.from(JSON.stringify({ format: 'dungeon-tablet-book/1', title: 'The Glass Marsh', chapters: chapters.map((title, i) => ({ title, file: `chapters/${i}.md` })) })),
      ...Object.fromEntries(chapters.map((title, i) => [`chapters/${i}.md`, Buffer.from(`All about ${title}.`)])),
      'pack.json': Buffer.from(JSON.stringify({ name: 'x', creatures: [{ name: 'Glass Heron', type: 'Beast', challenge_rating: '1' }] })),
    }),
  });
  await page.goto('/#/compendium/books');
  await page.getByLabel('Upload a book').setInputFiles(file(['Reeds']));
  await expect(page.getByText('All about Reeds.')).toBeVisible();
  await expect(page.getByText('1 creature', { exact: false })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/books-${info.project.name}-pack.png` });

  await page.getByRole('main').getByRole('link', { name: 'Library' }).click();
  await page.getByLabel('Search creatures').fill('glass heron');
  await expect(page.getByRole('button', { name: /^Glass Heron/ }).first()).toContainText('The Glass Marsh');

  await page.goto('/#/compendium/books');
  page.once('dialog', (d) => { expect(d.message()).toContain('Replace it with this file?'); void d.accept(); });
  await page.getByLabel('Upload a book').setInputFiles(file(['Reeds', 'Ice']));
  await expect(page.getByRole('article').getByRole('button', { name: 'Ice' })).toBeVisible();
  await page.getByRole('button', { name: 'Add or edit' }).click();
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download book pack' }).click();
  expect((await saved).suggestedFilename()).toBe('the-glass-marsh.bookpack');
  for (const b of await apiCall<{ id: number }[]>(page, 'GET', '/api/books')) await apiCall(page, 'DELETE', `/api/books/${b.id}`);
});
