import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { post, put, useMutation, useQuery } from '@/api/client';
import { ErrorText, Loading, Section } from '@/ui/components/common';
import { PageHeader } from '@/ui/components/PageHeader';
import { addonBase, CALENDAR, type CalendarMonth, type CalendarPreset, type CalendarView } from './api';

/**
 * The Calendar add-on: the campaign's date. The DM chooses a calendar (real world, custom, or one from a content
 * pack), enters the current year (the date starts on its first day), and moves the date on. Players see the date.
 */
export default function CalendarPage() {
  const params = useParams();
  const cid = Number(params.cid);
  const pid = params.pid ? Number(params.pid) : null;
  const dm = !pid;
  const base = `${addonBase(cid, pid)}/addons/${CALENDAR}`;
  const { data, error } = useQuery<CalendarView>(base, { pollMs: dm ? undefined : 30000 });
  const [choosing, setChoosing] = useState(false);
  if (error) return <ErrorText>{error}</ErrorText>;
  if (!data) return <Loading />;
  const showChooser = dm && (choosing || !data.calendar);
  return (
    <div className="space-y-3">
      <PageHeader title={data.title} subtitle={data.today?.label ?? (dm ? 'Choose a calendar to start' : 'No calendar yet')}
        actions={dm && data.calendar && !choosing ? <button className="btn" onClick={() => setChoosing(true)}>Change calendar</button> : undefined} />
      {showChooser && data.presets && (
        <Section title="Choose a calendar">
          <CalendarChooser base={base} presets={data.presets} onDone={() => setChoosing(false)} onCancel={data.calendar ? () => setChoosing(false) : undefined} />
        </Section>
      )}
      {data.calendar && data.today && !showChooser && (
        <>
          <Section title="Today">
            <p className="font-display text-2xl font-semibold" aria-live="polite">{data.today.label}</p>
            <p className="text-sm text-ink-soft">
              {data.calendar.name}{data.calendar.source ? ` · from ${data.calendar.source} (User-created)` : ''} · {data.calendar.months.length} months, {data.calendar.days_in_year} days this year
            </p>
            {dm && <DateControls key={data.today.label} base={base} view={data} />}
          </Section>
          <Section title={`${data.today.month_name} ${data.today.year}${data.calendar.year_label ? ` ${data.calendar.year_label}` : ''}`}>
            <MonthGrid days={data.calendar.months[data.today.month - 1]!.days} today={data.today.day} />
          </Section>
          <Section title="Months">
            <ol className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3" aria-label="Months">
              {data.calendar.months.map((m, i) => (
                <li key={i} className={`flex justify-between rounded-lg border px-3 py-2 ${i + 1 === data.today!.month ? 'border-2 border-accent font-bold' : 'border-rule'}`}
                  aria-current={i + 1 === data.today!.month ? 'date' : undefined}>
                  <span>{i + 1}. {m.name}</span><span className="text-ink-soft">{m.days} {m.days === 1 ? 'day' : 'days'}</span>
                </li>
              ))}
            </ol>
          </Section>
        </>
      )}
    </div>
  );
}

function MonthGrid({ days, today }: { days: number; today: number }) {
  return (
    <ol className="grid grid-cols-7 gap-1 sm:grid-cols-10" aria-label="Days of this month">
      {Array.from({ length: days }, (_, i) => i + 1).map((d) => (
        <li key={d} aria-current={d === today ? 'date' : undefined}
          className={`flex h-11 items-center justify-center rounded-lg border ${d === today ? 'border-2 border-accent bg-accent font-bold text-accent-ink' : d < today ? 'border-rule text-ink-soft' : 'border-rule'}`}>
          {d}
        </li>
      ))}
    </ol>
  );
}

function DateControls({ base, view }: { base: string; view: CalendarView }) {
  const { run, busy, error } = useMutation();
  const t = view.today!;
  const months = view.calendar!.months;
  const [n, setN] = useState('1');
  const [date, setDate] = useState({ year: String(t.year), month: t.month, day: String(t.day) });
  const go = (days: number) => run(() => post(`${base}/advance`, { days }));
  return (
    <div className="mt-3 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn" disabled={busy} onClick={() => go(-1)}>◀ Previous day</button>
        <button className="btn btn-primary" disabled={busy} onClick={() => go(1)}>Next day ▶</button>
        <button className="btn" disabled={busy} onClick={() => go(7)}>+7 days</button>
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); const d = Number(n); if (d) void go(d); }}>
          <div>
            <label className="label block" htmlFor="cal-days">Days</label>
            <input id="cal-days" className="field mt-1 w-24" inputMode="numeric" value={n} onChange={(e) => setN(e.target.value.replace(/[^0-9-]/g, ''))} />
          </div>
          <button className="btn" disabled={busy}>Move on</button>
        </form>
      </div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => put(`${base}/date`, { year: Number(date.year), month: date.month, day: Number(date.day) })); }}>
        <div>
          <label className="label block" htmlFor="cal-set-day">Day</label>
          <input id="cal-set-day" className="field mt-1 w-20" inputMode="numeric" value={date.day} onChange={(e) => setDate({ ...date, day: e.target.value.replace(/\D/g, '') })} />
        </div>
        <div>
          <label className="label block" htmlFor="cal-set-month">Month</label>
          <select id="cal-set-month" className="field mt-1 w-auto" value={date.month} onChange={(e) => setDate({ ...date, month: Number(e.target.value) })}>
            {months.map((m, i) => <option key={i} value={i + 1}>{m.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label block" htmlFor="cal-set-year">Year</label>
          <input id="cal-set-year" className="field mt-1 w-28" inputMode="numeric" value={date.year} onChange={(e) => setDate({ ...date, year: e.target.value.replace(/[^0-9-]/g, '') })} />
        </div>
        <button className="btn" disabled={busy}>Set date</button>
      </form>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/** Real world, a content-pack calendar, or a custom one; then the current year. */
function CalendarChooser({ base, presets, onDone, onCancel }: { base: string; presets: CalendarPreset[]; onDone: () => void; onCancel?: () => void }) {
  const { run, busy, error } = useMutation();
  const [choice, setChoice] = useState<string>('real');
  const preset = presets.find((p) => p.key === choice);
  const [year, setYear] = useState(String(presets[0]!.default_year));
  const [custom, setCustom] = useState<{ name: string; label: string; perMonth: string; months: CalendarMonth[] }>({
    name: '', label: '', perMonth: '30', months: Array.from({ length: 12 }, () => ({ name: '', days: 30 })),
  });
  const pick = (key: string) => {
    setChoice(key);
    const p = presets.find((x) => x.key === key);
    setYear(String(p ? p.default_year : 1));
  };
  const setCount = (n: number) => {
    const count = Math.max(1, Math.min(40, n || 1));
    const per = Math.max(1, Number(custom.perMonth) || 1);
    setCustom({ ...custom, months: Array.from({ length: count }, (_, i) => custom.months[i] ?? { name: '', days: per }) });
  };
  const submit = () => {
    const y = year.trim() === '' ? undefined : Number(year);
    const body = choice === 'custom'
      ? { kind: 'custom', name: custom.name, year_label: custom.label, year: y, months: custom.months }
      : preset?.kind === 'pack' ? { kind: 'pack', pack_key: preset.key, year: y } : { kind: 'real', year: y };
    void run(() => put(base, body)).then((r) => r && onDone());
  };
  const packs = presets.filter((p) => p.kind === 'pack');
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <fieldset>
        <legend className="font-semibold">Calendar</legend>
        <div className="mt-1 grid gap-2 sm:grid-cols-2">
          {[...presets.map((p) => ({ key: p.key, title: p.name, sub: p.kind === 'pack' ? `From your content pack ${p.source} · starts in ${p.default_year}${p.year_label ? ` ${p.year_label}` : ''}` : `12 months, leap years · starts in ${p.default_year}` })),
            { key: 'custom', title: 'Custom calendar', sub: 'Set the number of months and the days in each' }].map((o) => (
            <label key={o.key} className={`flex min-h-[44px] cursor-pointer items-start gap-2 rounded-lg border p-2 ${choice === o.key ? 'border-2 border-accent' : 'border-rule'}`}>
              <input type="radio" name="calendar-kind" className="mt-1" checked={choice === o.key} onChange={() => pick(o.key)} />
              <span><strong>{o.title}</strong><br /><span className="text-sm text-ink-soft">{o.sub}</span></span>
            </label>
          ))}
        </div>
        {!packs.length && (
          <p className="mt-2 text-sm text-ink-soft">
            Your own setting’s calendar can come from a content pack: add a “calendars” list (name, months with days, default year) to a pack file.
          </p>
        )}
      </fieldset>

      {choice === 'custom' && (
        <fieldset className="space-y-2 rounded-lg border border-rule p-2">
          <legend className="px-1 font-semibold">Custom calendar</legend>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="label block" htmlFor="cal-name">Name</label>
              <input id="cal-name" className="field mt-1" value={custom.name} placeholder="Custom calendar" onChange={(e) => setCustom({ ...custom, name: e.target.value })} />
            </div>
            <div>
              <label className="label block" htmlFor="cal-count">Number of months</label>
              <input id="cal-count" className="field mt-1 w-24" type="number" min={1} max={40} value={custom.months.length} onChange={(e) => setCount(Number(e.target.value))} />
            </div>
            <div>
              <label className="label block" htmlFor="cal-per">Days per month</label>
              <input id="cal-per" className="field mt-1 w-24" type="number" min={1} max={400} value={custom.perMonth} onChange={(e) => setCustom({ ...custom, perMonth: e.target.value })} />
            </div>
            <button type="button" className="btn" onClick={() => {
              const per = Math.max(1, Number(custom.perMonth) || 1);
              setCustom({ ...custom, months: custom.months.map((m) => ({ ...m, days: per })) });
            }}>Apply to every month</button>
            <div>
              <label className="label block" htmlFor="cal-era">After the year (optional)</label>
              <input id="cal-era" className="field mt-1 w-28" value={custom.label} maxLength={20} placeholder="e.g. AE" onChange={(e) => setCustom({ ...custom, label: e.target.value })} />
            </div>
          </div>
          <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" aria-label="Months of the custom calendar">
            {custom.months.map((m, i) => (
              <li key={i} className="flex items-end gap-2">
                <div className="flex-1">
                  <label className="label block" htmlFor={`cal-m-${i}`}>Month {i + 1} name</label>
                  <input id={`cal-m-${i}`} className="field mt-1" value={m.name} placeholder={`Month ${i + 1}`}
                    onChange={(e) => setCustom({ ...custom, months: custom.months.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                </div>
                <div>
                  <label className="label block" htmlFor={`cal-d-${i}`}>Days</label>
                  <input id={`cal-d-${i}`} className="field mt-1 w-20" type="number" min={1} max={400} value={m.days}
                    onChange={(e) => setCustom({ ...custom, months: custom.months.map((x, j) => (j === i ? { ...x, days: Math.max(1, Number(e.target.value) || 1) } : x)) })} />
                </div>
              </li>
            ))}
          </ol>
        </fieldset>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label className="label block" htmlFor="cal-year">Current year</label>
          <input id="cal-year" className="field mt-1 w-32" inputMode="numeric" required value={year} onChange={(e) => setYear(e.target.value.replace(/[^0-9-]/g, ''))} />
        </div>
        <p className="pb-2 text-sm text-ink-soft">The date starts on the first day of the year.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={busy}>Use this calendar</button>
        {onCancel && <button type="button" className="btn" onClick={onCancel}>Cancel</button>}
      </div>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}
