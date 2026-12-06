/** Which days a schedule runs on: every day, every N days, N days on / M days off (repeating), or days of the week. */
import { DateTime } from 'luxon';

export type DayRule =
  | { kind: 'daily' }
  | { kind: 'every_n_days'; everyDays: number; startDate: string }
  | { kind: 'cycle'; onDays: number; offDays: number; startDate: string }
  /** ISO weekdays: 1 = Monday … 7 = Sunday. Every week, no start date. */
  | { kind: 'weekdays'; weekDays: number[] };

export const DAILY: DayRule = { kind: 'daily' };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A local calendar date "YYYY-MM-DD" as a UTC day, so daylight saving never shifts the count. */
function day(date: string): DateTime {
  return DateTime.fromISO(date, { zone: 'utc' }).startOf('day');
}

function validDate(date: string): boolean {
  return DATE_RE.test(date) && day(date).isValid;
}

function inRange(n: number, min: number, max: number): boolean {
  return Number.isInteger(n) && n >= min && n <= max;
}

export function validateDayRule(rule: DayRule): string[] {
  if (rule.kind === 'daily') return [];
  if (rule.kind === 'weekdays') {
    if (rule.weekDays.length === 0) return ['Choose at least one day of the week.'];
    return rule.weekDays.every((d) => inRange(d, 1, 7)) ? [] : ['Days of the week must be 1 (Mon) to 7 (Sun).'];
  }
  const errors: string[] = [];
  if (rule.kind === 'every_n_days' && !inRange(rule.everyDays, 2, 30)) errors.push('"Every N days" must be between 2 and 30.');
  if (rule.kind === 'cycle') {
    if (!inRange(rule.onDays, 1, 365)) errors.push('"Days on" must be between 1 and 365.');
    if (!inRange(rule.offDays, 1, 365)) errors.push('"Days off" must be between 1 and 365.');
  }
  if (!validDate(rule.startDate)) errors.push('Choose a start date.');
  return errors;
}

/** True when the schedule makes doses on this local date ("YYYY-MM-DD"). Days before the start date are not. */
export function isTakingDay(rule: DayRule, localDate: string): boolean {
  if (rule.kind === 'daily') return true;
  if (rule.kind === 'weekdays') return rule.weekDays.includes(day(localDate).weekday);
  const n = Math.round(day(localDate).diff(day(rule.startDate), 'days').days);
  if (n < 0) return false;
  if (rule.kind === 'every_n_days') return n % rule.everyDays === 0;
  return n % (rule.onDays + rule.offDays) < rule.onDays;
}

/** The next calendar date: "2026-12-31" → "2027-01-01". */
export function nextDateString(localDate: string): string {
  return day(localDate).plus({ days: 1 }).toISODate()!;
}

/** The first taking day after this local date (within a year), e.g. the start of the next block. Null if none. */
export function nextTakingDay(rule: DayRule, localDate: string): string | null {
  let d = localDate;
  for (let i = 0; i < 366; i++) {
    d = nextDateString(d);
    if (isTakingDay(rule, d)) return d;
  }
  return null;
}
