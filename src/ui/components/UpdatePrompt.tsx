import { useEffect, useState } from 'react';

/** Registers the service worker and offers a non-blocking "update available" banner. */
export function UpdatePrompt() {
  const [update, setUpdate] = useState<null | (() => void)>(null);
  const [offlineReady, setOfflineReady] = useState(false);

  useEffect(() => {
    if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
    let cancelled = false;
    import('virtual:pwa-register').then(({ registerSW }) => {
      if (cancelled) return;
      const updateSW = registerSW({
        onNeedRefresh() { setUpdate(() => () => updateSW(true)); },
        onOfflineReady() { setOfflineReady(true); },
      });
    }).catch(() => { /* SW unavailable (e.g. private mode) */ });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!offlineReady) return;
    const t = setTimeout(() => setOfflineReady(false), 4000);
    return () => clearTimeout(t);
  }, [offlineReady]);

  if (!update && !offlineReady) return null;
  return (
    <div role="status" className="no-print fixed inset-x-3 top-3 z-40 card p-3 md:top-auto md:bottom-4 md:left-auto md:right-4 md:w-96 flex items-center gap-3">
      <p className="flex-1 text-sm">{update ? 'A new version is available.' : 'Ready to work offline.'}</p>
      {update && <button className="btn btn-primary" onClick={update}>Reload</button>}
      <button className="btn btn-ghost" aria-label="Dismiss" onClick={() => { setUpdate(null); setOfflineReady(false); }}>✕</button>
    </div>
  );
}
