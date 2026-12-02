/**
 * Schema versioning. Each migration upgrades a stored/exported character bundle from version N to
 * N+1. Migrations are pure functions over plain JSON so they can run on import, on load from
 * IndexedDB, and (Run B) on data pulled from the server.
 */
import { CURRENT_SCHEMA_VERSION } from './sheet';

export type Json = Record<string, unknown>;
export type Migration = (bundle: Json) => Json;

/**
 * Registered migrations, keyed by the version they upgrade FROM.
 * Example for the future:
 *   1: (b) => ({ ...b, schemaVersion: 2, sheet: { ...renameField(b.sheet, 'xp', 'experience') } }),
 */
export const MIGRATIONS: Record<number, Migration> = {};

export class MigrationError extends Error {}

export function migrate(bundle: Json, target = CURRENT_SCHEMA_VERSION, migrations: Record<number, Migration> = MIGRATIONS): Json {
  let v = Number(bundle.schemaVersion);
  if (!Number.isInteger(v) || v < 1) throw new MigrationError(`Missing or invalid schemaVersion: ${String(bundle.schemaVersion)}`);
  if (v > target) throw new MigrationError(`This character was saved by a newer version of the app (schema ${v} > ${target}). Update the app to open it.`);
  let out = bundle;
  while (v < target) {
    const m = migrations[v];
    if (!m) throw new MigrationError(`No migration from schema ${v}`);
    out = m(out);
    const next = Number(out.schemaVersion);
    if (next !== v + 1) throw new MigrationError(`Migration from ${v} produced schema ${next}`);
    v = next;
  }
  return out;
}
