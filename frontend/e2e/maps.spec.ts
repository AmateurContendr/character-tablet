import { expect, test } from '@playwright/test';
import { deflateSync } from 'node:zlib';
import { apiCall, signIn } from './helpers';

/** An original generated picture (plain green field with a road), so no real map is ever used in tests. */
function png(w: number, h: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = [];
  for (let y = 0; y < h; y++) { const r = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) r.set(Math.abs(y - h / 2) < 3 ? [140, 100, 60] : [90, 160, 80], 1 + x * 3); rows.push(r); }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

test('DM map: pins by type, add a pin, hide labels, add a private map from a picture', async ({ page }, info) => {
  // Both projects share one test database, so each adds its own pin in its own spot.
  const label = `Mossy Stone ${info.project.name}`;
  const spot = info.project.name === 'phone' ? [0.3, 0.75] : [0.62, 0.82];
  await signIn(page);
  await page.goto('/#/c/1/dm/map');
  const map = page.getByRole('application', { name: /Map: The Gullwater Reach/ });
  await expect(map).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fernbridge (Civic)' })).toBeVisible();

  await page.getByRole('button', { name: 'Hide labels' }).click();
  await expect(map.getByText('Fernbridge', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show labels' }).click();

  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Fit the whole map' }).click();
  await page.getByRole('button', { name: 'Add a pin' }).click();
  const picture = map.getByRole('img', { name: /Map: The Gullwater Reach/ });
  await picture.scrollIntoViewIfNeeded();
  const box = (await picture.boundingBox())!;
  await page.mouse.click(box.x + box.width * spot[0]!, box.y + box.height * spot[1]!);
  const form = page.getByRole('form', { name: 'New pin' });
  await form.getByLabel('Label').fill(label);
  await form.getByLabel(/Type/).selectOption('shrine');
  await form.getByRole('button', { name: 'Add pin' }).click();
  const panel = page.getByRole('complementary', { name: `Pin: ${label}` });
  await expect(panel).toContainText('Shrine');
  await panel.getByLabel('Players can see this pin').click();
  await expect(panel.getByLabel('Players can see this pin')).not.toBeChecked();
  await expect(page.getByRole('button', { name: `${label} (Shrine), hidden from players` })).toBeVisible();

  await page.getByRole('button', { name: 'Add map' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('tab', { name: 'Picture', exact: true }).click();
  await sheet.getByLabel('Picture file').setInputFiles({ name: 'Bramblewood.png', mimeType: 'image/png', buffer: png(300, 200) });
  await sheet.getByRole('button', { name: 'Add map' }).click();
  await expect(page.getByRole('application', { name: /Map: Bramblewood/ })).toBeVisible();
  await expect(page.getByLabel('Players can see this map')).not.toBeChecked();

  const players = await apiCall<{ id: number }[]>(page, 'GET', '/api/campaigns/1/players');
  const seen = await apiCall<{ name: string }[]>(page, 'GET', `/api/campaigns/1/as-player/${players[0]!.id}/maps`);
  expect(seen.map((m) => m.name)).toEqual(['The Gullwater Reach']);
  expect(JSON.stringify(seen)).not.toContain(label);

  await page.goto('/#/account');
  await expect(page.getByRole('link', { name: 'Export my data' })).toBeVisible();
  await expect(page.getByText('Maps may contain copyrighted artwork. Keep exports for personal use.')).toBeVisible();
});
