// What a server name and a server address may look like.

// Names nobody can take, and names the owner took away. A name added here stops working at once.
export const BLOCKED = new Set([
  'about', 'account', 'accounts', 'admin', 'api', 'app', 'billing', 'cloudflare', 'demo', 'download', 'dragon-tablet',
  'dragontablet', 'example', 'github', 'google', 'help', 'home', 'host', 'install', 'legal', 'login', 'mail', 'name',
  'official', 'owner', 'privacy', 'security', 'server', 'sign-in', 'signin', 'support', 'test', 'www',
]);

// "Grik & Friends" -> "grik-friends", so a name works however it's typed. '' when it can't be a name.
export function cleanName(typed) {
  if (typeof typed !== 'string' || typed.length > 60) return '';
  const name = typed.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return /^[a-z0-9-]{3,30}$/.test(name) ? name : '';
}

// A public host name, with a port if it has one. '' for anything else (IP addresses, home networks, this site).
export function cleanAddress(typed) {
  if (typeof typed !== 'string' || typed.length > 260) return '';
  let url;
  try { url = new URL(`https://${typed.trim().toLowerCase()}/`); } catch { return ''; }
  const host = url.hostname;
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return '';
  if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(host)) return '';
  if (/\.(local|lan|home|internal|localhost|test|invalid|arpa|workers\.dev)$/.test(host)) return '';
  if (host === 'dragontablet.com' || host === 'www.dragontablet.com') return '';
  return url.host;
}
