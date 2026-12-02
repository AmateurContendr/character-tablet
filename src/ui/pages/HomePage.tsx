import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { APP_NAME } from '@/config';
import { isCustomRef } from '@/model/custom';
import { META_LAST_BACKUP } from '@/store/service';
import { PageHeader } from '@/ui/components/PageHeader';
import { useCharacterList, useCoreLazy, useMeta, useService } from '@/ui/hooks/data';
import { exportCharacters } from '@/ui/download';
import { DurabilityPanel } from '@/ui/components/Durability';

const DAY = 86_400_000;

export default function HomePage() {
  const list = useCharacterList();
  const core = useCoreLazy();
  const svc = useService();
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ text: string; undoId?: string } | null>(null);
  const [lastBackup] = useMeta<number>(META_LAST_BACKUP);
  const [dismissedAt, setDismissedAt] = useMeta<number>('backupReminderDismissedAt');

  const className = (ref: string) => core?.classes.find((c) => c.key === ref)?.name ?? (isCustomRef(ref) ? 'Custom class' : '');
  const speciesName = (ref: string | null) => (ref ? core?.species.find((s) => s.key === ref)?.name ?? (isCustomRef(ref) ? 'Custom species' : '') : '');

  const [now] = useState(() => Date.now());
  const remind = !!list?.length && (!lastBackup || now - lastBackup > 7 * DAY) && (!dismissedAt || now - dismissedAt > 7 * DAY);

  const onImport = async (file: File) => {
    try {
      const ids = await svc.import(await file.text(), { asCopy: true });
      setMessage({ text: `Imported ${ids.length} character${ids.length === 1 ? '' : 's'}.` });
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : 'Could not import that file.' });
    }
  };

  const remove = async (id: string, name: string) => {
    if (!confirm(`Delete ${name}? You can undo right after.`)) return;
    await svc.remove(id);
    setMessage({ text: `Deleted ${name}.`, undoId: id });
  };

  return (
    <div className="space-y-4">
      <PageHeader title={APP_NAME} subtitle="Your characters"
        actions={<>
          <button className="btn" onClick={() => fileRef.current?.click()}>Import</button>
          {!!list?.length && <button className="btn" onClick={() => exportCharacters(svc)}>Export all</button>}
          <Link className="btn btn-primary" to="/new">+ New character</Link>
        </>} />
      <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" aria-label="Import character file"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void onImport(f); e.target.value = ''; }} />

      <p role="note" className="card p-3 text-sm">
        <strong>Guest mode:</strong> there are no accounts. Your characters are saved only in this browser on this device. Export a backup to keep them safe or move them to another device.
      </p>

      {remind && (
        <div role="status" className="card flex flex-wrap items-center gap-2 border-l-4 border-l-warn p-3">
          <p className="flex-1 text-sm">
            {lastBackup ? `Last backup: ${new Date(lastBackup).toLocaleDateString()}.` : 'You haven’t exported a backup yet.'} Clearing browser data would erase your characters.
          </p>
          <button className="btn btn-primary" onClick={() => exportCharacters(svc)}>Back up now</button>
          <button className="btn btn-ghost" onClick={() => setDismissedAt(Date.now())}>Later</button>
        </div>
      )}

      {message && (
        <div role="status" className="card flex items-center gap-2 p-3">
          <p className="flex-1">{message.text}</p>
          {message.undoId && <button className="btn" onClick={async () => { await svc.restore(message.undoId!); setMessage(null); }}>Undo</button>}
          <button className="btn btn-ghost" aria-label="Dismiss" onClick={() => setMessage(null)}>✕</button>
        </div>
      )}

      {list === undefined ? <p role="status" className="text-ink-soft">Loading…</p> : list.length === 0 ? (
        <div className="card p-6 text-center">
          <p className="font-display text-xl">No characters yet</p>
          <p className="mt-1 text-ink-soft">Create one with the guided builder, or import a backup file.</p>
          <Link className="btn btn-primary mt-4" to="/new">Create a character</Link>
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((ch) => {
            const level = ch.classes.reduce((n, c) => n + c.level, 0);
            return (
              <li key={ch.id} className="card flex flex-col">
                <Link to={`/c/${ch.id}/play`} className="block flex-1 p-3 min-h-[44px]">
                  <span className="font-display block text-xl font-semibold">{ch.name}</span>
                  <span className="block text-sm text-ink-soft">
                    {[speciesName(ch.speciesRef), ch.classes.map((c) => `${className(c.classRef)} ${c.level}`).join(' / ')].filter(Boolean).join(' · ') || 'No class yet'}
                    {level ? ` · Level ${level}` : ''}
                  </span>
                </Link>
                <div className="flex flex-wrap gap-1 border-t border-rule p-2">
                  <Link className="btn btn-ghost" to={`/c/${ch.id}/sheet`}>Sheet</Link>
                  <button className="btn btn-ghost" onClick={() => exportCharacters(svc, [ch.id], ch.name)}>Export</button>
                  <button className="btn btn-ghost" onClick={async () => { const id = await svc.duplicate(ch.id); navigate(`/c/${id}/sheet`); }}>Duplicate</button>
                  <button className="btn btn-ghost ml-auto text-bad" onClick={() => remove(ch.id, ch.name)}>Delete</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {list !== undefined && <DurabilityPanel compact />}
    </div>
  );
}
