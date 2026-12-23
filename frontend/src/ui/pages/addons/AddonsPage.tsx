import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { patch, useMutation, useQuery } from '@/api/client';
import { ErrorText, Loading } from '@/ui/components/common';
import { Icon } from '@/ui/components/Icon';
import { PageHeader } from '@/ui/components/PageHeader';
import { ADDON_STATUSES, addonStatus, groupAddons, sortAddons, type Addon, type AddonStatus } from './api';

/** A list of names remembered in this browser (closed categories, unticked statuses). */
function useStoredList(key: string) {
  const [list, setList] = useState<string[]>(() => {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch { return []; }
  });
  const toggle = (name: string) => {
    const next = list.includes(name) ? list.filter((x) => x !== name) : [...list, name];
    setList(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* storage may be unavailable */ }
  };
  return [list, toggle] as const;
}

/**
 * The Add-ons page (DM): a small marketplace of optional tools. Switch one on and it appears in the side menu for
 * you and (unless hidden) your players. Nothing is downloaded: the tools are part of the app, and what they show
 * (pictures, menus) is your own upload, kept with this campaign.
 *
 * Each category opens and closes, and lists its active, inactive and coming soon add-ons in that order, by name.
 */
export default function AddonsPage() {
  const cid = Number(useParams().cid);
  const { data, error } = useQuery<Addon[]>(`/api/campaigns/${cid}/addons`);
  const { run, busy, error: saveError } = useMutation();
  const [closed, toggleClosed] = useStoredList('addons.closed');
  const [hidden, toggleHidden] = useStoredList('addons.hidden');
  const set = (key: string, body: Partial<Addon>) => run(() => patch(`/api/campaigns/${cid}/addons/${key}`, body));
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  const groups = groupAddons(sortAddons(data.filter((a) => !hidden.includes(addonStatus(a)))));
  return (
    <div>
      <PageHeader title="Add-ons" subtitle="Optional tools for campaigns that need them. Active add-ons appear in the side menu." />
      <fieldset className="mb-4">
        <legend className="label">Show</legend>
        <div className="flex flex-wrap gap-x-5">
          {ADDON_STATUSES.map((s) => (
            <label key={s} className="flex min-h-[44px] items-center gap-2">
              <input type="checkbox" className="h-5 w-5" checked={!hidden.includes(s)} onChange={() => toggleHidden(s)} />
              {s} ({data.filter((a) => addonStatus(a) === s).length})
            </label>
          ))}
        </div>
      </fieldset>
      <ErrorText>{saveError}</ErrorText>
      {groups.length === 0 && <p className="card p-4" role="status">No add-ons to show. Tick a box above to see more.</p>}
      {groups.map(({ category, entries }) => {
        const open = !closed.includes(category);
        return (
          <section key={category} aria-label={category} className="mb-4">
            <h2 className="font-display text-xl font-semibold">
              <button type="button" className="flex min-h-[44px] w-full items-center gap-2 border-b border-rule text-left" aria-expanded={open}
                onClick={() => toggleClosed(category)}>
                <Icon name="chevron" size={20} className={`shrink-0 transition-transform ${open ? '' : '-rotate-90'}`} />
                {category}
                <span className="chip ml-auto font-body" aria-label={`${entries.length} ${entries.length === 1 ? 'add-on' : 'add-ons'}`}>{entries.length}</span>
              </button>
            </h2>
            {open && (
              <ul className="mt-3 grid gap-3 md:grid-cols-2">
                {entries.map((a) => <AddonCard key={a.key} a={a} cid={cid} busy={busy} onSet={(body) => void set(a.key, body)} />)}
              </ul>
            )}
          </section>
        );
      })}
      <p className="mt-4 text-sm text-ink-soft">
        Coming soon add-ons are still being worked on, so they can’t be switched on yet. Anything a campaign already made with them is kept.
      </p>
      <p className="mt-2 text-sm text-ink-soft">
        Add-on content you upload (images, menus) is your own data, stored with this campaign on your server. It is never part of the app's source code.
      </p>
    </div>
  );
}

const ICON_STYLE: Record<AddonStatus, string> = {
  Active: 'bg-accent text-accent-ink', Inactive: 'bg-accent text-accent-ink', 'Coming soon': 'border border-line text-ink-soft',
};

function AddonCard({ a, cid, busy, onSet }: { a: Addon; cid: number; busy: boolean; onSet: (body: Partial<Addon>) => void }) {
  const status = addonStatus(a);
  return (
    <li className={`card flex flex-col gap-3 p-4 ${a.coming_soon ? 'border-dashed' : ''}`}>
      <div className="flex items-start gap-3">
        <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-lg ${ICON_STYLE[status]}`}><Icon name={a.icon} size={26} /></span>
        <div className="min-w-0">
          <h3 className="font-display text-lg font-semibold">{a.name}</h3>
          <p className="font-semibold">{a.summary}</p>
        </div>
        {!a.coming_soon && <span className="chip ml-auto shrink-0">{status}</span>}
      </div>
      {!a.coming_soon && <p className="text-ink-soft">{a.description}</p>}
      {status === 'Inactive' && a.needs_pack && <p className="text-sm font-semibold">Comes with one of this campaign’s content packs.</p>}
      {a.enabled && !a.ready && <p className="text-sm font-semibold">Set it up: open it and upload your file.</p>}
      {a.enabled && a.locked && <p className="text-sm font-semibold">None of this campaign’s content packs includes it any more. It stays on until you switch it off.</p>}
      <div className="mt-auto flex flex-wrap items-center gap-2">
        {a.coming_soon ? <button type="button" className="btn" disabled>Coming soon</button> : (
          <button type="button" className={`btn ${a.enabled ? '' : 'btn-primary'}`} disabled={busy} aria-pressed={a.enabled}
            onClick={() => onSet({ enabled: !a.enabled })}>
            {a.enabled ? 'Switch off' : 'Switch on'}
          </button>
        )}
        {a.enabled && <Link className="btn btn-primary" to={`/c/${cid}/dm/addons/${a.key}`}>Open</Link>}
        {a.enabled && !a.for_players && <span className="text-sm text-ink-soft">For the DM only</span>}
        {a.enabled && a.for_players && (
          <label className="flex min-h-[44px] items-center gap-2">
            <input type="checkbox" className="h-5 w-5" checked={a.visible_to_players} disabled={busy}
              onChange={(e) => onSet({ visible_to_players: e.target.checked })} />
            Enable for Players
          </label>
        )}
      </div>
    </li>
  );
}
