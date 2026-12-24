/** Shown where a campaign would be created or imported, to an account that isn't a DM on this server. */
export function NotADm() {
  return (
    <section className="card space-y-2 p-4" aria-labelledby="not-dm-h">
      <h2 id="not-dm-h" className="font-display text-lg font-semibold">Only DMs can create campaigns</h2>
      <p>Ask an Admin of this server to make your account a DM. You can still join campaigns as a player.</p>
      <p className="text-sm text-ink-soft">
        Do you run this server? Make your own account an Admin: double-click <code>manage-accounts.bat</code> on Windows, or run{' '}
        <code className="break-all">/opt/dragon-tablet/deploy/linux/accounts.sh</code> on a Linux server. Then reload this page.
      </p>
    </section>
  );
}
