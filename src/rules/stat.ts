/** A computed number with its breakdown and optional user override. */
import type { Override } from '@/model/sheet';

export interface StatPart { label: string; value: number }

export interface Stat {
  id: string;
  /** Final value after override. */
  value: number;
  /** Computed value before override. */
  computed: number;
  parts: StatPart[];
  override?: Override;
}

export function makeStat(id: string, parts: StatPart[], overrides: Record<string, Override>): Stat {
  const computed = parts.reduce((n, p) => n + p.value, 0);
  const override = overrides[id];
  let value = computed;
  if (override?.mode === 'set') value = override.value;
  else if (override?.mode === 'bonus') value = computed + override.value;
  return { id, value, computed, parts: parts.filter((p) => p.value !== 0 || p.label === 'Base'), override };
}

export const signed = (n: number) => (n >= 0 ? `+${n}` : `−${Math.abs(n)}`);
