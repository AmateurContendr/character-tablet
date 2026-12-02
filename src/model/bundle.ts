/**
 * Character bundle: the unit of storage, export, and import (and, in Run B, of sync).
 * { sheet: SheetDoc, vitals: { base, ops } } with a schemaVersion.
 */
import { APP_NAME } from '@/config';
import type { Clock } from './clock';
import { newId } from './clock';
import { migrate, MigrationError, type Json } from './migrations';
import { CURRENT_SCHEMA_VERSION, materializeSheet, type SheetDoc } from './sheet';
import { emptyVitals, type VitalsOp, type VitalsState } from './vitals';

export const EXPORT_FORMAT = 'character-tablet-character';

export interface CharacterBundle {
  schemaVersion: number;
  sheet: SheetDoc;
  vitals: { base: VitalsState; ops: VitalsOp[] };
}

export interface ExportFile {
  format: typeof EXPORT_FORMAT;
  app: string;
  exportedAt: string;
  schemaVersion: number;
  characters: CharacterBundle[];
}

export function makeExport(bundles: CharacterBundle[], now = new Date()): ExportFile {
  return { format: EXPORT_FORMAT, app: APP_NAME, exportedAt: now.toISOString(), schemaVersion: CURRENT_SCHEMA_VERSION, characters: bundles };
}

function isObj(v: unknown): v is Json {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Validate + migrate an imported file. Throws MigrationError with a user-readable message. */
export function parseExport(text: string): CharacterBundle[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new MigrationError('This file is not valid JSON.');
  }
  if (!isObj(data) || data.format !== EXPORT_FORMAT || !Array.isArray(data.characters)) {
    throw new MigrationError('This file is not a character export from this app.');
  }
  const fileVersion = Number(data.schemaVersion);
  return data.characters.map((c) => {
    if (!isObj(c) || !isObj(c.sheet) || !isObj(c.vitals)) throw new MigrationError('A character in this file is malformed.');
    const migrated = migrate({ ...c, schemaVersion: Number(c.schemaVersion ?? fileVersion) }) as unknown as CharacterBundle;
    const sheet = migrated.sheet;
    if (typeof sheet.id !== 'string' || !isObj(sheet.fields)) throw new MigrationError('A character in this file is malformed.');
    const vitals = migrated.vitals as Partial<CharacterBundle['vitals']>;
    return {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      sheet: { ...sheet, schemaVersion: CURRENT_SCHEMA_VERSION },
      vitals: { base: { ...emptyVitals(), ...(vitals.base ?? {}) }, ops: Array.isArray(vitals.ops) ? vitals.ops : [] },
    };
  });
}

/** Re-identify a bundle (import as a copy). Ops are rewritten to the new character id. */
export function reidentify(b: CharacterBundle, clock: Clock): CharacterBundle {
  const id = newId();
  const name = materializeSheet(b.sheet).name;
  const sheet: SheetDoc = {
    ...b.sheet,
    id,
    fields: { ...b.sheet.fields, name: { v: `${name} (imported)`, t: clock.now(), d: clock.deviceId } },
  };
  return { ...b, sheet, vitals: { base: b.vitals.base, ops: b.vitals.ops.map((o) => ({ ...o, characterId: id })) } };
}
