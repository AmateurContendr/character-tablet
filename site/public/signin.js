// "Sign in": asks for a Dragon Tablet server's name or address, checks that one answers there, and goes to its own
// sign-in. Names are looked up in this site's own list (worker/index.js).
// This page never sees an email, a password or an account. What it opens comes only from what the person types or from
// this browser's memory, never from a link to this page, so nobody can use it to send people to a site of their choice.
(() => {
  const KEY = 'dragon-tablet-server';
  const opener = document.getElementById('sign-in');
  if (!opener || !window.HTMLDialogElement) return;

  // The last server that worked: { label: what the person typed, host: where it is }.
  const recall = () => {
    let saved = null;
    try {
      saved = localStorage.getItem(KEY);
      const known = JSON.parse(saved);
      if (known?.label && known?.host) return known;
    } catch { /* private window, or saved before servers had names */ }
    return saved && !saved.startsWith('{') ? { label: saved, host: saved } : null;
  };
  const remember = (known) => {
    try { if (known) localStorage.setItem(KEY, JSON.stringify(known)); else localStorage.removeItem(KEY); } catch { /* private window */ }
  };

  // What was typed -> { label, host } or { error }. Without a dot, colon or slash it's a name.
  async function resolve(typed) {
    const text = typed.trim();
    if (!text) return { error: 'Type your server’s name first.' };
    if (/[.:/@]/.test(text)) {
      const { host, error } = read(text);
      return error ? { error } : { label: host, host };
    }
    try {
      const reply = await fetch(`/api/names/${encodeURIComponent(text)}`, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
      if (reply.status === 404) return { error: `There’s no server named “${text}”. Check the spelling, or ask your DM.` };
      const { name, address } = await reply.json();
      if (reply.ok && name && address) return { label: name, host: address };
    } catch { /* offline, or the list is down */ }
    return { error: 'Couldn’t look up that name just now. Try again, or type your server’s full address.' };
  }

  // A typed address -> { host } or { error }. Always https, and only the host is kept: no path, no user name.
  function read(typed) {
    const text = typed.trim();
    if (/\/api\/join\/|#\/invite\//.test(text)) {
      return { error: 'That’s an invite link. Open it in your browser to join, then use Sign in next time.' };
    }
    let url;
    try { url = new URL('https://' + text.replace(/^https?:\/\//i, '')); } catch { url = null; }
    if (!url || /\s/.test(text) || url.username || url.password) {
      return { error: 'That doesn’t look like an address. It should look like tablet.example.com.' };
    }
    const name = url.hostname;
    if (/^[\d.]+$|^\[/.test(name) || !name.includes('.') || /\.(local|lan|home|internal|localhost)$/.test(name)) {
      return { error: 'That’s a home network address, which this page can’t reach. On that network, type it in your browser’s address bar, starting with http://.' };
    }
    return { host: url.host };
  }

  // Every server answers this one question, also to people who aren't invited (backend/app/api/join.py).
  async function isServer(host) {
    try {
      const reply = await fetch(`https://${host}/api/join/hello`, {
        credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000),
      });
      return reply.ok && (await reply.json()).app === 'dragon-tablet';
    } catch {
      return false;
    }
  }

  const dialog = document.createElement('dialog');
  dialog.className = 'signin';
  dialog.setAttribute('aria-labelledby', 'signin-title');
  dialog.innerHTML = `
    <form novalidate>
      <h2 id="signin-title">Sign in to your server</h2>
      <div class="known" hidden>
        <button type="button" class="button go"></button>
        <button type="button" class="link forget">Forget this server</button>
      </div>
      <label for="server">Enter your server’s name</label>
      <input id="server" type="text" autocomplete="off" autocapitalize="none" spellcheck="false"
        placeholder="my-server" aria-describedby="server-note server-status">
      <p class="note" id="server-note">Ask your DM for it. The server’s full address works too.</p>
      <p class="status" id="server-status" role="status"></p>
      <div class="actions">
        <button type="submit" class="button">Continue</button>
        <button type="button" class="button quiet close">Cancel</button>
      </div>
    </form>`;
  document.body.append(dialog);
  const find = (selector) => dialog.querySelector(selector);
  const input = find('input');
  const status = find('.status');
  let attempt = 0; // a check that finishes after the box was closed or changed no longer counts

  function say(text, bad = false) {
    status.textContent = text;
    status.classList.toggle('bad', bad);
    input.setAttribute('aria-invalid', String(bad));
  }
  function busy(on) {
    for (const b of dialog.querySelectorAll('.go, [type=submit]')) b.disabled = on;
  }
  function stop() { attempt += 1; busy(false); }
  function showKnown() {
    const known = recall();
    find('.known').hidden = !known;
    find('.go').textContent = known ? `Continue to ${known.label}` : '';
    find('label').textContent = known ? 'Or enter another server’s name' : 'Enter your server’s name';
  }

  async function connect(typed, known = null) {
    const mine = ++attempt;
    busy(true);
    say(`Looking for ${known ? known.label : typed.trim() || 'your server'}…`);
    let target = known ?? await resolve(typed);
    let found = !target.error && await isServer(target.host);
    if (known && !found && known.label !== known.host) { // the name may have moved to a new address
      target = await resolve(known.label);
      found = !target.error && await isServer(target.host);
    }
    if (mine !== attempt) return;
    busy(false);
    if (target.error) { say(target.error, true); input.focus(); return; }
    if (!found) {
      say(`No Dragon Tablet server answered at ${target.host}. It may be off. Check the spelling, or ask your DM.`, true);
      return;
    }
    remember(target);
    say(`Found it. Opening ${target.host}…`);
    location.assign(`https://${target.host}/api/auth/enter`);
  }

  opener.addEventListener('click', () => {
    stop();
    say('');
    input.value = '';
    showKnown();
    dialog.showModal();
    (recall() ? find('.go') : input).focus();
  });
  find('form').addEventListener('submit', (event) => { event.preventDefault(); connect(input.value); });
  find('.go').addEventListener('click', () => connect('', recall()));
  find('.forget').addEventListener('click', () => { stop(); remember(''); showKnown(); say('Forgotten.'); input.focus(); });
  find('.close').addEventListener('click', () => dialog.close());
  input.addEventListener('input', () => { stop(); say(''); });
  dialog.addEventListener('close', stop);
  window.addEventListener('pageshow', (event) => { if (event.persisted) dialog.close(); }); // back from the server
})();
