// Servers behind a Cloudflare Access gate (docs/cloudflare-tunnel.md): Cloudflare signs people in, not the app.

const LAST_TRY_KEY = 'gate-last-try';

/** The page the app is on, as a path. */
const here = () => window.location.hash.slice(1) || '/';

/**
 * Go through the gate and come back to this page. Reloading isn't enough: an installed app opens from its saved copy,
 * which never reaches the gate, so this opens a page of the server. False if that was just tried and didn't help.
 */
export function passGate(): boolean {
  try {
    if (Date.now() - Number(sessionStorage.getItem(LAST_TRY_KEY) ?? 0) < 15_000) return false;
    sessionStorage.setItem(LAST_TRY_KEY, String(Date.now()));
  } catch { /* storage may be unavailable */ }
  window.location.assign(`/api/auth/enter?to=${encodeURIComponent(here())}`);
  return true;
}

/** Sign out at the gate, which then asks for an email again. `to` is the page to open after that. */
export function leaveGate(to = '/') {
  const back = `${window.location.origin}/api/auth/enter?to=${encodeURIComponent(to)}`;
  window.location.assign(`/cdn-cgi/access/logout?returnTo=${encodeURIComponent(back)}`);
}
