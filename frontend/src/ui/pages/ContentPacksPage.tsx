import { useState } from 'react';
import { Link } from 'react-router-dom';
import { del, patch, useMutation, useQuery } from '@/api/client';
import { useAuth } from '@/ui/auth';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { ErrorText, FileButton, Loading, Section } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';
import { PageHeader } from '@/ui/components/PageHeader';
import { importFile } from '@/ui/components/tabletFiles';

type Pack = {
  key: string; name: string; types: string[]; bytes: number | null; installed_at: string; disabled: boolean;
};
const endpoint = '/api/compendium/installations';
const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

function size(bytes: number | null) {
  if (bytes === null) return 'Unavailable';
  if (bytes < 1024) return bytes + ' B';
  return bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB';
}

export default function ContentPacksPage() {
  const { data, error } = useQuery<Pack[]>(endpoint);
  const { refresh } = useAuth();
  const save = useMutation();
  const [selected, select] = useState<Pack | null>(null);
  const [message, report] = useState('');
  const upload = (file: File) => {
    report('');
    void save.run(() => importFile(file)).then(result => {
      if (!result) return;
      if (result.kind === 'pack') report(`Installed ${result.pack?.name ?? file.name}.`);
      else {
        report('Imported a campaign or backup. Find it on Home.');
        void refresh();
      }
    });
  };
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
      <PageHeader title="Content Packs" subtitle="Manage packs on your account. Campaigns already using a pack keep it when you disable or delete it."
        actions={<Link className="btn" to="/">Back to home</Link>} />
      <FileButton label="Upload content pack" accept=".tabletpack,.json,.zip" className="btn btn-primary" disabled={save.busy} onFile={upload}>
        <Icon name="upload" size={18} /> Upload content pack
      </FileButton>
      <ErrorText>{error || save.error}</ErrorText>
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
      <BottomSheet open={!!selected} title={selected?.name ?? 'Pack actions'} onClose={() => select(null)}>
        {selected && <div className="flex flex-wrap gap-3">
          <button type="button" className="btn" onClick={() => change(selected, false)}>{selected.disabled ? 'Enable' : 'Disable'}</button>
          <button type="button" className="btn text-bad" onClick={() => change(selected, true)}>Delete</button>
        </div>}
      </BottomSheet>
    </div>
  );
}
