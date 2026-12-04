import { DateTime } from 'luxon';

/** "HH:MM", 24-hour, local time of the person. */
export type LocalTime = string;

export type Schedule =
  | { kind: 'fixed'; times: LocalTime[] }
  | { kind: 'interval'; everyHours: number; windowStart: LocalTime; windowEnd: LocalTime };

export interface QuietHours {
  start: LocalTime;
  end: LocalTime;
}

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
  if (!Number.isFinite(s.everyHours) || s.everyHours <= 0 || s.everyHours > 24) {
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

/** True when `instant` falls inside the quiet window, in the person's local time. End minute is not quiet. */
export function isInQuietHours(instant: Date, timezone: string, quiet: QuietHours | null): boolean {
  if (!quiet) return false;
  const local = DateTime.fromJSDate(instant, { zone: timezone });
  const now = local.hour * 60 + local.minute;
  const start = toMinutes(quiet.start);
  const end = toMinutes(quiet.end);
  if (start === end) return false;
  return start < end ? now >= start && now < end : now >= start || now < end;
}
