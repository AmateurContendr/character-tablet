import { useSyncExternalStore } from 'react';

/**
 * Scrying: a DM looking at what one player sees. It stays on while the DM moves around (side menu, Library, Account
 * settings, Notification History) and ends only from the Scrying page ("Stop scrying") or when the DM opens another
 * campaign. Remembered in this browser only.
 */
export interface Scry { cid: number; pid: number }

const KEY = 'ct:scrying';
const subs = new Set<() => void>();
let cache: { raw: string | null; value: Scry | null } = { raw: null, value: null };

function read(): Scry | null {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* storage may be unavailable */ }
  if (raw === cache.raw) return cache.value;
  let value: Scry | null;
  try {
    const v = raw ? JSON.parse(raw) as Partial<Scry> : null;
    value = v && Number(v.cid) > 0 && Number(v.pid) > 0 ? { cid: Number(v.cid), pid: Number(v.pid) } : null;
  } catch { value = null; }
  cache = { raw, value };
  return value;
}

function write(v: Scry | null) {
  try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch { /* ignore */ }
  subs.forEach((s) => s());
}

export function startScrying(cid: number, pid: number) {
  const now = read();
  if (now?.cid !== cid || now.pid !== pid) write({ cid, pid });
}
export function stopScrying() { if (read()) write(null); }

export function useScrying(): Scry | null {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, read);
}

/** The player page that matches a DM page, for a DM who is scrying and follows a DM link. */
export function playerPathFor(dmPath: string, cid: number, pid: number): string {
  const rest = dmPath.replace(new RegExp(`^/c/${cid}/dm/?`), '');
  const b = `/c/${cid}/p/${pid}`;
  if (rest.startsWith('notes')) return `${b}/notes`;
  if (rest.startsWith('play/exploration/inventory') || rest.startsWith('party/inventory')) return `${b}/inventory`;
  if (rest.startsWith('play/exploration/characters')) return `${b}/sheet`;
  if (rest.startsWith('play') || rest === 'party') return `${b}/play/exploration`;
  if (rest.startsWith('combat')) return `${b}/combat`;
  if (rest.startsWith('map')) return `${b}/map`;
  if (rest.startsWith('location/npcs')) return `${b}/here/npcs`;
  if (rest.startsWith('location/places')) return `${b}/here/places`;
  if (rest.startsWith('location')) return `${b}/here`;
  if (rest.startsWith('vault')) return `${b}/inventory`;
  const addon = /^addons\/([\w-]+)/.exec(rest);
  if (addon) return `${b}/addons/${addon[1]}`;
  return `${b}/sheet`;
}
