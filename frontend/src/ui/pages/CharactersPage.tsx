import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { del, post, put, useMutation, useQuery } from '@/api/client';
import type { AccountCharacter, PacksStatus, Player } from '@/api/types';
import { PageHeader } from '@/ui/components/PageHeader';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { PlayerEditor } from '@/ui/components/editors';
import { PackChecklist } from '@/ui/components/PackChecklist';
import { PartyRoster } from '@/ui/components/PartyRoster';
import { useCurrentCampaign } from '@/ui/layout/CampaignMenu';
import { useAuth } from '@/ui/auth';

type Premade = { id: string; name: string; class_name: string; race: string; pitch?: string };

function line(c: AccountCharacter): string {
  const s = c.summary;
  return [s.race, s.class_name ? `${s.class_name} ${s.level}` : `Level ${s.level}`, s.background].filter(Boolean).join(' · ');
}

/** Bring a character into one of your campaigns (a copy), with the compatible ones first. */
function BringIn({ c }: { c: AccountCharacter }) {
  const m = useMutation();
  const nav = useNavigate();
  const { refresh } = useAuth();
  const [done, setDone] = useState('');
  const rows = [...c.campaigns].sort((a, b) => Number(b.compatible) - Number(a.compatible));
  if (!rows.length) return <p className="text-sm text-ink-soft">Join or create a campaign to bring {c.name} into it.</p>;
  const bring = (cid: number, role: 'dm' | 'player', replace: boolean) => void m.run(() => post<Player>(`/api/characters/${c.id}/bring`, { campaign_id: cid, replace }))
    .then(async (p) => {
      if (!p) return;
      await refresh();
      if (role === 'player') nav(`/c/${cid}/p/${p.id}/sheet`);
      else setDone(`Added a copy of ${c.name} to the party.`);
    });
  return (
    <div className="space-y-1">
      <h4 className="label">Bring into a campaign (makes a copy there)</h4>
      <ul className="space-y-1">
        {rows.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-rule p-2">
            <span className="min-w-0 flex-1">
              <span className="font-semibold">{x.name}</span>{' '}
              <span className="text-sm text-ink-soft">({x.role === 'dm' ? 'you DM' : 'you play'})</span>
              <span className={`block text-sm ${x.compatible ? 'text-good' : 'text-bad'}`}>
                {x.compatible ? 'Compatible' : `Not compatible: the campaign doesn’t use ${x.missing.join(', ')}`}
              </span>
            </span>
            {x.compatible && (x.role === 'dm' || !x.playing) && (
              <button type="button" className="btn" disabled={m.busy} onClick={() => bring(x.id, x.role, false)}>
                {x.role === 'dm' ? 'Add to party' : 'Play this character'}
              </button>
            )}
            {x.compatible && x.role === 'player' && x.playing && (
              <button type="button" className="btn" disabled={m.busy}
                onClick={() => { if (confirm(`Play ${c.name} in ${x.name} instead? Your current character stays in the party for the DM.`)) bring(x.id, x.role, true); }}>
                Switch to this character
              </button>
            )}
          </li>
        ))}
      </ul>
      {done && <p role="status" className="text-sm text-good">{done}</p>}
      <ErrorText>{m.error}</ErrorText>
    </div>
  );
}

/** The campaign copies of a character, each with "Save back to my account". */
function Copies({ c }: { c: AccountCharacter }) {
  const m = useMutation();
  const [done, setDone] = useState('');
  if (!c.copies.length) return null;
  return (
    <div className="space-y-1">
      <h4 className="label">Copies in campaigns</h4>
      <ul className="space-y-1">
        {c.copies.map((p) => (
          <li key={p.player_id} className="flex flex-wrap items-center gap-2 rounded-lg border border-rule p-2">
            <span className="min-w-0 flex-1">
              <span className="font-semibold">{p.campaign_name}</span>
              <span className="block text-sm text-ink-soft">{p.name}{p.level ? `, level ${p.level}` : ''}</span>
            </span>
            <button type="button" className="btn" disabled={m.busy}
              onClick={() => { if (confirm(`Replace ${c.name}'s sheet on your account with the one from ${p.campaign_name}?`)) void m.run(() => post(`/api/characters/${c.id}/save-back`, { player_id: p.player_id })).then((r) => { if (r) setDone(`Saved ${p.campaign_name}'s sheet to your account.`); }); }}>
              Save back to my account
            </button>
          </li>
        ))}
      </ul>
      {done && <p role="status" className="text-sm text-good">{done}</p>}
      <ErrorText>{m.error}</ErrorText>
    </div>
  );
}

function CharacterCard({ c }: { c: AccountCharacter }) {
  return (
    <li className="card space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-display text-xl font-semibold">{c.name}</h3>
          <p className="text-sm text-ink-soft">{line(c)}</p>
          <p className="text-sm text-ink-soft">
            {c.required_packs.length ? `Needs: ${c.required_packs.map((p) => p.name).join(', ')}` : 'SRD 5.2.1 only: fits every campaign'}
          </p>
        </div>
        <Link className="btn" to={`/characters/${c.id}`}>Edit</Link>
      </div>
      <BringIn c={c} />
      <Copies c={c} />
    </li>
  );
}

/** Start a character: blank, from a premade, or from one of your characters in a campaign. */
function StartCharacter() {
  const nav = useNavigate();
  const { me } = useAuth();
  const m = useMutation();
  const premades = useQuery<Premade[]>('/api/premades').data ?? [];
  const playing = (me?.campaigns ?? []).filter((c) => c.role === 'player' && c.player_id);
  const [premade, setPremade] = useState('');
  const [from, setFrom] = useState('');
  const go = (r: AccountCharacter | undefined) => { if (r) nav(`/characters/${r.id}`); };
  return (
    <Section title="New character">
      <div className="flex flex-wrap items-end gap-2">
        <Link className="btn btn-primary" to="/characters/new">Create a blank character</Link>
      </div>
      {premades.length > 0 && (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void m.run(() => post<AccountCharacter>('/api/characters/from-premade', { premade_id: premade })).then(go); }}>
          <div className="min-w-[14rem] flex-1">
            <label className="label" htmlFor="ch-premade">Start from a premade (level 1)</label>
            <select id="ch-premade" className="field mt-1" value={premade} onChange={(e) => setPremade(e.target.value)}>
              <option value="">Choose a premade…</option>
              {premades.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.race} {p.class_name})</option>)}
            </select>
          </div>
          <button className="btn" disabled={!premade || m.busy}>Use premade</button>
        </form>
      )}
      {playing.length > 0 && (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void m.run(() => post<AccountCharacter>('/api/characters/from-player', { player_id: Number(from) })).then(go); }}>
          <div className="min-w-[14rem] flex-1">
            <label className="label" htmlFor="ch-from">Keep a character you play on your account</label>
            <select id="ch-from" className="field mt-1" value={from} onChange={(e) => setFrom(e.target.value)}>
              <option value="">Choose a character…</option>
              {playing.map((c) => (
                <option key={c.id} value={c.player_id ?? ''}>{c.player_name ?? 'Your character'} in {c.name}</option>
              ))}
            </select>
          </div>
          <button className="btn" disabled={!from || m.busy}>Copy to my account</button>
        </form>
      )}
      <ErrorText>{m.error}</ErrorText>
    </Section>
  );
}

/** Home › Characters: your characters, outside any campaign. */
export default function CharactersPage() {
  const q = useQuery<AccountCharacter[]>('/api/characters');
  const { me } = useAuth();
  const { mine, pid, scrying } = useCurrentCampaign();
  const [selected, setSelected] = useState('');
  const groups = (me?.campaigns ?? []).filter(c => c.role === 'dm' || c.player_id);
  const group = scrying ? mine : groups.find(c => c.id === Number(selected)) ?? groups.find(c => c.id === mine?.id) ?? groups[0];
  const viewer = scrying ? pid : group?.role === 'player' ? group.player_id : null;
  const own = q.data?.flatMap(c => c.copies.filter(p => p.campaign_id === group?.id).map(p => p.player_id)) ?? [];
  return (
    <div className="space-y-4">
      <PageHeader title="Characters"
        actions={<Link className="btn" to="/">Back to Home</Link>} />
      <section aria-labelledby="my-characters" className="space-y-3">
        <h2 id="my-characters" className="font-display text-2xl font-bold">My Characters</h2>
        {groups.some(c => c.role === 'player') && <div className="flex flex-wrap gap-2">
          {groups.filter(c => c.role === 'player').map(c => <Link className="btn" key={c.id} to={`/c/${c.id}/p/${c.player_id}/sheet`}>{c.player_name ?? 'My sheet'} in {c.name}</Link>)}
        </div>}
        <p className="text-sm text-ink-soft">
          Bringing a character into a campaign makes a copy there, which that campaign’s DM can change. When the copy levels up
          or finds new spells, use <strong>Save back to my account</strong> to carry that to your next table. A campaign is
          compatible when it uses every content pack the character needs.
        </p>
        {q.error && <ErrorText>{q.error}</ErrorText>}
        {!q.data ? <Loading what="Loading characters" /> : !q.data.length
          ? <p className="text-ink-soft">No saved account characters yet.</p>
          : <ul className="grid gap-3 lg:grid-cols-2">{q.data.map((c) => <CharacterCard key={c.id} c={c} />)}</ul>}
        <StartCharacter />
      </section>
      <section aria-labelledby="other-characters" className="space-y-3 rounded-xl border border-rule border-l-4 border-l-accent bg-paper-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="other-characters" className="font-display text-2xl font-bold">Other Characters</h2>
          {group && (groups.length > 1 && !scrying
            ? <select className="field max-w-full" aria-label="Shared campaign" value={group.id} onChange={e => setSelected(e.target.value)}>
                {groups.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            : <span className="chip">{group.name}</span>)}
        </div>
        {!group ? <p>Join a campaign to see its party here.</p> : <>
          <p className="text-sm text-ink-soft">{viewer ? 'View a party summary and shared items. If the DM enables Scrying for players, you can also read character sheets.' : 'Characters in your party. View opens the campaign record as DM.'}</p>
          {q.data && <PartyRoster key={group.id + '-' + viewer} cid={group.id} pid={viewer} exclude={viewer ? [viewer] : own} />}
        </>}
      </section>
    </div>
  );
}

/** Create or edit an account character (/characters/new, /characters/:id). */
export function CharacterEditorPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const isNew = !id;
  const q = useQuery<AccountCharacter>(isNew ? null : `/api/characters/${id}`);
  const packs = useQuery<PacksStatus>('/api/compendium/packs').data?.packs ?? [];
  const [chosen, setChosen] = useState<string[] | null>(null);
  if (!isNew && !q.data) return q.error ? <ErrorText>{q.error}</ErrorText> : <Loading />;
  const c = q.data;
  const value = chosen ?? c?.packs ?? [];
  const detected = (c?.required_packs ?? []).filter((p) => p.detected);
  return (
    <div className="space-y-4">
      <PageHeader title={isNew ? 'New character' : `Edit ${c?.name}`} subtitle="On your account. Copies in campaigns don’t change when you save here."
        actions={<Link className="btn" to="/characters">Back to Characters</Link>} />
      <div className="card p-4">
        <PlayerEditor key={c?.id ?? 'new'} onDone={() => nav('/characters')} account={{
          initial: (c?.data ?? {}) as Partial<Player>,
          label: isNew ? 'Create character' : 'Save',
          onSave: (draft) => {
            const data = { ...(c?.data ?? {}), ...draft, class_key: draft.class_key || null };
            return isNew ? post('/api/characters', { data, packs: value }) : put(`/api/characters/${c!.id}`, { data, packs: value });
          },
          onDelete: c ? () => del(`/api/characters/${c.id}`) : undefined,
          extra: (
            <div className="space-y-1">
              <PackChecklist legend="Content packs this character is built with" packs={packs} value={value} onChange={setChosen}
                hint="Campaigns that don’t use all of these can’t take this character." empty="No content packs: this character fits every campaign." />
              {detected.length > 0 && <p className="text-sm text-ink-soft">Also needed, because the sheet uses their entries: {detected.map((p) => p.name).join(', ')}.</p>}
            </div>
          ),
        }} />
      </div>
    </div>
  );
}
