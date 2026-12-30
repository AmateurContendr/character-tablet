// The list of server names, run in Cloudflare's own runtime with pretend servers behind it. From site/:
//   npm install --no-save --prefix /tmp/names-test miniflare@4 && NODE_PATH=/tmp/names-test/node_modules node --test test/*.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { after, beforeEach, test } from 'node:test';
import { cleanAddress, cleanName } from '../worker/rules.js';

const { Miniflare, Response } = createRequire(import.meta.url)('miniflare');
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

let servers = {}; // address -> what its /api/join/hello answers (status, or the name it wants)
const hello = (request) => {
  const url = new URL(request.url);
  const says = servers[url.host];
  if (url.pathname !== '/api/join/hello' || says === undefined) return new Response('', { status: 530 });
  if (typeof says === 'number') return new Response('', { status: says, headers: { Location: 'https://gate.example.com' } });
  return Response.json(says === null ? { app: 'dragon-tablet' } : { app: 'dragon-tablet', name: says });
};
const mf = new Miniflare({
  modules: [
    { type: 'ESModule', path: 'index.js', contents: read('../worker/index.js') },
    { type: 'ESModule', path: 'rules.js', contents: read('../worker/rules.js') },
  ],
  compatibilityDate: '2026-08-01',
  durableObjects: { NAMES: { className: 'Names', useSQLite: true } },
  serviceBindings: { ASSETS: () => new Response('a page') },
  outboundService: hello,
});
after(() => mf.dispose());

let visitor = 0;
beforeEach(() => { servers = {}; visitor += 1; });
const find = async (name) => (await (await mf.dispatchFetch(`https://dragontablet.com/api/names/${name}`)).json()).address;
const update = async (address) => {
  const reply = await mf.dispatchFetch('https://dragontablet.com/api/names', {
    method: 'POST', body: JSON.stringify({ address }), headers: { 'CF-Connecting-IP': `192.0.2.${visitor}` },
  });
  return { status: reply.status, ...(await reply.json()) };
};

test('what counts as a name or an address', () => {
  assert.equal(cleanName('  Grik & Friends! '), 'grik-friends');
  assert.equal(cleanName("Grik's Table"), 'griks-table');
  for (const bad of ['', 'ab', '--', 'x'.repeat(31), null, {}]) assert.equal(cleanName(bad), '');
  assert.equal(cleanAddress('Tablet.Example.com'), 'tablet.example.com');
  assert.equal(cleanAddress('tablet.example.com:8443'), 'tablet.example.com:8443');
  for (const bad of ['', '192.168.1.5', '0x7f000001', '[::1]', 'localhost', 'a.local', 'x.com/path', 'me@x.com', 'x.com?a',
    'dragontablet.com', 'x.workers.dev', 7]) assert.equal(cleanAddress(bad), '', String(bad));
});

test('a server gets the name it says it wants, and can change or drop it', async () => {
  servers['a.example.com'] = 'grik';
  assert.deepEqual(await update('a.example.com'), { status: 200, name: 'grik', address: 'a.example.com' });
  assert.equal(await find('Grik'), 'a.example.com');
  servers['a.example.com'] = 'grik-two';
  await update('a.example.com');
  assert.equal(await find('grik'), undefined);
  assert.equal(await find('grik%20two'), 'a.example.com');
  servers['a.example.com'] = null;
  assert.equal((await update('a.example.com')).status, 200);
  assert.equal(await find('grik-two'), undefined);
});

test('a taken name stays with its server until that server lets go', async () => {
  servers['b.example.com'] = 'keep';
  servers['c.example.com'] = 'keep';
  await update('b.example.com');
  assert.equal((await update('c.example.com')).error, 'taken');
  servers['b.example.com'] = 530; // off for a while: still theirs
  assert.equal((await update('c.example.com')).error, 'taken');
  assert.equal((await update('b.example.com')).error, 'no-answer');
  assert.equal(await find('keep'), 'b.example.com');
  servers['b.example.com'] = 404; // no longer joinable
  assert.equal((await update('c.example.com')).name, 'keep');
  assert.equal(await find('keep'), 'c.example.com');
});

test('turning joinable off frees the name', async () => {
  servers['d.example.com'] = 'gone';
  await update('d.example.com');
  servers['d.example.com'] = 404;
  assert.equal((await update('d.example.com')).error, 'not-joinable');
  assert.equal(await find('gone'), undefined);
});

test('nobody can register a server that did not ask, or a blocked name', async () => {
  servers['gated.example.com'] = 302;
  servers['bad.example.com'] = 'admin';
  assert.equal((await update('gated.example.com')).error, 'no-answer');
  assert.equal((await update('bad.example.com')).error, 'blocked');
  assert.equal((await update('10.0.0.1')).error, 'bad-address');
  assert.equal(await find('admin'), undefined);
});

test('two servers asking at once: one gets it', async () => {
  servers['e.example.com'] = 'race';
  servers['f.example.com'] = 'race';
  const both = await Promise.all([update('e.example.com'), update('f.example.com')]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
});

test('floods are slowed down, and the pages are left alone', async () => {
  servers['g.example.com'] = null;
  let last;
  for (let i = 0; i < 31; i += 1) last = await update('g.example.com');
  assert.equal(last.status, 429);
  assert.equal(await (await mf.dispatchFetch('https://dragontablet.com/nowhere')).text(), 'a page');
  assert.equal((await mf.dispatchFetch('https://dragontablet.com/api/other')).status, 404);
});
