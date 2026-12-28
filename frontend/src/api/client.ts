import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { API_BASE } from '@/config';
import { passGate } from './gate';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function detail(body: unknown): string {
  if (body && typeof body === 'object' && 'detail' in body) {
    const d = (body as { detail: unknown }).detail;
    if (typeof d === 'string') return d;
    if (Array.isArray(d)) return d.map((e) => (e && typeof e === 'object' && 'msg' in e ? String(e.msg) : String(e))).join('; ');
  }
  return 'Request failed';
}

/** Called when the back end says the session is missing or expired (HTTP 401). */
const signedOutListeners = new Set<() => void>();
export function onSignedOut(fn: () => void) { signedOutListeners.add(fn); return () => { signedOutListeners.delete(fn); }; }

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(API_BASE + path, {
    ...rest,
    credentials: 'same-origin',
    redirect: 'manual', // the API never redirects; a Cloudflare gate does when its sign-in has run out
    headers: {
      // Required by the back end on every change; other sites can't send it, which blocks cross-site requests.
      'X-Character-Tablet': '1',
      ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...((rest.headers as Record<string, string> | undefined) ?? {}),
    },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (res.type === 'opaqueredirect') {
    if (passGate()) return new Promise<T>(() => undefined); // this page is on its way out
    throw new ApiError(401, 'Your sign-in has run out. Reload the page to sign in again.');
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (res.status === 401 && !path.startsWith('/api/auth/')) signedOutListeners.forEach((fn) => fn());
  if (!res.ok) throw new ApiError(res.status, detail(body));
  return body as T;
}

export const post = <T = unknown>(path: string, json?: unknown) => api<T>(path, { method: 'POST', json: json ?? {} });
export const patch = <T = unknown>(path: string, json: unknown) => api<T>(path, { method: 'PATCH', json });
export const put = <T = unknown>(path: string, json: unknown) => api<T>(path, { method: 'PUT', json });
export const del = (path: string) => api(path, { method: 'DELETE' });

// --- A tiny cache-free query layer: every mutation bumps a global version and all queries refetch. ---------
let version = 0;
const subs = new Set<() => void>();
export function invalidate() { version += 1; subs.forEach((s) => s()); }
function useVersion() {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => version);
}

export function useQuery<T>(path: string | null, opts: { pollMs?: number } = {}) {
  const v = useVersion();
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) return;
    let alive = true;
    api<T>(path)
      .then((data) => alive && setState({ data, loading: false }))
      .catch((e: Error) => alive && setState((s) => ({ ...s, error: e.message, loading: false })));
    return () => { alive = false; };
  }, [path, v, tick]);
  useEffect(() => {
    if (!opts.pollMs) return;
    const id = setInterval(() => { if (document.visibilityState === 'visible') setTick((t) => t + 1); }, opts.pollMs);
    return () => clearInterval(id);
  }, [opts.pollMs]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

/** Run a mutation, then refresh every query. Returns [run, busy, error]. */
export function useMutation() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true); setError('');
    try {
      const out = await fn();
      invalidate();
      return out;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { run, busy, error, clearError: () => setError('') };
}
