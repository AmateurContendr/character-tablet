/** Identity and time helpers shared by the model. Injected so tests and Run B sync stay deterministic. */
export interface Clock {
  /** Milliseconds since epoch, strictly increasing per device. */
  now(): number;
  deviceId: string;
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  // Fallback for very old browsers.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Wall clock that never goes backwards on this device (protects LWW ordering from clock skew). */
export function monotonicClock(deviceId: string, base: () => number = Date.now): Clock {
  let last = 0;
  return {
    deviceId,
    now() {
      const t = Math.max(base(), last + 1);
      last = t;
      return t;
    },
  };
}

/** Deterministic clock for tests. */
export function fakeClock(deviceId = 'device-test', start = 1_000): Clock {
  let t = start;
  return { deviceId, now: () => ++t };
}
