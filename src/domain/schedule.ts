import { DateTime } from 'luxon';

/** "HH:MM", 24-hour, local time of the person. */
export type LocalTime = string;

export type Schedule =
  | { kind: 'fixed'; times: LocalTime[] }
  | { kind: 'interval'; everyHours: number; windowStart: LocalTime; windowEnd: LocalTime };

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function toMinutes(t: LocalTime): number {
  const m = TIME_RE.exec(t);
  if (!m) throw new Error(`Invalid time "${t}", expected HH:MM`);
  return Number(m[1]) * 60 + Number(m[2]);
}

export function validateSchedule(s: Schedule): string[] {
  const errors: string[] = [];
  if (s.kind === 'fixed') {
    if (s.times.length === 0) errors.push('Add at least one time.');
    for (const t of s.times) if (!TIME_RE.test(t)) errors.push(`Invalid time "${t}", use HH:MM.`);
    return errors;
  }
  if (!Number.isFinite(s.everyHours) || s.everyHours < 1 || s.everyHours > 24) {
    errors.push('"Every N hours" must be between 1 and 24.');
  }
  for (const t of [s.windowStart, s.windowEnd]) {
    if (!TIME_RE.test(t)) errors.push(`Invalid time "${t}", use HH:MM.`);
  }
  if (errors.length === 0 && toMinutes(s.windowEnd) <= toMinutes(s.windowStart)) {
    errors.push('The window must end after it starts, on the same day.');
  }
  return errors;
}

/** Local minutes-of-day at which doses fall, sorted and without duplicates. */
function localMinutes(s: Schedule): number[] {
  if (s.kind === 'fixed') {
    return [...new Set(s.times.map(toMinutes))].sort((a, b) => a - b);
  }
  const start = toMinutes(s.windowStart);
  const end = toMinutes(s.windowEnd);
  const step = Math.round(s.everyHours * 60);
  if (step <= 0) throw new Error('"Every N hours" must be at least 1.');
  const out: number[] = [];
  for (let m = start; m <= end; m += step) out.push(m);
  return out;
}

/**
 * All due instants (UTC) for one local calendar day of the person.
 * `date` is "YYYY-MM-DD" in the person's timezone.
 */
export function dueTimesForDay(s: Schedule, date: string, timezone: string): Date[] {
  const errors = validateSchedule(s);
  if (errors.length > 0) throw new Error(errors.join(' '));
  const day = DateTime.fromISO(date, { zone: timezone }).startOf('day');
  if (!day.isValid) throw new Error(`Invalid date "${date}" or timezone "${timezone}"`);
  return localMinutes(s).map((m) =>
    day.set({ hour: Math.floor(m / 60), minute: m % 60 }).toUTC().toJSDate(),
  );
}
