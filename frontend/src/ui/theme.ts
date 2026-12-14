import { useSyncExternalStore } from 'react';

/** Color themes (Account settings). Parchment is the default; each works in light and dark mode. Colors in index.css. */
export const PALETTES = [
  { id: 'parchment', label: 'Parchment', swatch: ['#f5f3ee', '#5b35c4', '#26282b'] },
  { id: 'forest', label: 'Forest', swatch: ['#f0f3ec', '#2e6b34', '#1f2b22'] },
  { id: 'ocean', label: 'Ocean', swatch: ['#eef3f6', '#0b5c8a', '#1a2733'] },
  { id: 'ember', label: 'Ember', swatch: ['#f6f0ec', '#a3361a', '#2e1f1b'] },
  { id: 'rose', label: 'Rose', swatch: ['#f7eff2', '#a3245e', '#2e1d26'] },
  { id: 'slate', label: 'Slate', swatch: ['#f0f2f4', '#3f5266', '#22272d'] },
  { id: 'gold', label: 'Gold', swatch: ['#f6f2e7', '#7a5200', '#2b2618'] },
] as const;
export type Palette = (typeof PALETTES)[number]['id'];
export type Mode = 'light' | 'dark';

const MODE_KEY = 'character-tablet.mode';
const PALETTE_KEY = 'character-tablet.palette';
const listeners = new Set<() => void>();

function readMode(): Mode { return document.documentElement.dataset.mode === 'dark' ? 'dark' : 'light'; }
function readPalette(): Palette {
  const p = document.documentElement.dataset.palette;
  return PALETTES.find((x) => x.id === p)?.id ?? 'parchment';
}

function save(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* storage may be unavailable */ }
}

function apply() {
  // The browser's toolbar color follows the header color of the current theme.
  const chrome = getComputedStyle(document.documentElement).getPropertyValue('--chrome').trim();
  if (chrome) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', chrome);
  listeners.forEach((l) => l());
}

export function setMode(m: Mode) {
  document.documentElement.dataset.mode = m;
  save(MODE_KEY, m);
  apply();
}

export function setPalette(p: Palette) {
  document.documentElement.dataset.palette = p;
  save(PALETTE_KEY, p);
  apply();
}

function subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; }

/** The current dark/light mode and color theme. Saved on this device. */
export function useTheme(): { mode: Mode; palette: Palette } {
  const mode = useSyncExternalStore(subscribe, readMode, () => 'light' as Mode);
  const palette = useSyncExternalStore(subscribe, readPalette, () => 'parchment' as Palette);
  return { mode, palette };
}
