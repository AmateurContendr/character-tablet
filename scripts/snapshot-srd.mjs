#!/usr/bin/env node
/**
 * Build-time snapshot of the SRD 5.2.1 from the Open5e API v2.
 *
 *   npm run snapshot
 *   (behind an HTTPS proxy on Node >= 22.21: NODE_USE_ENV_PROXY=1 npm run snapshot)
 *
 * Legal rules (CLAUDE.md):
 *  - Only the Open5e document `srd-2024` (System Reference Document 5.2 / SRD 5.2.1, Wizards of the
 *    Coast, CC-BY-4.0) is fetched and kept.
 *  - Several Open5e endpoints IGNORE the `document__key` filter and return other publishers'
 *    content (verified: items, magicitems, weapons, skills, conditions, itemcategories). Every
 *    entry is therefore re-checked against its own `document.key` and dropped otherwise.
 *  - Conditions: Open5e attaches the SRD 5.2.1 condition text as a `descriptions[]` entry
 *    (document `srd-2024`) on shared condition objects owned by other documents. Only that
 *    `srd-2024` description is kept; the parent object, its icon, and every other description are
 *    discarded.
 *  - The app never calls Open5e at runtime; this script writes static JSON committed to the repo.
 */
import { mkdir, writeFile } from 'node:fs/promises';

const API = 'https://api.open5e.com/v2';
export const DOC_KEY = 'srd-2024';
const OUT = new URL('../src/data/srd/snapshot/', import.meta.url);
const HEADERS = { 'User-Agent': 'srd-snapshot-script/1.0', Accept: 'application/json' };

/** Endpoints to snapshot → output file. */
const ENDPOINTS = {
  classes: 'classes',
  species: 'species',
  backgrounds: 'backgrounds',
  feats: 'feats',
  spells: 'spells',
  weapons: 'weapons',
  armor: 'armor',
  items: 'items',
  magicitems: 'magicitems',
  creatures: 'creatures',
  rulesets: 'rulesets',
  weaponproperties: 'weaponproperties',
  services: 'services',
};

async function getJson(url, attempt = 1) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) {
    if (attempt < 4 && (res.status >= 500 || res.status === 429)) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      return getJson(url, attempt + 1);
    }
    throw new Error(`GET ${url} → ${res.status}`);
  }
  return res.json();
}

async function fetchAll(endpoint) {
  let url = `${API}/${endpoint}/?format=json&document__key=${DOC_KEY}&limit=500`;
  const out = [];
  while (url) {
    const page = await getJson(url);
    out.push(...page.results);
    url = page.next;
  }
  return out;
}

export function docKeyOf(entry) {
  const d = entry?.document;
  if (typeof d === 'string') return d;
  if (d && typeof d === 'object') return d.key;
  return undefined;
}

/** Recursively drop transport-only fields (cross-reference URLs, icons, nested document objects). */
export function clean(value) {
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === 'crossreferences' || k === 'icon' || k === 'url') continue;
      if (k === 'document') {
        out.document = docKeyOf(value);
        continue;
      }
      out[k] = clean(v);
    }
    return out;
  }
  return value;
}

export function keepOnlySrd(entries, label) {
  const kept = [];
  const dropped = {};
  for (const e of entries) {
    const dk = docKeyOf(e);
    if (dk === DOC_KEY) kept.push(e);
    else dropped[dk ?? 'none'] = (dropped[dk ?? 'none'] ?? 0) + 1;
  }
  if (Object.keys(dropped).length) {
    console.log(`  ${label}: dropped non-SRD entries ${JSON.stringify(dropped)}`);
  }
  return kept;
}

/** Nested entries (class features, ruleset rules) must also belong to the SRD document when tagged. */
function assertNestedDocs(entry, path = '') {
  if (Array.isArray(entry)) return entry.forEach((e, i) => assertNestedDocs(e, `${path}[${i}]`));
  if (entry && typeof entry === 'object') {
    if ('document' in entry && entry.document !== undefined && entry.document !== null && entry.document !== DOC_KEY) {
      throw new Error(`Nested entry at ${path} has document ${entry.document}`);
    }
    for (const [k, v] of Object.entries(entry)) assertNestedDocs(v, `${path}.${k}`);
  }
}

const byKey = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

async function main() {
  // 1. Verify the document identity.
  const doc = await getJson(`${API}/documents/${DOC_KEY}/?format=json`);
  const licenses = (doc.licenses ?? []).map((l) => l.key);
  if (doc.key !== DOC_KEY || doc.publisher?.key !== 'wizards-of-the-coast' || !licenses.includes('cc-by-40')) {
    throw new Error(`Unexpected document metadata for ${DOC_KEY}: ${JSON.stringify(doc)}`);
  }
  if (licenses.some((l) => l !== 'cc-by-40')) {
    throw new Error(`Document ${DOC_KEY} lists licenses other than CC-BY-4.0: ${licenses}`);
  }
  console.log(`Document ${doc.key}: "${doc.name}" by ${doc.publisher.name}, licenses ${licenses.join(', ')}`);

  await mkdir(OUT, { recursive: true });
  const counts = {};

  // 2. Regular endpoints.
  for (const [file, ep] of Object.entries(ENDPOINTS)) {
    const raw = await fetchAll(ep);
    const entries = keepOnlySrd(raw, ep).map(clean).sort(byKey);
    entries.forEach((e) => assertNestedDocs(e, `${ep}:${e.key}`));
    counts[file] = entries.length;
    await writeFile(new URL(`${file}.json`, OUT), JSON.stringify(entries) + '\n');
    console.log(`  ${file}: ${entries.length}`);
  }

  // 3. Conditions: keep only the SRD 5.2.1 description of each condition.
  const condRaw = [];
  {
    let url = `${API}/conditions/?format=json&limit=500`;
    while (url) {
      const page = await getJson(url);
      condRaw.push(...page.results);
      url = page.next;
    }
  }
  const conditions = [];
  for (const c of condRaw) {
    const srd = (c.descriptions ?? []).filter((d) => d.document === DOC_KEY);
    if (srd.length !== 1) continue;
    // The condition name is confirmed by the SRD text itself ("While you have the X condition").
    const name = c.name ?? c.key.charAt(0).toUpperCase() + c.key.slice(1);
    conditions.push({ key: `${DOC_KEY}_${c.key}`, name, desc: srd[0].desc, document: DOC_KEY });
  }
  conditions.sort(byKey);
  counts.conditions = conditions.length;
  await writeFile(new URL('conditions.json', OUT), JSON.stringify(conditions) + '\n');
  console.log(`  conditions: ${conditions.length}`);

  // 4. Metadata.
  const meta = {
    source: 'Open5e API v2',
    sourceUrl: `${API}/documents/${DOC_KEY}/`,
    documentKey: DOC_KEY,
    documentName: doc.name,
    documentTitle: 'System Reference Document 5.2.1',
    publisher: doc.publisher.name,
    license: 'CC-BY-4.0',
    fetchedAt: new Date().toISOString(),
    counts,
  };
  await writeFile(new URL('meta.json', OUT), JSON.stringify(meta, null, 2) + '\n');
  console.log('Done.', counts);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
