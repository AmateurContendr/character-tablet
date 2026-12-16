import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { del, post, useMutation, useQuery } from '@/api/client';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { addonBase, TRAVEL, type Journey, type Trip, type TravelView } from './api';

export function duration(j: Pick<Journey, 'days' | 'hours'>): string {
  const parts = [j.days ? `${j.days} ${j.days === 1 ? 'day' : 'days'}` : '', j.hours ? `${j.hours} ${j.hours === 1 ? 'hour' : 'hours'}` : ''];
  return parts.filter(Boolean).join(', ') || 'Under an hour';
}

/**
 * The Travel add-on: how long a journey takes at each pace of the SRD Travel Pace table (worked out by the server),
 * and the journey log. Setting out moves the Calendar add-on's date on by the days the journey takes.
 */
export default function TravelPage() {
  const params = useParams();
  const cid = Number(params.cid);
  const pid = params.pid ? Number(params.pid) : null;
  const dm = !pid;
  const base = `${addonBase(cid, pid)}/addons/${TRAVEL}`;
  const { data, error } = useQuery<TravelView>(base, { pollMs: dm ? undefined : 30000 });
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  return (
    <div className="space-y-3">
      <PageHeader title={data.title} subtitle={data.calendar ? `Today: ${data.calendar.label}` : 'Journeys and travel pace'} />
      {dm && <Planner base={base} hasCalendar={!!data.calendar} />}
      <Section title="Journey log">
        {data.trips.length ? (
          <ol className="space-y-2" aria-label="Journey log">
            {data.trips.map((t) => <TripRow key={t.id} t={t} base={base} dm={dm} />)}
          </ol>
        ) : <p className="text-ink-soft">No journeys yet.</p>}
      </Section>
      <Section title="Travel pace">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Travel Pace table (SRD 5.2.1)</caption>
          <thead><tr><th scope="col">Pace</th><th scope="col">Minute</th><th scope="col">Hour</th><th scope="col">Day</th></tr></thead>
          <tbody>
            {data.paces.map((p) => (
              <tr key={p.name} className="border-t border-rule align-top">
                <th scope="row" className="py-1 pr-2">{p.name}</th>
                <td className="py-1">{p.feet_per_minute} feet</td><td className="py-1">{p.miles_per_hour} miles</td><td className="py-1">{p.miles_per_day} miles</td>
              </tr>
            ))}
          </tbody>
        </table>
        <ul className="mt-2 space-y-1 text-sm">{data.paces.map((p) => <li key={p.name}><strong>{p.name}.</strong> {p.effect}</li>)}</ul>
        <p className="mt-1 text-xs text-ink-soft">SRD 5.2.1 › Exploration › Travel Pace.</p>
      </Section>
    </div>
  );
}

function TripRow({ t, base, dm }: { t: Trip; base: string; dm: boolean }) {
  const { run, busy, error } = useMutation();
  const where = [t.origin, t.destination].filter(Boolean).join(' → ') || 'A journey';
  return (
    <li className="rounded-lg border border-rule p-2">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="flex-1">{where}</strong>
        {dm && <button className="btn btn-ghost" disabled={busy} aria-label={`Remove ${where} from the log`} onClick={() => void run(() => del(`${base}/trips/${t.id}`))}>✕</button>}
      </div>
      <p className="text-sm">{t.miles} miles at a {t.pace} pace · {duration(t)}</p>
      {(t.set_out || t.arrived) && <p className="text-sm text-ink-soft">{t.set_out && `Set out ${t.set_out}`}{t.arrived && ` · arrived ${t.arrived}`}</p>}
      {t.note && <p className="text-sm text-ink-soft">{t.note}</p>}
      <ErrorText>{error}</ErrorText>
    </li>
  );
}

function Planner({ base, hasCalendar }: { base: string; hasCalendar: boolean }) {
  const plan = useMutation();
  const go = useMutation();
  const [form, setForm] = useState({ origin: '', destination: '', miles: '', note: '' });
  const [advance, setAdvance] = useState(true);
  const [plans, setPlans] = useState<Journey[] | null>(null);
  const miles = Number(form.miles);
  const workOut = async () => {
    const r = await plan.run(() => post<Journey[]>(`${base}/plan`, { miles }));
    if (r) setPlans(r);
  };
  const setOut = async (pace: string) => {
    const r = await go.run(() => post(`${base}/trips`, { ...form, miles, pace, advance_calendar: advance }));
    if (r) { setPlans(null); setForm({ origin: '', destination: '', miles: '', note: '' }); }
  };
  return (
    <Section title="Plan a journey">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void workOut(); }}>
        <div>
          <label className="label" htmlFor="trip-from">From</label>
          <input id="trip-from" className="field mt-1" value={form.origin} maxLength={120} onChange={(e) => setForm({ ...form, origin: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="trip-to">To</label>
          <input id="trip-to" className="field mt-1" value={form.destination} maxLength={120} onChange={(e) => setForm({ ...form, destination: e.target.value })} />
        </div>
        <div>
          <label className="label block" htmlFor="trip-miles">Distance (miles)</label>
          <input id="trip-miles" className="field mt-1 w-28" inputMode="decimal" required value={form.miles}
            onChange={(e) => { setForm({ ...form, miles: e.target.value.replace(/[^0-9.]/g, '') }); setPlans(null); }} />
        </div>
        <button className="btn btn-primary" disabled={plan.busy || !(miles > 0)}>Work out travel time</button>
      </form>
      <ErrorText>{plan.error}</ErrorText>
      {plans && (
        <div className="mt-3 space-y-2">
          <div>
            <label className="label" htmlFor="trip-note">Note (optional)</label>
            <input id="trip-note" className="field mt-1" value={form.note} maxLength={500} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </div>
          {hasCalendar && (
            <label className="chip min-h-[44px]"><input type="checkbox" checked={advance} onChange={(e) => setAdvance(e.target.checked)} /> Move the calendar on when they set out</label>
          )}
          <ul className="grid gap-2 md:grid-cols-3" aria-label="Travel times">
            {plans.map((j) => (
              <li key={j.pace} className="flex flex-col gap-1 rounded-lg border border-rule p-2">
                <strong>{j.pace} pace</strong>
                <span className="text-lg font-semibold">{duration(j)}</span>
                <span className="text-sm text-ink-soft">{j.miles_per_day} miles a day, {j.miles_per_hour} an hour{hasCalendar && advance ? ` · calendar +${j.calendar_days} ${j.calendar_days === 1 ? 'day' : 'days'}` : ''}</span>
                <span className="text-sm">{j.effect}</span>
                <button className="btn mt-auto" disabled={go.busy} onClick={() => void setOut(j.pace)}>Set out at a {j.pace} pace</button>
              </li>
            ))}
          </ul>
          <ErrorText>{go.error}</ErrorText>
        </div>
      )}
    </Section>
  );
}
