import { api } from '@/api/client';
import { API_BASE } from '@/config';
import type { Campaign, PacksStatus } from '@/api/types';

/** Dungeon Tablet's own file types (one per kind). Older .json and .zip exports are still accepted. */
export const FILE_TYPES = {
  campaign: '.tablet',
  pack: '.tabletpack',
  backup: '.tabletbackup',
  book: '.bookpack',
} as const;
export const IMPORT_ACCEPT = '.tablet,.tabletpack,.tabletbackup,.bookpack,.json,.zip';

export interface ImportResult {
  kind: 'campaign' | 'backup' | 'pack' | 'book';
  book?: { id: number; title: string };
  campaigns: Campaign[];
  pack: PacksStatus['packs'][number] | null;
}

/** The one Import: the server works out from the contents whether it is a campaign, a backup or a content pack. */
export function importFile(file: File): Promise<ImportResult> {
  const fd = new FormData();
  fd.append('file', file);
  return api<ImportResult>('/api/account/import-file', { method: 'POST', body: fd });
}

/** Download a file the server makes, keeping the file name (and so the extension) it gives. */
export async function download(path: string, fallback: string): Promise<void> {
  const r = await fetch(`${API_BASE}${path}`, { credentials: 'same-origin' });
  if (!r.ok) throw new Error(`The download failed (${r.status}).`);
  const name = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ?? fallback;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(await r.blob());
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
