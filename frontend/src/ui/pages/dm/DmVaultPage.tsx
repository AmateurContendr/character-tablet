import { useState } from 'react';
import { post, useMutation, useQuery } from '@/api/client';
import type { ContainerTree, Currency, Item, Location, Player } from '@/api/types';
import { ErrorText, Loading, Section, formatCoins } from '@/ui/components/common';
import { GiveTable, itemGroups } from '@/ui/components/ItemTable';
import { PageHeader } from '@/ui/components/PageHeader';
import { useRole } from '@/ui/role';

/** DM › Vault › Items: things the DM is keeping back until the party finds or earns them. Players never see the
 * Vault; Give moves an item into a character's inventory or to a location (and logs the move). */
export default function DmVaultPage() {
  const { cid } = useRole();
  const vault = useQuery<ContainerTree>(cid ? `/api/campaigns/${cid}/vault` : null);
  const currencies = useQuery<Currency[]>(cid ? `/api/campaigns/${cid}/currencies` : null).data;
  if (!cid) return null;
  return (
    <div className="space-y-3">
      <PageHeader title="Vault items" subtitle="Kept hidden from players until you give them out" />
      <Section title="In the Vault">
        {vault.error && <ErrorText>{vault.error}</ErrorText>}
        {!vault.data ? <Loading /> : (
          <>
            {!vault.data.items.length && !vault.data.containers.length
              ? <p className="text-ink-soft">The Vault is empty. Add items below.</p>
              : <p className="mb-1 text-right text-sm text-ink-soft">{vault.data.total_weight} lb · {formatCoins(vault.data.coins, currencies)}</p>}
            <GiveTable cid={cid} label="Vault items" groups={itemGroups(vault.data, currencies)} from="vault" reason="Given from the Vault" />
          </>
        )}
      </Section>
      {vault.data && <AddToVault cid={cid} vaultId={vault.data.id} />}
    </div>
  );
}

/** The Give to menu on encounter loot: a character's inventory, or the party's current location, where the item shows
 * up as loot players can claim. (Vault items use GiveTable's pop-up instead.) */
export function GiveTo({ cid, item, reason, here }: { cid: number; item: Item; reason: string; here?: Location }) {
  const containers = useQuery<ContainerTree[]>(`/api/campaigns/${cid}/containers`).data ?? [];
  const players = useQuery<Player[]>(`/api/campaigns/${cid}/players`).data ?? [];
  const m = useMutation();
  const to = players.flatMap((p) => {
    const inv = containers.find((c) => c.type === 'inventory' && c.owner_creature_id === p.id);
    return inv ? [{ id: inv.id, label: p.name }] : [];
  });
  return (
    <>
      <select aria-label={`Give ${item.name} to`} className="field w-auto max-w-full py-1 text-sm" value="" disabled={m.busy}
        onChange={(e) => {
          const target = e.target.value === 'here' ? here && { to_location_id: here.id, claimable: true } : { to_container_id: Number(e.target.value) };
          if (e.target.value && target) void m.run(() => post(`/api/items/${item.id}/move`, { ...target, quantity: item.quantity, reason }));
        }}>
        <option value="">Give to…</option>
        {to.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
        <option value="here" disabled={!here}>Current location ({here?.name ?? 'not set'})</option>
      </select>
      {m.error && <span role="alert" className="text-sm font-semibold text-bad">{m.error}</span>}
    </>
  );
}

function AddToVault({ cid, vaultId }: { cid: number; vaultId: number }) {
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [q, setQ] = useState('');
  const srd = useQuery<{ key: string; name: string; category: string; user_created: boolean }[]>(q.trim().length > 1 ? `/api/compendium/items?q=${encodeURIComponent(q.trim())}` : null).data ?? [];
  const m = useMutation();
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Section title="Add from the Library">
        <label className="label" htmlFor="vault-srd">Search SRD and content-pack items</label>
        <input id="vault-srd" type="search" className="field mt-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. rope, potion, cloak" />
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {srd.slice(0, 12).map((s) => (
            <li key={s.key}>
              <button className="chip min-h-[44px]" disabled={m.busy}
                onClick={() => void m.run(() => post(`/api/campaigns/${cid}/items/from-srd`, { srd_key: s.key, quantity: 1, container_id: vaultId }))}>
                + {s.name}{s.user_created ? ' (User-created)' : ''}
              </button>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Add your own item">
        <form className="space-y-2" onSubmit={(e) => {
          e.preventDefault();
          void m.run(() => post(`/api/campaigns/${cid}/items`, { name: name.trim(), description: desc, container_id: vaultId })).then((r) => { if (r) { setName(''); setDesc(''); } });
        }}>
          <div>
            <label className="label" htmlFor="vault-name">Name</label>
            <input id="vault-name" className="field mt-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Silver key with an owl crest" />
          </div>
          <div>
            <label className="label" htmlFor="vault-desc">Description (optional)</label>
            <textarea id="vault-desc" className="field mt-1" rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} />
          </div>
          <button className="btn btn-primary" disabled={!name.trim() || m.busy}>Add to Vault</button>
        </form>
      </Section>
      <ErrorText>{m.error}</ErrorText>
    </div>
  );
}
