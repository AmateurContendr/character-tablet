import { Link, Navigate, useParams } from 'react-router-dom';
import { useQuery } from '@/api/client';
import { ErrorText, HpBar, Loading, Section, Stat, cap, signed } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { SheetTab } from '@/ui/pages/player/PlayerSheetPage';
import type { Teammate, TeammateRow } from './api';

const ORD = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];

/**
 * The Scrying add-on, for players (when the DM ticks "Enable for Players"): a read-only look at a teammate's
 * character, to help them strategize or troubleshoot. The server sends only what a teammate may see
 * (app.services.scrying): never their notes, backstory, coins, unshared items or faction standing.
 */
export default function TeammatesPage() {
  const params = useParams();
  const cid = Number(params.cid);
  const pid = Number(params.pid);
  const tid = params.tid ? Number(params.tid) : null;
  const base = `/api/campaigns/${cid}/as-player/${pid}/teammates`;
  const list = useQuery<TeammateRow[]>(base);
  if (!list.data) return list.error ? <ErrorText>{list.error}</ErrorText> : <Loading what="Loading teammates" />;
  const mates = list.data;
  if (!tid && mates.length) return <Navigate to={`/c/${cid}/p/${pid}/addons/scrying/${mates[0]!.id}`} replace />;
  return (
    <div className="space-y-3">
      <PageHeader title="Scrying" subtitle="Look at a teammate's character to help them plan. You can't change anything here." />
      {!mates.length ? <p className="text-ink-soft">No other characters in this campaign yet.</p> : (
        <nav aria-label="Teammates" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {mates.map((m) => (
            <Link key={m.id} to={`/c/${cid}/p/${pid}/addons/scrying/${m.id}`} aria-current={m.id === tid ? 'page' : undefined}
              className={`btn shrink-0 ${m.id === tid ? 'btn-primary' : ''}`}>{m.name}</Link>
          ))}
        </nav>
      )}
      {tid && <TeammateView key={tid} url={`${base}/${tid}`} />}
    </div>
  );
}

function TeammateView({ url }: { url: string }) {
  const q = useQuery<Teammate>(url, { pollMs: 30_000 });
  if (!q.data) return q.error ? <ErrorText>{q.error}</ErrorText> : <Loading />;
  const t = q.data;
  const first = t.name.split(' ')[0] ?? t.name;
  const sub = [t.race, t.class_name && `${t.class_name} ${t.level}`, t.subclass, t.background].filter(Boolean).join(' · ');
  const s = t.spell_slots;
  const slots = s.max.map((m, i) => ({ level: i + 1, max: m, left: m - (s.used[i] ?? 0) })).filter((x) => x.max > 0);
  return (
    <div className="space-y-3">
      <section className="card flex flex-wrap items-center gap-3 p-4" aria-label={t.name}>
        {t.has_portrait ? (
          <img src={`${url}/portrait`} alt={`Picture of ${t.name}`} className="h-16 w-16 shrink-0 rounded-full border border-rule object-cover" />
        ) : (
          <span aria-hidden="true" className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-accent font-display text-xl font-bold text-accent-ink">
            {t.name.trim().charAt(0).toUpperCase() || '?'}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-display text-xl font-bold">{t.name}</h2>
          {sub && <p className="text-sm text-ink-soft">{sub}</p>}
        </div>
        <span className="chip">Read-only</span>
      </section>
      <div className="grid gap-3 lg:grid-cols-2">
        <Section title="Right now">
          <HpBar c={t} />
          <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Conditions">
            {t.conditions.length ? t.conditions.map((c) => <span key={c} className="chip">{cap(c)}</span>) : <span className="text-sm text-ink-soft">No conditions.</span>}
            {t.concentrating_on && <span className="chip">Concentrating on {t.concentrating_on}</span>}
          </div>
          <div className="mt-2 grid grid-cols-4 gap-1.5">
            <Stat label="AC" value={t.armor_class} />
            <Stat label="Init" value={signed(t.derived.initiative_bonus)} />
            <Stat label="Speed" value={t.speed} />
            <Stat label="Spell DC" value={t.derived.spell_save_dc ?? '—'} />
          </div>
        </Section>
        <Section title="Spell slots left">
          {!slots.length && !s.pact_max ? <p className="text-ink-soft">No spell slots.</p> : (
            <ul className="space-y-1">
              {slots.map((l) => (
                <li key={l.level} className="flex items-center gap-2">
                  <span className="w-10 font-semibold">{ORD[l.level - 1]}</span>
                  <span className="flex gap-1" role="img" aria-label={`${l.left} of ${l.max} left`}>
                    {Array.from({ length: l.max }, (_, i) => (
                      <span key={i} className={`inline-block h-5 w-5 rounded-full border-2 border-accent ${i < l.left ? 'bg-accent' : ''}`} />
                    ))}
                  </span>
                </li>
              ))}
              {s.pact_max > 0 && <li><span className="font-semibold">Pact slots</span> {s.pact_max - s.pact_used} / {s.pact_max}</li>}
            </ul>
          )}
        </Section>
        <Section title="Attacks">
          {t.attacks.length ? (
            <ul className="divide-y divide-rule">
              {t.attacks.map((a, i) => (
                <li key={`${a.name}-${i}`} className="flex flex-wrap justify-between gap-2 py-1">
                  <span className="font-semibold">{a.name}</span>
                  <span className="text-ink-soft">{signed(a.to_hit)} to hit{a.damage_dice && ` · ${a.damage_dice}${a.damage_bonus ? signed(a.damage_bonus) : ''} ${a.damage_type}`}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-ink-soft">No attacks.</p>}
        </Section>
        <Section title="Items they share">
          {t.shared_items.length ? (
            <ul className="divide-y divide-rule">
              {t.shared_items.map((i) => (
                <li key={i.id} className="py-1">{i.quantity > 1 && <strong>{i.quantity}× </strong>}{i.name}{i.rarity && <span className="ml-1 text-sm text-ink-soft">· {i.rarity}</span>}</li>
              ))}
            </ul>
          ) : <p className="text-ink-soft">{first} hasn't shared any items.</p>}
        </Section>
      </div>
      <SheetTab p={t} whose={`${first}'s`} />
      <p className="text-sm text-ink-soft">Private to {first}: notes, backstory, coins, items they haven't shared, and faction standing.</p>
    </div>
  );
}
