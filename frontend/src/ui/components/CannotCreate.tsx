/** Shown where a campaign would be created or imported, to an account an Admin hasn't allowed to. */
export function CannotCreate() {
  return (
    <section className="card space-y-2 p-4" aria-labelledby="not-dm-h">
      <h2 id="not-dm-h" className="font-display text-lg font-semibold">You can’t create campaigns yet</h2>
      <p>Ask an Admin of this server to let your account create campaigns. You can still join other people’s campaigns.</p>
      <p className="text-sm text-ink-soft">
        Do you run this server? Make your own account an Admin: double-click <code>manage-accounts.bat</code> on Windows, or run{' '}
        <code className="break-all">/opt/dragon-tablet/deploy/linux/accounts.sh</code> on a Linux server. Then reload this page.
      </p>
    </section>
  );
}
