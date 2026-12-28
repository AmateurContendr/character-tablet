// "Sign in": asks for a Dragon Tablet server's address, checks that one answers there, and goes to its own sign-in.
// This page never sees an email, a password or an account. The address comes only from what the person types or from
// this browser's memory, never from a link to this page, so nobody can use it to send people to a site of their choice.
(() => {
  const KEY = 'dragon-tablet-server';
  const opener = document.getElementById('sign-in');
  if (!opener || !window.HTMLDialogElement) return;

  const recall = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
  const remember = (host) => {
    try { if (host) localStorage.setItem(KEY, host); else localStorage.removeItem(KEY); } catch { /* private window */ }
  };

  // What was typed -> { host } or { error }. Always https, and only the host is kept: no path, no user name.
  function read(typed) {
    const text = typed.trim();
    if (!text) return { error: 'Type your server’s address first.' };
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
        <button type="button" class="link forget">Forget this address</button>
      </div>
      <label for="server">Enter your server’s address</label>
      <input id="server" type="text" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false"
        placeholder="tablet.example.com" aria-describedby="server-note server-status">
      <p class="note" id="server-note">Your DM gave you this in your invite. You sign in on that server, not here.</p>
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
    const host = recall();
    find('.known').hidden = !host;
    find('.go').textContent = `Continue to ${host}`;
    find('label').textContent = host ? 'Or enter another server’s address' : 'Enter your server’s address';
  }

  async function connect(typed) {
    const { host, error } = read(typed);
    if (error) { say(error, true); input.focus(); return; }
    const mine = ++attempt;
    busy(true);
    say(`Looking for ${host}…`);
    const found = await isServer(host);
    if (mine !== attempt) return;
    busy(false);
    if (!found) {
      say(`No Dragon Tablet server answered at ${host}. Check the spelling. If it’s right, type it in your browser’s address bar instead, or ask your DM. Not every server can be found from here.`, true);
      return;
    }
    remember(host);
    say(`Found it. Opening ${host}…`);
    location.assign(`https://${host}/api/auth/enter`);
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
  find('.go').addEventListener('click', () => connect(recall()));
  find('.forget').addEventListener('click', () => { stop(); remember(''); showKnown(); say('Forgotten.'); input.focus(); });
  find('.close').addEventListener('click', () => dialog.close());
  input.addEventListener('input', () => { stop(); say(''); });
  dialog.addEventListener('close', stop);
  window.addEventListener('pageshow', (event) => { if (event.persisted) dialog.close(); }); // back from the server
})();
