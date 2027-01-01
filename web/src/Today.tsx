import { useEffect, useState } from 'react';
import { messageOf, type Api } from './api';
import { MonthCalendar } from './MonthCalendar';
import { EVENT_LABEL, missedText } from './plan';
import type { DoseItem, EventItem, Person } from './types';

const STATUS_TEXT = { taken: 'Taken', pending: 'Pending', missed: 'Missed', planned: 'Pending' } as const;

export function todayLocal(): string {
  return new Date().toLocaleDateString('en-CA');
}

function eventTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

interface DoseGroup {
  key: string;
  personName: string;
  medicineNickname: string;
  doses: DoseItem[];
}

/** One group per person + medicine, in the order of their first dose of the day. */
export function groupDoses(doses: DoseItem[]): DoseGroup[] {
  const groups = new Map<string, DoseGroup>();
  for (const d of doses) {
    const key = `${d.personId}\u0000${d.medicineNickname}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, personName: d.personName, medicineNickname: d.medicineNickname, doses: [] };
      groups.set(key, g);
    }
    g.doses.push(d);
  }
  return [...groups.values()];
}

export function Today({ api, initialDate }: { api: Api; initialDate?: string }) {
  const [date, setDate] = useState(initialDate ?? todayLocal());
  const [mode, setMode] = useState<'day' | 'month'>('day');
  const [month, setMonth] = useState((initialDate ?? todayLocal()).slice(0, 7));
  const [doses, setDoses] = useState<DoseItem[] | null>(() => api.peek<DoseItem[]>(`/doses?date=${date}`) ?? null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [events, setEvents] = useState<EventItem[] | null>(null);
  const [people, setPeople] = useState<Pick<Person, 'id' | 'name'>[] | null>(() => {
    const p = api.peek<Person[]>('/people');
    return Array.isArray(p) ? p : null;
  });
  /** Selected person in Month; null shows everyone. Day has no filter and always shows everyone. */
  const [personId, setPersonId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setDoses(api.peek<DoseItem[]>(`/doses?date=${date}`) ?? null);
    setError('');
    api
      .get<DoseItem[]>(`/doses?date=${date}`)
      .then((d) => alive && setDoses(d))
      .catch((e) => alive && setError(messageOf(e)));
    return () => {
      alive = false;
    };
  }, [api, date]);

  useEffect(() => {
    let alive = true;
    api.get<Person[]>('/people').then(
      (p) => alive && setPeople(Array.isArray(p) ? p : null),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [api]);

  async function toggle(id: string) {
    if (open === id) return setOpen(null);
    setOpen(id);
    setEvents(null);
    try {
      setEvents(await api.get<EventItem[]>(`/doses/${id}/events`));
    } catch (e) {
      setError(messageOf(e));
    }
  }

  const nextStep = people?.length === 0 && (
    <div className="card stack">
      <a className="button" href="#/people">
        Add the first person you care for
      </a>
    </div>
  );

  const modeSwitch = (
    <div className="segmented" role="group" aria-label="View">
      <button type="button" aria-pressed={mode === 'day'} onClick={() => setMode('day')}>
        Day
      </button>
      <button
        type="button"
        aria-pressed={mode === 'month'}
        onClick={() => {
          setMonth(date.slice(0, 7));
          setMode('month');
        }}
      >
        Month
      </button>
    </div>
  );

  const peopleRow = people && people.length > 1 && (
    <div className="people-row" role="group" aria-label="People">
      {[{ id: null, name: 'All' }, ...people].map((p) => (
        <button key={p.id ?? 'all'} type="button" className="key-item" aria-pressed={personId === p.id} onClick={() => setPersonId(p.id)}>
          {p.name}
        </button>
      ))}
    </div>
  );

  if (mode === 'month') {
    return (
      <section className="stack">
        <h1>Overview</h1>
        {nextStep}
        {modeSwitch}
        {peopleRow}
        <MonthCalendar
          api={api}
          month={month}
          personId={personId}
          today={initialDate ?? todayLocal()}
          onMonthChange={setMonth}
          onPickDay={(d) => {
            setDate(d);
            setMode('day');
          }}
        />
      </section>
    );
  }

  return (
    <section className="stack">
      <h1>Overview</h1>
      {nextStep}
      {modeSwitch}
      <label>
        Date
        <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {doses && doses.length === 0 && <p className="hint">No doses on this day.</p>}
      {doses &&
        groupDoses(doses).map((g) => (
          <article className="card stack" key={g.key} aria-label={`${g.personName} · ${g.medicineNickname}`}>
            <h3 className="dose-head">
              <strong>{g.personName}</strong> · {g.medicineNickname}
            </h3>
            {g.doses.map((d) =>
              d.status === 'planned' ? (
                // A later day: not saved yet, so no steps and nothing to open. Shown as Pending (Mehmet's choice).
                <div className="dose-row" key={d.id}>
                  <div className="dose planned">
                    <span className="time">{d.localDue}</span>
                    <span className="chip pending" data-testid={`status-${d.id}`} data-status={d.status}>
                      {STATUS_TEXT.pending}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="dose-row" key={d.id}>
                  <button type="button" className="dose" aria-expanded={open === d.id} onClick={() => void toggle(d.id)}>
                    <span className="time">{d.localDue}</span>
                    <span className={`chip ${d.status}`} data-testid={`status-${d.id}`} data-status={d.status}>
                      {STATUS_TEXT[d.status]}
                    </span>
                  </button>
                  <div className="detail">
                    {d.stepIndex > 0 && d.totalSteps > 0 && <p>{`step ${Math.min(d.stepIndex, d.totalSteps)} of ${d.totalSteps}`}</p>}
                    {d.status === 'missed' && d.missedReason && <p>{`Missed: ${missedText(d.missedReason, d.called)}.`}</p>}
                    {d.confirmedVia && (
                      <p>
                        confirmed by {d.confirmedVia === 'telegram' ? 'Telegram' : d.confirmedVia === 'whatsapp' ? 'WhatsApp' : 'phone call'}
                        {d.confirmedLocal ? ` at ${d.confirmedLocal}` : ''}
                        {d.late ? ' (late)' : ''}
                      </p>
                    )}
                  </div>
                  {open === d.id && (
                    <ul className="events">
                      {events === null && <li>Loading…</li>}
                      {events?.length === 0 && <li>No events yet.</li>}
                      {events?.map((e) => (
                        <li key={e.id}>
                          <span className="time">{eventTime(e.createdAt)}</span> {EVENT_LABEL[e.type] ?? e.type}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ),
            )}
          </article>
        ))}
    </section>
  );
}
