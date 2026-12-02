/**
 * Last-writer-wins registers. Each sheet field is stored as { v, t, d } so two devices can edit
 * different fields offline and merge cleanly in Run B. Deletions are tombstones (del: true), never
 * physical removal, so a deletion wins over an older edit from another device.
 */
export interface LwwEntry<T = unknown> {
  v: T;
  /** Timestamp (ms) of the write. */
  t: number;
  /** Device ID that wrote it (tie-breaker). */
  d: string;
  /** Tombstone marker. */
  del?: true;
}

export type LwwMap = Record<string, LwwEntry>;

/** True if a should replace b. Order: timestamp, then device ID (lexicographic). */
export function newer(a: LwwEntry, b: LwwEntry | undefined): boolean {
  if (!b) return true;
  if (a.t !== b.t) return a.t > b.t;
  return a.d > b.d;
}

export function mergeLww(a: LwwMap, b: LwwMap): LwwMap {
  const out: LwwMap = { ...a };
  for (const [k, e] of Object.entries(b)) if (newer(e, out[k])) out[k] = e;
  return out;
}

/** Remove tombstones older than `before` (ms). Only safe once all devices have synced past it. */
export function purgeTombstones(m: LwwMap, before: number): LwwMap {
  const out: LwwMap = {};
  for (const [k, e] of Object.entries(m)) if (!(e.del && e.t < before)) out[k] = e;
  return out;
}

export function liveValue<T>(e: LwwEntry<T> | undefined): T | undefined {
  return e && !e.del ? e.v : undefined;
}
