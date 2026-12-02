import { useEffect, useState } from 'react';
import { APP_NAME } from '@/config';

type PersistState = 'unsupported' | 'persisted' | 'not-persisted' | 'denied' | 'checking';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const installListeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    installListeners.forEach((l) => l());
  });
  window.addEventListener('appinstalled', () => { deferredPrompt = null; installListeners.forEach((l) => l()); });
}

export function usePersistence(): [PersistState, () => Promise<void>, { usage?: number; quota?: number }] {
  const [state, setState] = useState<PersistState>(() => (typeof navigator !== 'undefined' && 'storage' in navigator && 'persisted' in navigator.storage ? 'checking' : 'unsupported'));
  const [estimate, setEstimate] = useState<{ usage?: number; quota?: number }>({});
  useEffect(() => {
    const sm = navigator.storage;
    if (!sm?.persisted) return;
    void sm.persisted().then((p) => setState(p ? 'persisted' : 'not-persisted'));
    void sm.estimate?.().then((e) => setEstimate({ usage: e.usage, quota: e.quota }));
  }, []);
  const request = async () => {
    if (!navigator.storage?.persist) return;
    const ok = await navigator.storage.persist();
    setState(ok ? 'persisted' : 'denied');
  };
  return [state, request, estimate];
}

/** Ask once for persistent storage on first save; browsers may grant silently (e.g. installed PWAs). */
export async function requestPersistenceQuietly(): Promise<void> {
  try { if (navigator.storage?.persisted && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch { /* ignore */ }
}

function useInstall() {
  const [, force] = useState(0);
  useEffect(() => { const l = () => force((n) => n + 1); installListeners.add(l); return () => { installListeners.delete(l); }; }, []);
  const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const platform = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && typeof document !== 'undefined' && 'ontouchend' in document) ? 'ios' : /Android/.test(ua) ? 'android' : 'other';
  const prompt = deferredPrompt ? async () => { await deferredPrompt?.prompt(); deferredPrompt = null; force((n) => n + 1); } : null;
  return { standalone, platform, prompt };
}

const PERSIST_TEXT: Record<PersistState, string> = {
  checking: 'Checking…',
  unsupported: 'This browser doesn’t report storage persistence. Keep regular backups.',
  persisted: 'Protected: the browser won’t clear your data automatically.',
  'not-persisted': 'Not protected yet: the browser may clear data when the device is low on space.',
  denied: 'The browser declined. Installing the app or bookmarking it often helps. Keep regular backups.',
};

export function DurabilityPanel({ compact }: { compact?: boolean }) {
  const [state, request, estimate] = usePersistence();
  const { standalone, platform, prompt } = useInstall();
  if (compact && state === 'persisted' && standalone) return null;
  const mb = (n?: number) => (n === undefined ? '?' : `${(n / 1024 / 1024).toFixed(1)} MB`);
  return (
    <section aria-labelledby="dur-h" className="card space-y-3 p-3">
      <h2 id="dur-h" className="font-display text-lg font-semibold">Keep your data safe</h2>
      <div>
        <p className="font-semibold">Storage</p>
        <p className="text-sm" role="status">{PERSIST_TEXT[state]}</p>
        {!compact && estimate.usage !== undefined && <p className="text-xs text-ink-soft">Using {mb(estimate.usage)} of {mb(estimate.quota)} available.</p>}
        {(state === 'not-persisted' || state === 'denied') && <button className="btn mt-2" onClick={request}>Ask the browser to keep my data</button>}
      </div>
      {!standalone && (
        <div>
          <p className="font-semibold">Install {APP_NAME}</p>
          {prompt && <button className="btn btn-primary mt-1" onClick={prompt}>Install app</button>}
          {platform === 'ios' && (
            <ol className="mt-1 list-decimal pl-5 text-sm">
              <li>Open this page in Safari.</li>
              <li>Tap the Share button (square with an arrow).</li>
              <li>Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
            </ol>
          )}
          {platform === 'android' && !prompt && (
            <ol className="mt-1 list-decimal pl-5 text-sm">
              <li>Open this page in Chrome.</li>
              <li>Tap the menu (⋮).</li>
              <li>Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li>
            </ol>
          )}
          {platform === 'other' && !prompt && <p className="text-sm">Use your browser’s “Install” or “Add to Home Screen” option. It works offline once installed.</p>}
        </div>
      )}
    </section>
  );
}
