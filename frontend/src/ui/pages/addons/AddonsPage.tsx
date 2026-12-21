import { Link, useParams } from 'react-router-dom';
import { patch, useMutation, useQuery } from '@/api/client';
import { ErrorText, Loading } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';
import { PageHeader } from '@/ui/components/PageHeader';
import { ADDON_CATEGORIES, type Addon } from './api';

/**
 * The Add-ons page (DM): a small marketplace of optional tools. Switch one on and it appears in the side menu for
 * you and (unless hidden) your players. Nothing is downloaded: the tools are part of the app, and what they show
 * (pictures, menus) is your own upload, kept with this campaign.
 */
export default function AddonsPage() {
  const cid = Number(useParams().cid);
  const { data, error } = useQuery<Addon[]>(`/api/campaigns/${cid}/addons`);
  const { run, busy, error: saveError } = useMutation();
  const set = (key: string, body: Partial<Addon>) => run(() => patch(`/api/campaigns/${cid}/addons/${key}`, body));
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  return (
    <div>
      <PageHeader title="Add-ons" subtitle="Optional tools for campaigns that need them. Switched-on add-ons appear in the side menu." />
      <ErrorText>{saveError}</ErrorText>
      {ADDON_CATEGORIES.map((category) => {
        const entries = data.filter((a) => (ADDON_CATEGORIES.includes(a.category) ? a.category : 'Misc.') === category);
        if (!entries.length) return null;
        return (
          <section key={category} aria-label={category} className="mb-6">
            <h2 className="mb-3 font-display text-xl font-semibold">{category}</h2>
            <ul className="grid gap-3 md:grid-cols-2">
              {entries.map((a) => (
                <li key={a.key} className="card flex flex-col gap-3 p-4">
                  <div className="flex items-start gap-3">
                    <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-accent text-accent-ink"><Icon name={a.icon} size={26} /></span>
                    <div className="min-w-0">
                      <h3 className="font-display text-lg font-semibold">{a.name}</h3>
                      <p className="font-semibold">{a.summary}</p>
                    </div>
                    {a.enabled && <span className="chip ml-auto shrink-0">On</span>}
                    {!a.enabled && a.needs_pack && <span className="chip ml-auto shrink-0">From a content pack</span>}
                  </div>
                  <p className="text-ink-soft">{a.description}</p>
                  {a.enabled && !a.ready && <p className="text-sm font-semibold">Set it up: open it and upload your file.</p>}
                  {a.enabled && a.locked && <p className="text-sm font-semibold">None of this campaign’s content packs includes it any more. It stays on until you switch it off.</p>}
                  <div className="mt-auto flex flex-wrap items-center gap-2">
                    <button type="button" className={`btn ${a.enabled ? '' : 'btn-primary'}`} disabled={busy} aria-pressed={a.enabled}
                      onClick={() => void set(a.key, { enabled: !a.enabled })}>
                      {a.enabled ? 'Switch off' : 'Switch on'}
                    </button>
                    {a.enabled && <Link className="btn btn-primary" to={`/c/${cid}/dm/addons/${a.key}`}>Open</Link>}
                    {a.enabled && !a.for_players && <span className="text-sm text-ink-soft">For the DM only</span>}
                    {a.enabled && a.for_players && (
                      <label className="flex min-h-[44px] items-center gap-2">
                        <input type="checkbox" className="h-5 w-5" checked={a.visible_to_players} disabled={busy}
                          onChange={(e) => void set(a.key, { visible_to_players: e.target.checked })} />
                        Enable for Players
                      </label>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <p className="mt-4 text-sm text-ink-soft">
        Add-on content you upload (images, menus) is your own data, stored with this campaign on your server. It is never part of the app's source code.
      </p>
    </div>
  );
}
