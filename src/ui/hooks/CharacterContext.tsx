import { createContext, use } from 'react';
import type { CharacterHandle } from './data';

export const CharacterContext = createContext<CharacterHandle | null>(null);

export function useChar(): CharacterHandle {
  const c = use(CharacterContext);
  if (!c) throw new Error('useChar must be used inside a character route');
  return c;
}
