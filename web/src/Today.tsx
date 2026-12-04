import { useEffect, useState } from 'react';
import { messageOf, type Api } from './api';
import { EVENT_LABEL, MISSED_REASON } from './plan';
import type { DoseItem, EventItem } from './types';

const STATUS_TEXT = { taken: 'Taken', pending: 'Pending', missed: 'Missed' } as const;

export function todayLocal(): string {
  return new Date().toLocaleDateString('en-CA');
}

function eventTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function Today({ api }: { api: Api }) {
  const [date, setDate] = useState(todayLocal());
  const [doses, setDoses] = useState<DoseItem[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [events, setEvents] = useState<EventItem[] | null>(null);

  useEffect(() => {
    let alive = true;
    setDoses(null);
    setError('');
    api
      .get<DoseItem[]>(`/doses?date=${date}`)
      .then((d) => alive && setDoses(d))
      .catch((e) => alive && setError(messageOf(e)));
    return () => {
      alive = false;
    };
  }, [api, date]);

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

  return (
    <section className="stack">
      <h1>Today</h1>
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
      {doses?.map((d) => (
        <div className="card" key={d.id}>
          <button type="button" className="dose" aria-expanded={open === d.id} onClick={() => void toggle(d.id)}>
            <span className="time">{d.localDue}</span>
            <span className="grow">
              <strong>{d.personName}</strong>
              <br />
              {d.medicineNickname}
            </span>
            <span className="status" data-testid={`status-${d.id}`} data-status={d.status}>
              <span className={`dot ${d.status}`} aria-hidden="true" />
              {STATUS_TEXT[d.status]}
            </span>
          </button>
          <div className="detail">
            {d.stepIndex > 0 && d.totalSteps > 0 && <p>{`step ${Math.min(d.stepIndex, d.totalSteps)} of ${d.totalSteps}`}</p>}
            {d.status === 'missed' && d.missedReason && <p>Missed: {MISSED_REASON[d.missedReason] ?? d.missedReason}.</p>}
            {d.confirmedVia && (
              <p>
                confirmed by {d.confirmedVia === 'telegram' ? 'Telegram' : 'phone call'}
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
      ))}
    </section>
  );
}
