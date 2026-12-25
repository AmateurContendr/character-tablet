import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, post, useMutation, useQuery } from '@/api/client';
import type { Campaign, PacksStatus } from '@/api/types';
import { CannotCreate } from '@/ui/components/CannotCreate';
import { PackChecklist } from '@/ui/components/PackChecklist';
import { PageHeader } from '@/ui/components/PageHeader';
import { ErrorText, FileButton } from '@/ui/components/common';
import { FILE_TYPES } from '@/ui/components/tabletFiles';
import { useAuth } from '@/ui/auth';

/** Create New Campaign: start an empty campaign or import a campaign file (.tablet).
 *  Reached from the "Create New Campaign" button on the Campaigns page. */
export default function NewCampaignPage() {
  const [name, setName] = useState('');
  const mine = useQuery<PacksStatus>('/api/compendium/packs').data?.packs.filter((p) => p.installed && !p.disabled);
  const [packs, setPacks] = useState<string[] | null>(null);
  const [template, setTemplate] = useState('');
  const templates = (mine ?? []).flatMap((p) => (p.templates ?? []).map((t) => ({ ...t, pack: p.name })));
  const picked = templates.find((t) => t.key === template);
  // Every installed pack is ticked until you change it.
  const chosen = packs ?? mine?.map((p) => p.key) ?? [];
  const m = useMutation();
  const nav = useNavigate();
  const { me, refresh } = useAuth();
  if (!me?.can_create) {
    return (
      <div className="space-y-4">
        <PageHeader title="Create New Campaign" actions={<Link className="btn" to="/campaigns">Back to Campaigns</Link>} />
        <CannotCreate />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <PageHeader
        title="Create New Campaign"
        subtitle="Start a campaign on the content packs you pick (or from a pack’s campaign template), or bring one in from a file. You become its DM. It uses platinum, gold, silver and copper coins, plus any your packs add."
        actions={<Link className="btn" to="/campaigns">Back to Campaigns</Link>}
      />
      <section className="card space-y-3 p-4" aria-labelledby="new-h">
        <h2 id="new-h" className="font-display text-lg font-semibold">Start an empty campaign</h2>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
          e.preventDefault();
          void m.run(() => post<Campaign>('/api/campaigns', { name, packs: chosen, template: template || null })).then(async (c) => { if (c) { await refresh(); nav(`/c/${c.id}/dm`); } });
        }}>
          <div className="min-w-[12rem] flex-1">
            <label className="label" htmlFor="new-campaign">Start an empty campaign named</label>
            <input id="new-campaign" className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          {templates.length > 0 && (
            <div className="min-w-[12rem] flex-1">
              <label className="label" htmlFor="new-template">Start from</label>
              <select id="new-template" className="field mt-1" value={template} onChange={(e) => setTemplate(e.target.value)}>
                <option value="">An empty campaign</option>
                {templates.map((t) => <option key={t.key} value={t.key}>{t.name} ({t.pack})</option>)}
              </select>
            </div>
          )}
          <button className="btn btn-primary" disabled={!name.trim() || m.busy}>Create campaign</button>
          {picked && (
            <p className="w-full text-sm">
              <strong>{picked.name}:</strong> {picked.description || 'sets the campaign up from its content pack.'} The campaign runs on {picked.pack} and the packs it includes.
            </p>
          )}
          {mine && <div className="w-full"><PackChecklist packs={mine} value={chosen} onChange={setPacks} disabled={m.busy} /></div>}
        </form>
        <div className="border-t border-rule pt-3">
          <p className="mb-2 text-sm">
            …or <strong>import one</strong> from a campaign file (<code>{FILE_TYPES.campaign}</code>, made by <em>Export campaign</em> in
            Campaign settings or Account settings, maps included). You become its DM; it stays private on this server. To restore a whole
            backup or add a content pack, use <Link className="underline" to="/account">Account settings › Import &amp; export</Link>.
          </p>
          <FileButton label="Import a campaign" accept=".tablet,.json" disabled={m.busy} onFile={(f) =>
            void m.run(() => {
              const fd = new FormData();
              fd.append('file', f);
              return api<Campaign>('/api/account/import-campaign', { method: 'POST', body: fd });
            }).then(async (c) => { if (c) { await refresh(); nav(`/c/${c.id}/dm`); } })} />
        </div>
      </section>
      <ErrorText>{m.error}</ErrorText>
    </div>
  );
}
