import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, post, useMutation } from '@/api/client';
import type { Campaign } from '@/api/types';
import { PageHeader } from '@/ui/components/PageHeader';
import { ErrorText, FileButton, JsonFileButton } from '@/ui/components/common';
import { useAuth } from '@/ui/auth';

/** Create New Campaign: start an empty campaign, import a campaign file, or restore an export ZIP.
 *  Reached from the "Create New Campaign" button at the top right of the Campaign Library. */
export default function NewCampaignPage() {
  const [name, setName] = useState('');
  const m = useMutation();
  const nav = useNavigate();
  const { refresh } = useAuth();
  return (
    <div className="space-y-4">
      <PageHeader
        title="Create New Campaign"
        subtitle="Start an empty campaign, or bring one in from a file. You become its DM."
        actions={<Link className="btn" to="/">Back to Campaign Library</Link>}
      />
      <section className="card space-y-3 p-4" aria-labelledby="new-h">
        <h2 id="new-h" className="font-display text-lg font-semibold">Start an empty campaign</h2>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
          e.preventDefault();
          void m.run(() => post<Campaign>('/api/campaigns', { name })).then(async (c) => { if (c) { await refresh(); nav(`/c/${c.id}/dm`); } });
        }}>
          <div className="min-w-[12rem] flex-1">
            <label className="label" htmlFor="new-campaign">Start an empty campaign named</label>
            <input id="new-campaign" className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <button className="btn btn-primary" disabled={!name.trim() || m.busy}>Create campaign</button>
        </form>
        <div className="border-t border-rule pt-3">
          <p className="mb-2 text-sm">
            …or <strong>import one</strong> from a campaign file (made by <em>Export campaign</em> in Campaign settings, or
            written by hand as described in <code>docs/campaign-import.md</code>). You become its DM; it stays private on this server.
          </p>
          <JsonFileButton label="Import a campaign file" disabled={m.busy} onData={(json) =>
            void m.run(() => post<Campaign>('/api/campaigns/import', json)).then(async (c) => { if (c) { await refresh(); nav(`/c/${c.id}/dm`); } })} />
        </div>
        <div className="border-t border-rule pt-3">
          <p className="mb-2 text-sm">
            <strong>Restore an export:</strong> the ZIP made by <em>Export my data</em> in Account settings brings back every
            campaign in it, with its maps and pins, and your characters. Maps may contain copyrighted artwork: keep exports for personal use.
          </p>
          <FileButton label="Restore from an export ZIP" accept=".zip,application/zip" disabled={m.busy} onFile={(f) =>
            void m.run(async () => {
              const fd = new FormData();
              fd.append('file', f);
              return api<Campaign[]>('/api/account/import', { method: 'POST', body: fd });
            }).then(async (made) => { if (made?.length) { await refresh(); nav(made.length === 1 ? `/c/${made[0]!.id}/dm` : '/'); } })} />
        </div>
      </section>
      <ErrorText>{m.error}</ErrorText>
    </div>
  );
}
