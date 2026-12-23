import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { put, useMutation, useQuery } from '@/api/client';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { emptyAttributes, LOOT, type LootAttributes, type LootDrop, type LootOptions } from './loot';
import { LootDropEditor } from './LootDropEditor';

/** The Loot Drops add-on page (DM): generate a Loot Drop, the gold-per-XP setting, and the loot tables. */
export default function LootDropsPage() {
  const cid = Number(useParams().cid);
  const options = useQuery<LootOptions>(`/api/campaigns/${cid}/addons/${LOOT}`);
  const [attrs, setAttrs] = useState<LootAttributes>(emptyAttributes);
  const [round, setRound] = useState(0);
  const [saved, setSaved] = useState<LootDrop | null>(null);
  if (options.error) return <ErrorText>{options.error}</ErrorText>;
  if (!options.data) return <Loading />;
  const o = options.data;
  return (
    <div className="space-y-3">
      <PageHeader title="Loot Drops" subtitle="Tables of Compendium items and coins, made from loot tables"
        actions={<Link className="btn" to={`/c/${cid}/dm/vault/loot-drops`}>Saved Loot Drops</Link>} />
      {saved && (
        <p role="status" className="card border-accent p-3 font-semibold">
          Saved “{saved.name}” to the Vault. <Link className="underline" to={`/c/${cid}/dm/vault/loot-drops/${saved.id}`}>Open it</Link>
        </p>
      )}
      <Section title="Roll a Loot Drop">
        <p className="mb-3 text-sm text-ink-soft">Choose what the loot should fit and how much it is worth, then roll: the app asks for each die and looks up what it means. Change anything on the table, then Save.</p>
        <LootDropEditor key={round} cid={cid} options={o} attributes={attrs} onAttributes={setAttrs}
          onSaved={(d) => { setSaved(d); setAttrs(emptyAttributes); setRound((r) => r + 1); }} />
      </Section>
      <RateSetting cid={cid} options={o} />
      <Section title="Loot tables">
        <p className="mb-2 text-sm text-ink-soft">
          A drop mixes the tables that fit its race, class and faction type, plus Odds and ends. These tables are this app’s own; every item in them is from the SRD 5.2.1 Compendium, priced from it (magic items by the SRD’s Magic Item Rarities and Values table).
        </p>
        <ul className="grid gap-2 md:grid-cols-2">
          {o.tables.map((t) => (
            <li key={t.id} className="rounded-lg border border-rule p-2">
              <strong>{t.name}</strong>
              <p className="text-sm">{t.description}</p>
              <p className="text-sm text-ink-soft">{[...t.factions, ...t.races, ...t.classes].join(', ') || 'Every drop'}</p>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

function RateSetting({ cid, options }: { cid: number; options: LootOptions }) {
  const [rate, setRate] = useState(String(options.gp_per_xp));
  const m = useMutation();
  const changed = Number(rate) !== options.gp_per_xp;
  return (
    <Section title="Gold suggested from XP">
      <p className="mb-2 text-sm">{options.formula}</p>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void m.run(() => put(`/api/campaigns/${cid}/addons/${LOOT}/settings`, { gp_per_xp: Number(rate) || 0 })); }}>
        <div>
          <label className="label" htmlFor="loot-rate">Gold per XP</label>
          <input id="loot-rate" className="field mt-1 w-28" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value.replace(/[^0-9.]/g, ''))} />
        </div>
        <button className="btn btn-primary" disabled={!changed || m.busy}>Save rate</button>
        {options.gp_per_xp !== options.default_gp_per_xp && (
          <button type="button" className="btn" disabled={m.busy} onClick={() => { setRate(String(options.default_gp_per_xp)); void m.run(() => put(`/api/campaigns/${cid}/addons/${LOOT}/settings`, { gp_per_xp: options.default_gp_per_xp })); }}>
            Back to {options.default_gp_per_xp}
          </button>
        )}
      </form>
      <ErrorText>{m.error}</ErrorText>
    </Section>
  );
}
