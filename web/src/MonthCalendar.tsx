/** Month view of the Overview page: one short tag per medicine per day (e.g. "Re"). Tap a day to open it. */
import { useEffect, useState } from 'react';
import { messageOf, type Api } from './api';

export interface CalendarDose {
  medicineId: string;
  personId: string;
  personName: string;
  medicineNickname: string;
  status: string;
}
interface CalendarDay {
  date: string;
  doses: CalendarDose[];
}

/**
 * Medicine colours, dark enough for white letters. Nothing green (taken) or red (missed): ochre, slate,
 * brown, mauve, charcoal. Repeats after five.
 */
export const MED_COLOURS = ['#9A7628', '#5B6478', '#7A5C43', '#85587A', '#4A4A4A'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export interface Dot {
  medicineId: string;
  label: string;
  /** missed: any dose missed; taken: all taken; open: still to come (pending or planned). */
  state: 'missed' | 'taken' | 'open';
}

/**
 * Short tags for medicine names: two words → their first letters ("D Vitamin" → "DV");
 * one word → its first two letters ("Revive" → "Re"). Names that would share a tag get three letters.
 */
export function shortCodes(names: string[]): string[] {
  const two = names.map((n) => {
    const words = n.trim().split(/\s+/).filter(Boolean);
    if (words.length >= 2) return (words[0]![0]! + words[1]![0]!).toUpperCase();
    const w = words[0] ?? '?';
    return w[0]!.toUpperCase() + w.slice(1, 2).toLowerCase();
  });
  return two.map((code, i) => {
    if (two.filter((c) => c === code).length === 1) return code;
    const flat = names[i]!.replace(/\s+/g, '');
    return flat[0]!.toUpperCase() + flat.slice(1, 3).toLowerCase();
  });
}

/** One dot per medicine for a day. */
export function dayDots(doses: CalendarDose[]): Dot[] {
  const byMed = new Map<string, { label: string; statuses: string[] }>();
  for (const d of doses) {
    const e = byMed.get(d.medicineId) ?? { label: `${d.personName} · ${d.medicineNickname}`, statuses: [] };
    e.statuses.push(d.status);
    byMed.set(d.medicineId, e);
  }
  return [...byMed].map(([medicineId, { label, statuses }]) => ({
    medicineId,
    label,
    state: statuses.includes('missed') ? 'missed' : statuses.every((s) => s === 'taken') ? 'taken' : 'open',
  }));
}

/** "2026-12" → "2027-01" (delta +1) or "2026-11" (delta -1). */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const n = y * 12 + (m - 1) + delta;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
}

/** Monday-first column (0–6) of a "YYYY-MM-DD" date. */
function column(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

interface Props {
  api: Api;
  /** "YYYY-MM" */
  month: string;
  /** "YYYY-MM-DD", marked in the grid. */
  today: string;
  /** Show only this person's medicines; null shows everyone. */
  personId?: string | null;
  onMonthChange(month: string): void;
  onPickDay(date: string): void;
}

export function MonthCalendar({ api, month, today, personId = null, onMonthChange, onPickDay }: Props) {
  const [days, setDays] = useState<CalendarDay[] | null>(() => api.peek<{ days: CalendarDay[] }>(`/calendar?month=${month}`)?.days ?? null);
  const [error, setError] = useState('');
  /** Medicine picked in the colour key: show only that one. */
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => setPicked(null), [personId]);

  useEffect(() => {
    let alive = true;
    setDays(api.peek<{ days: CalendarDay[] }>(`/calendar?month=${month}`)?.days ?? null);
    setError('');
    api
      .get<{ days: CalendarDay[] }>(`/calendar?month=${month}`)
      .then((r) => alive && setDays(r.days))
      .catch((e) => alive && setError(messageOf(e)));
    return () => {
      alive = false;
    };
  }, [api, month]);

  const [y, m] = month.split('-').map(Number) as [number, number];
  const title = `${MONTHS[m - 1]} ${y}`;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const all: CalendarDay[] = Array.from({ length: daysInMonth }, (_, i) => {
    const date = `${month}-${String(i + 1).padStart(2, '0')}`;
    return days?.find((d) => d.date === date) ?? { date, doses: [] };
  });

  // Colours follow the medicine order of the month (person, then name), so they stay put while you browse.
  const meds = new Map<string, string>();
  for (const d of all) for (const x of d.doses) meds.set(x.medicineId, `${x.personName} · ${x.medicineNickname}`);
  const ordered = [...meds].sort((a, b) => a[1].localeCompare(b[1]));
  const colour = new Map(ordered.map(([id], i) => [id, MED_COLOURS[i % MED_COLOURS.length]!]));
  const nickname = new Map<string, string>();
  const owner = new Map<string, string>();
  for (const d of all) {
    for (const x of d.doses) {
      nickname.set(x.medicineId, x.medicineNickname);
      owner.set(x.medicineId, x.personId);
    }
  }
  const codes = shortCodes(ordered.map(([id]) => nickname.get(id) ?? '?'));
  const code = new Map(ordered.map(([id], i) => [id, codes[i]!]));

  // The key: everyone's medicines with the person's name, or one person's medicines without it.
  const key = ordered.filter(([id]) => personId === null || owner.get(id) === personId).map(([id, label]) => ({ id, label: personId === null ? label : nickname.get(id)! }));
  // A picked medicine that this month does not have must not empty the calendar.
  const only = key.some((k) => k.id === picked) ? picked : null;
  const visible = (x: CalendarDose) => (only ? x.medicineId === only : personId === null || x.personId === personId);

  const cells: (CalendarDay | null)[] = [...Array<null>(column(all[0]!.date)).fill(null), ...all];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));

  return (
    <div className="calendar stack">
      <div className="calendar-head">
        <button type="button" className="secondary square" aria-label="Previous month" onClick={() => onMonthChange(shiftMonth(month, -1))}>
          ‹
        </button>
        <h2>{title}</h2>
        <button type="button" className="secondary square" aria-label="Next month" onClick={() => onMonthChange(shiftMonth(month, 1))}>
          ›
        </button>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <table className="calendar-grid" role="grid" aria-label={title}>
        <thead>
          <tr>
            {WEEKDAYS.map((w) => (
              <th key={w} role="columnheader" scope="col">
                {w}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, wi) => (
            <tr key={wi}>
              {week.map((day, di) => {
                if (!day) return <td key={di} role="gridcell" />;
                const dots = dayDots(day.doses.filter(visible));
                const dayNum = Number(day.date.slice(8));
                const words = dots.map((d) => (d.state === 'open' ? d.label : `${d.label} ${d.state}`)).join(', ');
                const name = `${WEEKDAYS[column(day.date)]} ${dayNum} ${MONTHS[m - 1]}${words ? `: ${words}` : ''}`;
                return (
                  <td key={di} role="gridcell">
                    <button
                      type="button"
                      className="calendar-day"
                      aria-label={name}
                      aria-current={day.date === today ? 'date' : undefined}
                      onClick={() => onPickDay(day.date)}
                    >
                      <span className="calendar-num">{dayNum}</span>
                      <span className="calendar-tags" aria-hidden="true">
                        {dots.map((d) => (
                          <span key={d.medicineId} className={`cal-tag ${d.state}`} style={d.state === 'open' ? { background: colour.get(d.medicineId) } : undefined}>
                            {code.get(d.medicineId)}
                          </span>
                        ))}
                      </span>
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="calendar-key" aria-label="Colour key">
        {key.map(({ id, label }) => (
          <li key={id}>
            <button
              type="button"
              className="key-item"
              aria-label={`Show only ${label}`}
              aria-pressed={only === id}
              onClick={() => setPicked(only === id ? null : id)}
            >
              <span className="cal-tag" style={{ background: colour.get(id) }} aria-hidden="true">
                {code.get(id)}
              </span>
              {label}
            </button>
          </li>
        ))}
        <li>
          <span className="cal-tag taken">Taken</span>
        </li>
        <li>
          <span className="cal-tag missed">Missed</span>
        </li>
      </ul>
      {key.length > 1 && <p className="hint">{only ? 'Tap the name again to show all medicines.' : 'Tap a name to show only that medicine.'}</p>}
    </div>
  );
}
