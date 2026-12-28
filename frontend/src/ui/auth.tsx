import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, invalidate, onSignedOut, post } from '@/api/client';
import { leaveGate } from '@/api/gate';
import type { Me, MyCampaign } from '@/api/types';

interface AuthState {
  /** undefined while checking, null when signed out. */
  me: Me | null | undefined;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  membership: (cid: number | null) => MyCampaign | undefined;
  isAnyDm: boolean;
}

/** The PWA cache for map images (see vite.config.ts). */
export const MAP_IMAGE_CACHE = 'map-images';

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const refresh = useCallback(async () => {
    try { setMe(await api<Me | null>('/api/auth/me')); } catch { setMe(null); }
  }, []);
  useEffect(() => {
    let alive = true;
    api<Me | null>('/api/auth/me').then((m) => alive && setMe(m), () => alive && setMe(null));
    return () => { alive = false; };
  }, []);
  useEffect(() => onSignedOut(() => setMe(null)), []);
  const signOut = useCallback(async () => {
    await post('/api/auth/logout').catch(() => undefined);
    // Map images kept for offline use are the user's own data: don't leave them on a shared device.
    if (typeof caches !== 'undefined') await caches.delete(MAP_IMAGE_CACHE).catch(() => undefined);
    if (me?.gate) { // or Cloudflare would sign them straight back in
      leaveGate();
      return new Promise<void>(() => undefined); // this page is on its way out: nothing after signing out should run
    }
    setMe(null);
    invalidate();
  }, [me]);
  const membership = useCallback((cid: number | null) => me?.campaigns.find((c) => c.id === cid), [me]);
  const isAnyDm = !!me?.campaigns.some((c) => c.role === 'dm');
  return <Ctx.Provider value={{ me, refresh, signOut, membership, isAnyDm }}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
