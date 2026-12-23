import { Link } from 'react-router-dom';

export interface PackChoice { key: string; name: string; description?: string; counts?: Record<string, number>; note?: string; private?: boolean }

/** What a pack holds, in a few words: "3 spells, 1 creature". */
export function packContents(counts?: Record<string, number>): string {
  if (!counts) return '';
  return Object.entries(counts).filter(([, n]) => n).map(([k, n]) => `${n} ${k.replace('_', ' ')}`).join(', ');
}

/**
 * Content packs as checkboxes: which "frameworks" a campaign runs on. Everyone in the campaign sees the Library
 * entries of the packs ticked here.
 */
export function PackChecklist({ packs, value, onChange, disabled, legend = 'Content packs this campaign uses', hint, empty }: {
  packs: PackChoice[]; value: string[]; onChange: (keys: string[]) => void; disabled?: boolean; legend?: string;
  /** Replaces the campaign wording under the list and when there are no packs. */
  hint?: string; empty?: string;
}) {
  const toggle = (k: string) => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k]);
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="label">{legend}</legend>
      {!packs.length && empty ? <p className="text-sm text-ink-soft">{empty}</p> : !packs.length ? (
        <p className="text-sm text-ink-soft">
          You have no content packs yet. Upload a <strong>.tabletpack</strong> from <Link className="underline" to="/">Home</Link>; the
          campaign then runs on the SRD 5.2.1 rules alone until you add one.
        </p>
      ) : (
        <ul className="space-y-1">
          {packs.map((p) => {
            const id = `pack-${p.key}`;
            const what = packContents(p.counts);
            return (
              <li key={p.key}>
                <label htmlFor={id} className="flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border border-rule p-2 hover:bg-paper-2">
                  <input id={id} type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={value.includes(p.key)} onChange={() => toggle(p.key)} />
                  <span className="min-w-0">
                    <span className="block font-semibold">{p.name}</span>
                    {(p.description || what) && <span className="block text-sm text-ink-soft">{[p.description, what].filter(Boolean).join(' · ')}</span>}
                    {p.private && <span className="block text-sm text-ink-soft">From your book. Players don’t see its Library entries.</span>}
                    {p.note && <span className="block text-sm text-ink-soft">{p.note}</span>}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {packs.length > 0 && <p className="text-xs text-ink-soft">{hint ?? 'The SRD 5.2.1 rules are always included. Everyone in the campaign sees the ticked packs’ entries in the Library, except those from your books.'}</p>}
    </fieldset>
  );
}
