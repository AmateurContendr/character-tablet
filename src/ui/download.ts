import type { CharacterService } from '@/store/service';

/** Trigger a JSON download in the browser (no network involved). */
export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const safe = (s: string) => s.replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'character';

/** Export one character (or all, when ids is omitted) and record the backup time. */
export async function exportCharacters(svc: CharacterService, ids?: string[], name?: string): Promise<void> {
  const file = await svc.exportFile(ids);
  const date = new Date().toISOString().slice(0, 10);
  downloadJson(`${ids?.length === 1 ? safe(name ?? 'character') : 'all-characters'}-${date}.json`, file);
  if (!ids) await svc.markBackedUp();
  else await svc.setMeta(`lastBackupAt:${ids[0]}`, Date.now());
}
