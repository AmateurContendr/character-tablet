import { useState } from 'react';
import { patch, useMutation, useQuery } from '@/api/client';
import type { AdminAccount } from '@/api/types';
import { ErrorText, Loading, Section } from '@/ui/components/common';

/** The Admin tab of Account settings (Admins only): which accounts on this server can create campaigns. */
export function AdminPanel() {
  const { data, error } = useQuery<AdminAccount[]>('/api/admin/accounts');
  const m = useMutation();
  const [find, setFind] = useState('');
  const needle = find.trim().toLowerCase().replace(/^#/, '');
  const rows = (data ?? []).filter((a) =>
    !needle || a.username.toLowerCase().includes(needle) || a.display_name.toLowerCase().includes(needle) || String(a.user_id) === needle);
  return (
    <Section title={data ? `Accounts on this server (${data.length})` : 'Accounts on this server'}>
      <p className="text-sm text-ink-soft">
        Whoever creates or imports a campaign is its DM, so tick the people who should run their own. Players and Co-DMs
        don’t need this: a campaign’s DM adds them.
        If you untick someone, they keep the campaigns they already run but can’t start new ones.
      </p>
      <ErrorText>{error || m.error}</ErrorText>
      {!data ? !error && <Loading /> : <>
        {data.length > 8 && (
          <div className="mt-3 max-w-sm">
            <label className="label" htmlFor="admin-find">Find an account</label>
            <input id="admin-find" type="search" autoCapitalize="none" spellCheck={false} className="field mt-1" value={find}
              placeholder="User name or ID" onChange={(e) => setFind(e.target.value)} />
          </div>
        )}
        <ul className="mt-2 divide-y divide-rule" aria-label="Accounts">
          {rows.map((a) => (
            <li key={a.user_id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="truncate font-semibold">{a.username}</p>
                <p className="truncate text-sm text-ink-soft">
                  {a.display_name && a.display_name !== a.username && <>{a.display_name} · </>}ID #{a.user_id}
                </p>
              </div>
              {a.is_admin ? <span className="flex min-h-11 shrink-0 items-center font-semibold">Admin</span> : (
                <label className="flex min-h-11 shrink-0 cursor-pointer items-center gap-2 font-semibold">
                  <input type="checkbox" role="switch" className="h-6 w-6 accent-[var(--accent)]" checked={a.can_create} disabled={m.busy}
                    aria-label={`${a.username} can create campaigns`}
                    onChange={(e) => { const can_create = e.target.checked; void m.run(() => patch(`/api/admin/accounts/${a.user_id}`, { can_create })); }} />
                  Can create campaigns
                </label>
              )}
            </li>
          ))}
        </ul>
        {!rows.length && <p className="py-2 text-ink-soft">No account matches.</p>}
      </>}
      <p className="mt-3 text-sm text-ink-soft">New Admins are added on the server itself, with its account tool, not here.</p>
    </Section>
  );
}
