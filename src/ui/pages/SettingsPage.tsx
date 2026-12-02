import { useRef, useState } from 'react';
import { APP_VERSION } from '@/config';
import { META_LAST_BACKUP } from '@/store/service';
import { DurabilityPanel } from '@/ui/components/Durability';
import { PageHeader } from '@/ui/components/PageHeader';
import { exportCharacters } from '@/ui/download';
import { useCharacterList, useMeta, useService } from '@/ui/hooks/data';
import { useTheme } from '@/ui/theme';

export default function SettingsPage() {
  const [theme, setTheme] = useTheme();
  const svc = useService();
  const list = useCharacterList();
  const [lastBackup] = useMeta<number>(META_LAST_BACKUP);
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState('');

  const onImport = async (file: File) => {
    try {
      const ids = await svc.import(await file.text(), { asCopy: true });
      setMsg(`Imported ${ids.length} character${ids.length === 1 ? '' : 's'}.`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Could not import that file.');
    }
  };

  return (
    <div className="max-w-2xl space-y-3">
      <PageHeader title="Settings" />
      <section className="card p-4" aria-labelledby="theme-h">
        <h2 id="theme-h" className="font-display mb-2 text-lg">Theme</h2>
        <div role="radiogroup" aria-label="Theme" className="flex gap-2">
          {(['parchment', 'candlelit'] as const).map((t) => (
            <button key={t} role="radio" aria-checked={theme === t} className={`btn ${theme === t ? 'btn-primary' : ''}`} onClick={() => setTheme(t)}>
              {t === 'parchment' ? 'Parchment' : 'Candlelit (dark)'}
            </button>
          ))}
        </div>
      </section>

      <section className="card space-y-2 p-4" aria-labelledby="bk-h">
        <h2 id="bk-h" className="font-display text-lg">Backup</h2>
        <p className="text-sm">Last full backup: <strong>{lastBackup ? new Date(lastBackup).toLocaleString() : 'never'}</strong></p>
        <p className="text-sm text-ink-soft">Backups are JSON files that include each character’s sheet and its full play history. Importing never overwrites: imported characters are added as copies when they already exist.</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary" disabled={!list?.length} onClick={() => exportCharacters(svc)}>Export all characters</button>
          <button className="btn" onClick={() => fileRef.current?.click()}>Import a backup</button>
        </div>
        <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" aria-label="Import backup file"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImport(f); e.target.value = ''; }} />
        {msg && <p role="status">{msg}</p>}
      </section>

      <DurabilityPanel />

      <p className="text-sm text-ink-soft">Version {APP_VERSION}</p>
    </div>
  );
}
