import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { del, useMutation, useQuery } from '@/api/client';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { gpText, LOOT, type LootAttributes, type LootDrop, type LootOptions } from '@/ui/pages/addons/loot';
import { LootDropEditor } from '@/ui/pages/addons/LootDropEditor';
import { useRole } from '@/ui/role';

/** DM › Vault › Loot Drops (Loot Drops add-on): saved drops; open one to edit or delete it. */
export default function DmVaultLootDropsPage() {
  const { cid } = useRole();
  const { did } = useParams();
  const drops = useQuery<LootDrop[]>(cid ? `/api/campaigns/${cid}/loot-drops` : null);
  if (!cid) return null;
  if (did) return <OneDrop cid={cid} id={Number(did)} />;
  return (
    <div className="space-y-3">
      <PageHeader title="Loot Drops" subtitle="Saved Loot Drops, kept hidden from players"
        actions={<Link className="btn btn-primary" to={`/c/${cid}/dm/addons/${LOOT}`}>+ Generate a Loot Drop</Link>} />
      {drops.error && <ErrorText>{drops.error}</ErrorText>}
      {!drops.data ? <Loading /> : !drops.data.length ? (
        <Section title="None yet"><p className="text-ink-soft">Generate one from the Loot Drops page or in Create Encounter, then Save it.</p></Section>
      ) : (
        <ul className="grid gap-2 md:grid-cols-2" aria-label="Saved Loot Drops">
          {drops.data.map((d) => (
            <li key={d.id}>
              <Link to={`/c/${cid}/dm/vault/loot-drops/${d.id}`} className="card flex min-h-[44px] flex-col p-3 hover:border-accent">
                <strong>{d.name}</strong>
                <span className="text-sm">{gpText(d.total_cp)} · {d.lines.length} {d.lines.length === 1 ? 'item' : 'items'}</span>
                <span className="text-sm text-ink-soft">
                  {[...d.attributes.factions ?? [], ...d.attributes.races ?? [], ...d.attributes.classes ?? []].join(', ') || 'No attributes'}
                  {d.encounter_name ? ` · Loot of “${d.encounter_name}”` : ''}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function OneDrop({ cid, id }: { cid: number; id: number }) {
  const drop = useQuery<LootDrop>(`/api/campaigns/${cid}/loot-drops/${id}`);
  const options = useQuery<LootOptions>(`/api/campaigns/${cid}/addons/${LOOT}`);
  const [confirm, setConfirm] = useState(false);
  const [saved, setSaved] = useState(false);
  const m = useMutation();
  const nav = useNavigate();
  const back = `/c/${cid}/dm/vault/loot-drops`;
  if (drop.error || options.error) return <ErrorText>{drop.error ?? options.error}</ErrorText>;
  if (!drop.data || !options.data) return <Loading />;
  const d = drop.data;
  return (
    <div className="space-y-3">
      <PageHeader title={d.name} subtitle={d.encounter_name ? `Loot of the encounter “${d.encounter_name}”` : 'Loot Drop'}
        actions={<Link className="btn" to={back}>All Loot Drops</Link>} />
      {saved && <p role="status" className="font-semibold">Saved.</p>}
      {d.encounter_name && <p className="text-sm text-ink-soft">Its items and coins were put in that encounter’s loot when it was used there. Changing it here doesn’t change that loot.</p>}
      <Section title="Contents">
        <LootDropEditor key={d.updated_at} cid={cid} options={options.data} existing={d} hideAttributes
          attributes={d.attributes as LootAttributes} onAttributes={() => undefined} onSaved={() => setSaved(true)} />
      </Section>
      <Section title="Delete">
        {!confirm ? <button type="button" className="btn" onClick={() => setConfirm(true)}>Delete this Loot Drop</button> : (
          <div className="flex flex-wrap items-center gap-2" role="alertdialog" aria-label="Delete this Loot Drop?">
            <span className="font-semibold">Are you sure?</span>
            <button type="button" className="btn btn-primary" disabled={m.busy} onClick={async () => { const ok = await m.run(async () => { await del(`/api/campaigns/${cid}/loot-drops/${id}`); return true; }); if (ok) nav(back); }}>Delete</button>
            <button type="button" className="btn" onClick={() => setConfirm(false)}>Cancel</button>
          </div>
        )}
        <ErrorText>{m.error}</ErrorText>
      </Section>
    </div>
  );
}
