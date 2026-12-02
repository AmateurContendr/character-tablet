import { useCallback, useSyncExternalStore } from 'react';

export type ThemeName = 'parchment' | 'candlelit';
const KEY = 'character-tablet.theme';
const listeners = new Set<() => void>();

function read(): ThemeName {
  const t = document.documentElement.dataset.theme;
  return t === 'candlelit' ? 'candlelit' : 'parchment';
}

export function setTheme(t: ThemeName) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem(KEY, t); } catch { /* storage may be unavailable */ }
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute('content', t === 'candlelit' ? '#18120d' : '#6b2f1a');
  listeners.forEach((l) => l());
}

export function useTheme(): [ThemeName, (t: ThemeName) => void, () => void] {
  const theme = useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    read,
    () => 'parchment' as ThemeName,
  );
  const toggle = useCallback(() => setTheme(read() === 'candlelit' ? 'parchment' : 'candlelit'), []);
  return [theme, setTheme, toggle];
}
