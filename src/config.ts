import type { QuietHours } from './domain/schedule.js';

const TIME = '([01]\\d|2[0-3]):([0-5]\\d)';
const RANGE_RE = new RegExp(`^\\s*(${TIME})\\s*-\\s*(${TIME})\\s*$`);

/**
 * Reads the QUIET_HOURS variable (Railway / .env), e.g. "22:00-08:00".
 * Empty, missing or "off" → no quiet hours. A bad value throws, so the service does not start with a typo.
 */
export function parseQuietHours(value: string | undefined): QuietHours | null {
  const v = value?.trim() ?? '';
  if (v === '' || v.toLowerCase() === 'off') return null;
  const m = RANGE_RE.exec(v);
  if (!m) throw new Error(`QUIET_HOURS must look like "22:00-08:00" or "off", got "${value}"`);
  const start = m[1]!;
  const end = m[4]!;
  if (start === end) throw new Error(`QUIET_HOURS start and end are the same: "${value}"`);
  return { start, end };
}

/** Person setting from the admin page wins; otherwise the QUIET_HOURS default. */
export function resolveQuietHours(
  person: { quietStart: string | null; quietEnd: string | null },
  fallback: QuietHours | null,
): QuietHours | null {
  if (person.quietStart && person.quietEnd) {
    return { start: person.quietStart.slice(0, 5), end: person.quietEnd.slice(0, 5) };
  }
  return fallback;
}
