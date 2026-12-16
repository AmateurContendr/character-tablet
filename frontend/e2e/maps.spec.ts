import { expect, test } from '@playwright/test';
import { deflateSync } from 'node:zlib';
import { apiCall, importFile, openNav, previewPlayer, signIn, tabletpack } from './helpers';

/** A tiny original PNG (flat colour), made in the test. */
function png(w: number, h: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0xc8)]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A stored (uncompressed) ZIP, enough for a map pack. */
function zip(files: Record<string, Buffer>): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const locals: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const n = Buffer.from(name), c = crc(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(c, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    locals.push(h, n, data);
    const d = Buffer.alloc(46);
    d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(20, 4); d.writeUInt16LE(20, 6); d.writeUInt32LE(c, 16); d.writeUInt32LE(data.length, 20); d.writeUInt32LE(data.length, 24); d.writeUInt16LE(n.length, 28); d.writeUInt32LE(offset, 42);
    central.push(d, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

test('maps: add a map pack, place and edit pins, show it to players', async ({ page }) => {
  await signIn(page);
  // Clean up a pack left by an earlier run.
  const before = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/maps');
  for (const m of before.filter((x) => x.name === 'Thistle Vale')) await apiCall(page, 'DELETE', `/api/maps/${m.id}`);

  // Original placeholder pack with invented names.
  const manifest = {
    schema: 'map-pack/1', id: 'thistle-vale', name: 'Thistle Vale', aspectRatio: 2,
    images: { base: { file: 'vale.png', width: 400, height: 200, role: 'unlabeled' }, labeled: { file: 'vale-labeled.png', width: 200, height: 100, role: 'labeled' } },
    markers: [{ id: 'mill', label: 'Old Pennyroyal Mill', type: 'farm', x: 0.3, y: 0.5, confidence: 'high' }],
  };
  const pack = zip({ 'manifest.json': Buffer.from(JSON.stringify(manifest)), 'vale.png': png(400, 200), 'vale-labeled.png': png(200, 100), 'README.txt': Buffer.from('Test pack.') });

  // A map pack comes in through the one Import (an older single map pack becomes a content pack with that map).
  await importFile(page, 'thistle.zip', pack);
  await page.goto('/#/c/1/dm/map');
  await page.getByRole('button', { name: 'Add map' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add a map' });
  await sheet.getByRole('listitem').filter({ hasText: 'Thistle Vale' }).getByRole('button', { name: /^Add/ }).click();
  await expect(page.getByLabel('Choose map')).toHaveValue(/\d+/);
  await expect(page.getByText('Hidden from players')).toBeVisible();
  const mill = page.getByRole('button', { name: 'Old Pennyroyal Mill (Farm)' });
  await expect(mill).toBeVisible();

  // Labels on and off; switch to the labeled image; zoom.
  await expect(page.getByRole('application').getByText('Old Pennyroyal Mill')).toBeVisible();
  await page.getByLabel('Show labels').uncheck();
  await expect(page.getByRole('application').getByText('Old Pennyroyal Mill')).toHaveCount(0);
  await page.getByLabel('Show labels').check();
  await page.getByLabel('Image').selectOption({ label: 'Labeled' });
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Fit the whole map' }).click();

  // Add a pin by tapping the map.
  await page.getByRole('button', { name: 'Add pin' }).click();
  const box = (await page.getByRole('application').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.5);
  const form = page.getByRole('form', { name: 'New pin' });
  await form.getByLabel('Label').fill("Wren's Cottage");
  await form.getByLabel('Type').selectOption('home');
  await form.getByRole('button', { name: 'Add pin' }).click();
  const panel = page.getByRole('complementary', { name: "Pin: Wren's Cottage" });
  await expect(panel).toBeVisible();

  // Rename it and hide it from players.
  await panel.getByLabel('Label').fill('Wren’s Old Cottage');
  await panel.getByRole('button', { name: 'Rename' }).click();
  await expect(page.getByRole('button', { name: 'Wren’s Old Cottage (Home)' })).toBeVisible();
  await page.getByRole('complementary', { name: 'Pin: Wren’s Old Cottage' }).getByLabel(/Players can see this pin/).click();
  await expect(page.getByRole('button', { name: 'Wren’s Old Cottage (Home, hidden from players)' })).toBeVisible();

  // Show the map to players.
  await page.getByRole('button', { name: 'Map settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Map settings' });
  await settings.getByLabel('Players can see this map').click();
  await expect(settings.getByLabel('Players can see this map')).toBeChecked();
  await expect(settings.getByText('Maps may contain copyrighted artwork')).toBeVisible();
  await settings.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByText('Players can see this map')).toBeVisible();

  // A player (the DM previewing Hollis) sees the map and the visible pin, not the hidden one.
  await previewPlayer(page, 'Hollis');
  await openNav(page, 'Map');
  await page.getByLabel('Choose map').selectOption({ label: 'Thistle Vale' });
  await page.getByRole('button', { name: 'Old Pennyroyal Mill (Farm)' }).click();
  await expect(page.getByRole('complementary', { name: 'Pin: Old Pennyroyal Mill' })).toContainText('Farm');
  await expect(page.getByRole('button', { name: /Wren/ })).toHaveCount(0);

  const maps = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/maps');
  for (const m of maps.filter((x) => x.name === 'Thistle Vale')) await apiCall(page, 'DELETE', `/api/maps/${m.id}`);
});

test('Import & export: the copyright note, a .tabletbackup, a .tablet and a .tabletpack', async ({ page }) => {
  await signIn(page);
  await importFile(page, 'lantern.tabletpack', tabletpack({ name: 'E2E Lantern Pack', items: [{ name: 'E2E Tide Lantern', picture: 'pictures/lantern.png' }] }, {
    'pictures/lantern.png': png(40, 40),
  }));
  await expect(page.getByRole('status').filter({ hasText: 'Added the content pack' })).toContainText('E2E Lantern Pack to your account: 1 items');
  await expect(page.getByText('Maps and pictures may contain copyrighted artwork. Keep exports and content packs for personal use.')).toBeVisible();
  let download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export my data' }).click();
  expect((await download).suggestedFilename()).toMatch(/^dungeon-tablet-.*\.tabletbackup$/);
  await page.getByLabel(/One campaign/).selectOption({ label: 'The Gullwater Reach' });
  download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export campaign' }).click();
  expect((await download).suggestedFilename()).toBe('the-gullwater-reach.tablet');
  download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export E2E Lantern Pack' }).click();
  expect((await download).suggestedFilename()).toBe('e2e-lantern-pack.tabletpack');
  // The item's picture shows in the Library.
  await page.goto('/#/compendium/items');
  await page.getByLabel(/Search/).first().fill('E2E Tide Lantern');
  await page.getByRole('button', { name: /E2E Tide Lantern/ }).first().click();
  await expect(page.getByRole('img', { name: 'Picture of E2E Tide Lantern' })).toBeVisible();
});
