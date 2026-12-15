import { useEffect, useId, useState } from 'react';
import { api, useQuery } from '@/api/client';
import type { EncounterRosterIn } from '@/api/types';
import { Loading } from '@/ui/components/common';
import { emptyAttributes, gpText, LOOT, type LootAttributes, type LootDrop, type LootOptions, type LootSuggestion } from './loot';
import { LootDropEditor } from './LootDropEditor';

/**
 * Create Encounter › Loot › Loot Drop (when the Loot Drops add-on is on). Race, class and faction type are filled in
 * from the enemies and the gold value is suggested from their XP (a house formula; the DM can override all of it)
 * before the table is generated. The saved drop's items and coins go in the encounter's loot when it is saved.
 */
export function EncounterLootDrop({ cid, roster, encounterName, linked, chosen, onChoose }: {
  cid: number; roster: EncounterRosterIn; encounterName: string; linked: { id: number; name: string }[];
  chosen: number | null; onChoose: (id: number | null) => void;
}) {
  const options = useQuery<LootOptions>(`/api/campaigns/${cid}/addons/${LOOT}`);
  const drops = useQuery<LootDrop[]>(`/api/campaigns/${cid}/loot-drops`).data ?? [];
  const [suggestion, setSuggestion] = useState<LootSuggestion | null>(null);
  // Until the DM changes something, the attributes follow the enemies.
  const [own, setAttrs] = useState<LootAttributes | null>(null);
  const attrs: LootAttributes = own ?? (suggestion
    ? { races: suggestion.races, classes: suggestion.classes, factions: suggestion.factions, value_gp: suggestion.value_gp }
    : emptyAttributes);
  const pickId = useId();
  const headId = useId();

  const rosterKey = JSON.stringify(roster);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      api<LootSuggestion>(`/api/campaigns/${cid}/addons/${LOOT}/suggest`, { method: 'POST', json: JSON.parse(rosterKey) })
        .then((s) => alive && setSuggestion(s)).catch(() => alive && setSuggestion(null));
    }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [cid, rosterKey]);

  if (options.error) return null;
  if (!options.data) return <Loading what="Loading Loot Drops" />;
  const picked = drops.find((d) => d.id === chosen);
  const free = drops.filter((d) => d.encounter_id === null);
  const overridden = suggestion && attrs.value_gp !== suggestion.value_gp;
  const note = suggestion && (
    <p className="mt-1 text-sm text-ink-soft">
      Suggested {suggestion.value_gp.toLocaleString()} gp from {suggestion.enemy_xp.toLocaleString()} XP of enemies × {suggestion.gp_per_xp} gp per XP. {suggestion.formula}
      {overridden && <> <button type="button" className="underline" onClick={() => setAttrs({ ...attrs, value_gp: suggestion.value_gp })}>Use the suggestion</button></>}
    </p>
  );

  return (
    <section className="mt-3 rounded-lg border border-rule p-3" aria-labelledby={headId}>
      <h3 id={headId} className="font-display text-lg font-semibold">Loot Drop</h3>
      {linked.length > 0 && (
        <p className="text-sm">Already in this encounter’s loot: {linked.map((d) => `“${d.name}”`).join(', ')}.</p>
      )}
      {picked ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p className="flex-1"><strong>{picked.name}</strong> ({gpText(picked.total_cp)}, {picked.lines.length} items) goes in this encounter’s loot when you save it.</p>
          <button type="button" className="btn" onClick={() => onChoose(null)}>Don’t use it</button>
        </div>
      ) : (
        <>
          {free.length > 0 && (
            <div className="mt-2">
              <label className="label" htmlFor={pickId}>Use a saved Loot Drop</label>
              <select id={pickId} className="field mt-1" value="" onChange={(e) => e.target.value && onChoose(Number(e.target.value))}>
                <option value="">Choose…</option>
                {free.map((d) => <option key={d.id} value={d.id}>{d.name} ({gpText(d.total_cp)})</option>)}
              </select>
            </div>
          )}
          <p className="mt-3 text-sm text-ink-soft">Or generate a new one. Race, class and faction type come from the enemies; change anything before you Generate.</p>
          <div className="mt-2">
            <LootDropEditor cid={cid} options={options.data} attributes={attrs} onAttributes={setAttrs}
              defaultName={encounterName ? `Loot: ${encounterName}` : ''} valueNote={note} saveLabel="Save Loot Drop"
              onSaved={(d) => onChoose(d.id)} />
          </div>
        </>
      )}
    </section>
  );
}
