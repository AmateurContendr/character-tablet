import { useMemo, useState } from 'react';
import type { Ability } from '@/data/srd';
import { ABILITY_KEYS } from '@/data/srd';
import { newId } from '@/model/clock';
import { CUSTOM_KIND_LABEL, customRef, type CustomDef, type CustomKind } from '@/model/custom';
import { removeIn, setIn, type FeatEntry } from '@/model/sheet';
import { BottomSheet } from '@/ui/components/BottomSheet';
import { CustomEntryEditor, abilityName, emptyCustom } from '@/ui/components/CustomEntryEditor';
import { Markdown } from '@/ui/components/Markdown';
import { PageHeader } from '@/ui/components/PageHeader';
import { useChar } from '@/ui/hooks/CharacterContext';

function FeatPicker({ onClose }: { onClose: () => void }) {
  const { sheet, data, computed: c, update } = useChar();
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<string | null>(null);
  const [asi, setAsi] = useState<Partial<Record<Ability, number>>>({});
  const [ability, setAbility] = useState<Ability | ''>('');
  const taken = new Set(Object.values(sheet.feats).map((f) => f.ref));
  const feats = data.feats.filter((f) => f.name.toLowerCase().includes(q.toLowerCase()));
  const customs = Object.values(sheet.custom).filter((d) => d.kind === 'feat');
  const info = data.feats.find((f) => f.key === pick);
  const text = info?.benefits.join(' ') ?? '';
  // Feats that grant ability increases say so in their SRD benefit text ("Increase one ability score of your choice by 2, or ...").
  const grantsAsi = /Increase (one|two|your)/i.test(text);
  const needsAbility = /is your spellcasting ability for this feat/.test(text);
  const asiTotal = Object.values(asi).reduce((n, v) => n + (v ?? 0), 0);

  const save = async () => {
    if (!pick) return;
    const id = newId();
    const entry: FeatEntry = { id, ref: pick, source: 'level', level: c.level, ...(asiTotal ? { asi } : {}), ...(ability ? { ability } : {}) };
    await update([setIn('feats', id, entry)]);
    onClose();
  };

  return (
    <BottomSheet open onClose={onClose} title="Add a feat" wide
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!pick} onClick={save}>Add feat</button></>}>
      <label className="block"><span className="label">Search</span><input className="field" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      <ul role="listbox" aria-label="Feats" className="mt-2 max-h-[40dvh] space-y-1 overflow-y-auto">
        {feats.map((f) => (
          <li key={f.key}>
            <button role="option" aria-selected={pick === f.key} className={`w-full rounded-lg border px-3 py-2 text-left min-h-[44px] ${pick === f.key ? 'border-accent bg-paper-2' : 'border-rule'}`}
              onClick={() => setPick(f.key)} disabled={taken.has(f.key) && !f.repeatable}>
              <span className="font-semibold">{f.name}</span> <span className="text-sm text-ink-soft">{f.type}{f.prerequisite ? ` · ${f.prerequisite}` : ''}{taken.has(f.key) && !f.repeatable ? ' · taken' : ''}</span>
            </button>
          </li>
        ))}
        {customs.map((d) => (
          <li key={d.id}>
            <button role="option" aria-selected={pick === customRef(d.id)} className={`w-full rounded-lg border px-3 py-2 text-left min-h-[44px] ${pick === customRef(d.id) ? 'border-accent bg-paper-2' : 'border-rule'}`}
              onClick={() => setPick(customRef(d.id))}>
              <span className="font-semibold">{d.name}</span> <span className="tag-custom">User-created</span>
            </button>
          </li>
        ))}
      </ul>
      {info && (
        <div className="mt-3 space-y-2 border-t border-rule pt-3">
          <Markdown text={info.desc} />
          {info.benefits.length > 0 && <ul className="list-disc pl-5 text-sm">{info.benefits.map((b, i) => <li key={i}><Markdown text={b} className="inline" /></li>)}</ul>}
          {grantsAsi && (
            <fieldset>
              <legend className="label">Ability increases from this feat (as its text describes)</legend>
              <div className="grid grid-cols-3 gap-2">
                {ABILITY_KEYS.map((a) => (
                  <label key={a} className="text-sm"><span className="block">{abilityName(a)}</span>
                    <select className="field" value={asi[a] ?? 0} onChange={(e) => setAsi((x) => ({ ...x, [a]: Number(e.target.value) || undefined }))}>
                      {[0, 1, 2].map((n) => <option key={n} value={n}>+{n}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {needsAbility && (
            <label className="block"><span className="label">Spellcasting ability for this feat</span>
              <select className="field" value={ability} onChange={(e) => setAbility(e.target.value as Ability | '')}>
                <option value="">Choose…</option>
                {(['int', 'wis', 'cha'] as Ability[]).map((a) => <option key={a} value={a}>{abilityName(a)}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
    </BottomSheet>
  );
}

export default function FeaturesPage() {
  const { sheet, data, computed: c, update } = useChar();
  const [editing, setEditing] = useState<CustomDef | null>(null);
  const [addingFeat, setAddingFeat] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const features = c.features;
  const groups = useMemo(() => {
    const m = new Map<string, typeof features>();
    for (const f of features) {
      const list = m.get(f.source) ?? [];
      list.push(f);
      m.set(f.source, list);
    }
    return [...m.entries()];
  }, [features]);

  const resource = (id?: string) => (id ? c.resources.find((r) => r.id === id) : undefined);
  const customs = Object.values(sheet.custom).sort((a, b) => a.createdAt - b.createdAt);

  const saveCustom = async (d: CustomDef) => { await update([setIn('custom', d.id, d)]); setEditing(null); };
  const deleteCustom = async (d: CustomDef) => { await update([removeIn('custom', d.id)]); setEditing(null); };
  const featName = (f: FeatEntry) => data.feats.find((x) => x.key === f.ref)?.name ?? sheet.custom[f.ref.slice(7)]?.name ?? f.ref;

  return (
    <div className="space-y-3">
      <PageHeader title="Features" subtitle={sheet.name}
        actions={<>
          <button className="btn" onClick={() => setAddingFeat(true)}>+ Feat</button>
          <button className="btn btn-primary" onClick={() => setEditing(emptyCustom('feature'))}>+ Custom feature</button>
        </>} />

      {groups.length === 0 && <p className="card p-4 text-ink-soft">No features yet. Choose a species, background, and class on the Edit page.</p>}
      {groups.map(([source, list]) => (
        <section key={source} className="card p-3" aria-label={source}>
          <h2 className="font-display mb-2 text-lg font-semibold">{source}</h2>
          <ul className="divide-y divide-rule">
            {list.map((f) => {
              const r = resource(f.resourceId);
              const isOpen = open === `${source}:${f.key}`;
              return (
                <li key={f.key}>
                  <button className="flex w-full items-center gap-2 py-2 text-left min-h-[44px]" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : `${source}:${f.key}`)}>
                    <span className="flex-1 font-semibold">{f.name} {f.custom && <span className="tag-custom">User-created</span>}</span>
                    {f.level !== undefined && <span className="text-sm text-ink-soft">Lv {f.level}</span>}
                    {r && <span className="chip">{r.max - r.used}/{r.max}</span>}
                    <span aria-hidden>{isOpen ? '▾' : '▸'}</span>
                  </button>
                  {isOpen && <div className="pb-3"><Markdown text={f.desc || '_No description._'} className="prose-srd" /></div>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <section className="card p-3" aria-labelledby="feats-h">
        <h2 id="feats-h" className="font-display mb-2 text-lg font-semibold">Feats taken</h2>
        {Object.values(sheet.feats).length === 0 ? <p className="text-ink-soft">None.</p> : (
          <ul className="divide-y divide-rule">
            {Object.values(sheet.feats).map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="flex-1 font-semibold">{featName(f)}{f.note ? ` (${f.note})` : ''}</span>
                <span className="text-sm text-ink-soft">{f.source === 'background' ? 'Background' : `Level ${f.level ?? '?'}`}
                  {f.asi && Object.entries(f.asi).filter(([, v]) => v).map(([k, v]) => ` · ${k.toUpperCase()} +${v}`).join('')}
                  {f.ability ? ` · ${abilityName(f.ability)}` : ''}</span>
                <button className="btn btn-ghost text-bad" aria-label={`Remove ${featName(f)}`} onClick={() => { if (confirm(`Remove ${featName(f)}?`)) void update([removeIn('feats', f.id)]); }}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card p-3" aria-labelledby="custom-h">
        <h2 id="custom-h" className="font-display mb-1 text-lg font-semibold">User-created entries</h2>
        <p className="mb-2 text-sm text-ink-soft">Anything beyond the SRD lives here. Custom features apply all the time; other kinds apply when selected (species, class, feat, equipped item…).</p>
        {customs.length === 0 ? <p className="text-ink-soft">None yet.</p> : (
          <ul className="divide-y divide-rule">
            {customs.map((d) => (
              <li key={d.id}>
                <button className="flex w-full items-center gap-2 py-2 text-left min-h-[44px]" onClick={() => setEditing(d)}>
                  <span className="flex-1 font-semibold">{d.name}</span>
                  <span className="tag-custom">{CUSTOM_KIND_LABEL[d.kind]}</span>
                  <span className="text-sm text-ink-soft">{d.effects.length} effect{d.effects.length === 1 ? '' : 's'}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          {(['feature', 'feat', 'species', 'background', 'class', 'subclass'] as CustomKind[]).map((k) => (
            <button key={k} className="btn" onClick={() => setEditing(emptyCustom(k))}>+ {CUSTOM_KIND_LABEL[k]}</button>
          ))}
        </div>
      </section>

      {addingFeat && <FeatPicker onClose={() => setAddingFeat(false)} />}
      {editing && <CustomEntryEditor initial={editing} onClose={() => setEditing(null)} onSave={saveCustom}
        onDelete={sheet.custom[editing.id] ? () => deleteCustom(editing) : undefined} />}
    </div>
  );
}
