// dragontablet.com/api/names: the short names that players type in the Sign in box.
//
//   GET  /api/names/<name>              -> { name, address }, or 404
//   POST /api/names  { "address": … }   -> "ask that server which name it wants, and write that down"
//
// There are no accounts or passwords here. A server says its own name at /api/join/hello (backend/app/api/join.py), and
// this list only ever repeats what a server says about itself. So anyone may ask for an update, and nobody can point a
// name at a server that didn't choose it, or change someone else's. First come, first served: a name stays with its
// server until that server picks another one, stops being joinable, or hasn't answered for 30 days.
//
// Kept: name, address and dates. Visitors' IP addresses are only counted in memory, to slow down floods.

import { DurableObject } from 'cloudflare:workers';
import { BLOCKED, cleanAddress, cleanName } from './rules.js';

const DAY = 24 * 60 * 60 * 1000;
const GONE_AFTER = 30 * DAY;
const PER_VISITOR = 30; // updates an hour
const NEW_PER_DAY = 300; // new names a day, from everyone together

const json = (body, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

// What a server says about itself: { name } (or '' when it wants none), 'not-joinable', or 'no-answer'.
async function ask(address) {
  try {
    const reply = await fetch(`https://${address}/api/join/hello`, {
      redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'dragontablet.com' },
    });
    if (reply.status === 404) return 'not-joinable';
    if (reply.status !== 200 || Number(reply.headers.get('Content-Length')) > 2000) return 'no-answer';
    const said = await reply.json();
    return said?.app === 'dragon-tablet' ? { name: cleanName(said.name ?? '') } : 'no-answer';
  } catch {
    return 'no-answer';
  }
}

export class Names extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS names (
      name TEXT PRIMARY KEY, address TEXT NOT NULL UNIQUE, claimed INTEGER NOT NULL, silent_since INTEGER)`);
    this.tries = new Map();
  }

  one(query, ...values) { return this.sql.exec(query, ...values).toArray()[0]; }

  find(name) { return this.one('SELECT address FROM names WHERE name = ?', name)?.address ?? null; }

  tooMany(visitor) {
    const hour = Math.floor(Date.now() / 3600000);
    if (this.hour !== hour) { this.hour = hour; this.tries.clear(); }
    const n = (this.tries.get(visitor) ?? 0) + 1;
    this.tries.set(visitor, n);
    return n > PER_VISITOR;
  }

  async update(address, visitor) {
    if (this.tooMany(visitor)) return { error: 'too-many' };
    const said = await ask(address);
    if (said === 'no-answer') return { error: 'no-answer' }; // could be a short outage: keep what's written down
    const name = said === 'not-joinable' ? '' : said.name;
    if (!name) {
      this.sql.exec('DELETE FROM names WHERE address = ?', address);
      return said === 'not-joinable' ? { error: 'not-joinable' } : { name: '', address };
    }
    if (BLOCKED.has(name)) return { error: 'blocked' };
    const holder = this.find(name);
    if (holder && holder !== address && !(await this.gaveUp(name, holder))) return { error: 'taken' };
    // No waiting from here on, so two servers can't get the same name.
    const now = this.find(name);
    if (now && now !== address && now !== holder) return { error: 'taken' };
    if (!now) {
      const today = this.one('SELECT count(*) AS n FROM names WHERE claimed > ?', Date.now() - DAY).n;
      if (today >= NEW_PER_DAY) return { error: 'too-many' };
    }
    if (now === address) {
      this.sql.exec('UPDATE names SET silent_since = NULL WHERE name = ?', name);
    } else {
      this.sql.exec('DELETE FROM names WHERE address = ? OR name = ?', address, name);
      this.sql.exec('INSERT INTO names (name, address, claimed) VALUES (?, ?, ?)', name, address, Date.now());
    }
    return { name, address };
  }

  // Someone else wants this name: does the server that has it still use it?
  async gaveUp(name, holder) {
    const said = await ask(holder);
    if (said !== 'no-answer') {
      const still = said !== 'not-joinable' && said.name === name;
      if (still) this.sql.exec('UPDATE names SET silent_since = NULL WHERE name = ?', name);
      return !still;
    }
    const since = this.one('SELECT silent_since FROM names WHERE name = ?', name)?.silent_since;
    if (!since) this.sql.exec('UPDATE names SET silent_since = ? WHERE name = ?', Date.now(), name);
    return Boolean(since) && Date.now() - since > GONE_AFTER;
  }
}

const STATUS = { blocked: 409, taken: 409, 'too-many': 429, 'no-answer': 502, 'not-joinable': 409 };

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const list = env.NAMES.get(env.NAMES.idFromName('all'));

    const wanted = /^\/api\/names\/([^/]{1,200})$/.exec(pathname);
    if (wanted && request.method === 'GET') {
      let name = '';
      try { name = cleanName(decodeURIComponent(wanted[1])); } catch { /* half an escape */ }
      const address = name && !BLOCKED.has(name) ? await list.find(name) : null;
      return address ? json({ name, address }) : json({ error: name && BLOCKED.has(name) ? 'blocked' : 'unknown' }, 404);
    }
    if (pathname === '/api/names' && request.method === 'POST') {
      const text = await request.text();
      let address = '';
      try { address = text.length < 1000 ? cleanAddress(JSON.parse(text)?.address) : ''; } catch { /* not JSON */ }
      if (!address) return json({ error: 'bad-address' }, 400);
      const result = await list.update(address, request.headers.get('CF-Connecting-IP') ?? '');
      return json(result, result.error ? STATUS[result.error] : 200);
    }
    return json({ error: 'not-found' }, 404);
  },
};
