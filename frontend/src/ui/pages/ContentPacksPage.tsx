import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, del, patch, post, useMutation, useQuery } from '@/api/client';
import type { Campaign } from '@/api/types';
import { useAuth } from '@/ui/auth';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { ErrorText, FileButton, Loading, Section } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';
import { PageHeader } from '@/ui/components/PageHeader';
import { download, FILE_TYPES, importFile } from '@/ui/components/tabletFiles';

type Pack = {
  key: string; name: string; types: string[]; bytes: number | null; installed_at: string; disabled: boolean;
};
const endpoint = '/api/compendium/installations';
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

// SQLite returns stored UTC timestamps without the timezone suffix.
function displayDate(value: string) {
  return date.format(new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : value + 'Z'));
}

function size(bytes: number | null) {
  if (bytes === null) return 'Unavailable';
  if (bytes < 1024) return bytes + ' B';
  return bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB';
}

/** Imported campaigns are exportable too; show each DM campaign only once. */
function CampaignFiles({ rows, imported, busy, onExport }: {
  rows: Campaign[]; imported: boolean; busy: boolean; onExport: (campaign: Campaign) => void;
}) {
  const title = imported ? 'Imported campaigns' : 'Other exportable campaigns';
  return (
    <Section title={`${title} (${rows.length})`}>
      <div className="overflow-x-auto">
        <table aria-label={title} className="w-full text-left text-sm">
          <thead className="text-ink-soft">
            <tr>
              <th scope="col" className="py-2 pr-3">Campaign name</th>
              {imported && <th scope="col" className="py-2 pr-3">Date imported</th>}
              <th scope="col" className="py-2">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(c => (
              <tr key={c.id} className="border-t border-rule">
                <th scope="row" className="max-w-56 break-words py-2 pr-3">{c.name}</th>
                {imported && <td className="pr-3"><time dateTime={c.imported_at!}>{displayDate(c.imported_at!)}</time></td>}
                <td className="py-1">
                  <div className="flex flex-wrap gap-1">
                    <Link className="btn" to={`/c/${c.id}/dm`} aria-label={`Open ${c.name}`}>Open</Link>
                    <button type="button" className="btn" disabled={busy} onClick={() => onExport(c)} aria-label={`Export ${c.name}`}>
                      <Icon name="download" size={18} /> Export
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={imported ? 3 : 2} className="border-t border-rule py-4 text-ink-soft">
              {imported ? 'No recorded campaign imports.' : 'No other campaigns to export.'}
            </td></tr>}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

export default function ContentPacksPage() {
  const { data, error } = useQuery<Pack[]>(endpoint);
  const campaigns = useQuery<Campaign[]>('/api/campaigns');
  const exportable = campaigns.data?.filter(c => c.role === 'dm') ?? [];
  const { me, refresh } = useAuth();
  const save = useMutation();
  const [selected, select] = useState<Pack | null>(null);
  const [message, report] = useState('');
  const [demoId, setDemoId] = useState<number | null>(null);
  const upload = (file: File) => {
    report('');
    void save.run(() => importFile(file)).then(result => {
      if (!result) return;
      if (result.kind === 'pack') report(`Installed ${result.pack?.name ?? file.name}.`);
      else if (result.kind === 'book') report(`Added ${result.book?.title ?? file.name} to Library › My books. Only you can read it.`);
      else {
        report('Imported a campaign or backup. Find it on Home.');
        void refresh();
      }
    });
  };
  function uploadCampaign(file: File) {
    report('');
    const fd = new FormData();
    fd.append('file', file);
    void save.run(() => api<Campaign>('/api/account/import-campaign', { method: 'POST', body: fd })).then(result => {
      if (result) {
        report(`Imported ${result.name}.`);
        void refresh();
      }
    });
  }
  function exportCampaign(campaign: Campaign) {
    report('');
    void save.run(() => download(`/api/campaigns/${campaign.id}/file`, `campaign${FILE_TYPES.campaign}`));
  }
  function change(pack: Pack, remove: boolean) {
    if (remove && !window.confirm(`Delete ${pack.name} from your account? You will need the file to reinstall it. Campaigns using it keep their copy.`)) return;
    select(null);
    report('');
    const key = encodeURIComponent(pack.key);
    void save.run(async () => {
      if (remove) await del('/api/compendium/packs/' + key);
      else await patch(endpoint + '/' + key, { disabled: !pack.disabled });
      report(`${pack.name} ${remove ? 'deleted' : pack.disabled ? 'enabled' : 'disabled'}.`);
    });
  }
  return (
    <div className="space-y-4">
      <PageHeader title="Content" subtitle="Import and export campaigns or manage your content packs."
        actions={<Link className="btn" to="/">Back to home</Link>} />
      <div className="flex flex-wrap gap-2">
        <FileButton label="Upload content pack" accept=".tabletpack,.bookpack,.json,.zip" className="btn btn-primary" disabled={save.busy} onFile={upload}>
          <Icon name="upload" size={18} /> Upload content pack
        </FileButton>
        {me?.can_create && <FileButton label="Upload campaign" accept=".tablet,.json,.zip" className="btn btn-primary" disabled={save.busy} onFile={uploadCampaign}>
          <Icon name="upload" size={18} /> Upload campaign
        </FileButton>}
      </div>
      {me?.can_create && <Section title="Demo campaign pack">
        <p className="text-sm text-ink-soft">Explore The Gullwater Reach with three demo players, a map and a ready-to-run encounter. Installing creates a separate campaign.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {demoId ? <Link className="btn btn-primary" to={`/c/${demoId}/dm/settings`}>Open demo campaign</Link> :
            <button className="btn" disabled={save.busy} onClick={() => void save.run(async () => {
              const demo = await post<{ id: number }>('/api/campaigns/demo-pack');
              await refresh();
              setDemoId(demo.id);
            })}>Install demo campaign</button>}
        </div>
      </Section>}
      <ErrorText>{error}</ErrorText>
      <ErrorText>{save.error}</ErrorText>
      {message && <p role="status">{message}</p>}
      {!data && !error && <Loading />}
      {data && [false, true].map(disabled => {
        const title = disabled ? 'Disabled packs' : 'Enabled packs';
        const rows = data.filter(p => p.disabled === disabled);
        return (
          <Section key={title} title={`${title} (${rows.length})`}>
            <div className="overflow-x-auto">
              <table aria-label={title} className="w-full text-left text-sm">
                <thead className="text-ink-soft">
                  <tr>{['Pack name', 'Pack type', 'Size', 'Date installed', 'Actions'].map(h =>
                    <th scope="col" key={h} className="py-2 pr-3">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {rows.map(pack => (
                    <tr key={pack.key} className="border-t border-rule">
                      <th scope="row" className="max-w-56 break-words py-2 pr-3">{pack.name}</th>
                      <td className="pr-3">{pack.types.join(', ') || 'General'}</td>
                      <td className="whitespace-nowrap pr-3 tabular-nums">{size(pack.bytes)}</td>
                      <td className="pr-3"><time dateTime={pack.installed_at}>{date.format(new Date(pack.installed_at))}</time></td>
                      <td><button type="button" className="btn btn-ghost" disabled={save.busy} aria-haspopup="dialog"
                        aria-label={`Actions for ${pack.name}`} onClick={() => select(pack)}><Icon name="menu" /></button></td>
                    </tr>
                  ))}
                  {!rows.length && <tr><td colSpan={5} className="border-t border-rule py-4 text-ink-soft">No {title.toLowerCase()}.</td></tr>}
                </tbody>
              </table>
            </div>
          </Section>
        );
      })}
      <ErrorText>{campaigns.error}</ErrorText>
      {!campaigns.data && !campaigns.error && <Loading what="Loading campaigns" />}
      {campaigns.data && <>
        <CampaignFiles rows={exportable.filter(c => !!c.imported_at)} imported busy={save.busy} onExport={exportCampaign} />
        <CampaignFiles rows={exportable.filter(c => !c.imported_at)} imported={false} busy={save.busy} onExport={exportCampaign} />
      </>}
      <p className="text-sm text-ink-soft">Keep exports and content packs for personal use. Campaigns already using a pack keep their copy when you disable or delete it.</p>
      <BottomSheet open={!!selected} title={selected?.name ?? 'Pack actions'} onClose={() => select(null)}>
        {selected && <div className="flex flex-wrap gap-3">
          <button type="button" className="btn" onClick={() => change(selected, false)}>{selected.disabled ? 'Enable' : 'Disable'}</button>
          <button type="button" className="btn text-bad" onClick={() => change(selected, true)}>Delete</button>
        </div>}
      </BottomSheet>
    </div>
  );
}
