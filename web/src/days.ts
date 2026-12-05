/** Day rules on the admin page: summary text and the "Next" preview. Same rule as src/domain/days.ts. */
import type { DayRule } from './types';

const DAY_MS = 86_400_000;

/** "YYYY-MM-DD" → whole days since 1970 (UTC, so daylight saving never matters). */
function dayNumber(date: string): number {
  return Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
}

function fromDayNumber(n: number): string {
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}

/** "2026-12-05" → "05/12". */
function dm(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

export function isTakingDay(rule: DayRule, localDate: string): boolean {
  if (rule.kind === 'daily') return true;
  const n = dayNumber(localDate) - dayNumber(rule.startDate);
  if (n < 0) return false;
  if (rule.kind === 'every_n_days') return n % rule.everyDays === 0;
  return n % (rule.onDays + rule.offDays) < rule.onDays;
}

/** Whole numbers in the allowed ranges; anything else (e.g. 0 while typing) gets no preview. */
function inRange(rule: DayRule): boolean {
  const whole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;
  if (rule.kind === 'every_n_days') return whole(rule.everyDays, 2, 30);
  if (rule.kind === 'cycle') return whole(rule.onDays, 1, 365) && whole(rule.offDays, 1, 365);
  return true;
}

export function daysSummary(rule: DayRule): string {
  if (rule.kind === 'daily') return 'Every day';
  if (rule.kind === 'every_n_days') return `Every ${rule.everyDays} days from ${dm(rule.startDate)}`;
  return `${rule.onDays} days on, ${rule.offDays} off from ${dm(rule.startDate)}`;
}

/** What comes next, from `today` ("YYYY-MM-DD"), so a wrong start date is easy to spot. Empty for daily. */
export function nextLine(rule: DayRule, today: string): string {
  if (rule.kind === 'daily' || !inRange(rule)) return '';
  const start = dayNumber(rule.startDate);
  // Before the start date, preview from the start date itself.
  const beforeStart = dayNumber(today) < start;
  const t = beforeStart ? start : dayNumber(today);
  const n = t - start;
  if (rule.kind === 'every_n_days') {
    const first = t + ((rule.everyDays - (n % rule.everyDays)) % rule.everyDays);
    return `Next: ${[0, 1, 2].map((i) => dm(fromDayNumber(first + i * rule.everyDays))).join(', ')}`;
  }
  const length = rule.onDays + rule.offDays;
  const pos = n % length;
  const nextBlock = t + (length - pos);
  const breakEnd = nextBlock - 1;
  if (pos < rule.onDays) {
    const lastOn = t + (rule.onDays - 1 - pos);
    const starts = beforeStart ? `starts ${dm(rule.startDate)} · ` : '';
    return `Next: ${starts}on until ${dm(fromDayNumber(lastOn))} · break ${dm(fromDayNumber(lastOn + 1))} to ${dm(fromDayNumber(breakEnd))} · next block ${dm(fromDayNumber(nextBlock))}`;
  }
  return `Next: break until ${dm(fromDayNumber(breakEnd))} · next block ${dm(fromDayNumber(nextBlock))}`;
}
