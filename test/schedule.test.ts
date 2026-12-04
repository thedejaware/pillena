import { describe, expect, it } from 'vitest';
import { dueTimesForDay, isInQuietHours, validateSchedule } from '../src/domain/schedule.js';

const DUBAI = 'Asia/Dubai'; // UTC+4, no daylight saving

const iso = (dates: Date[]) => dates.map((d) => d.toISOString());

describe('dueTimesForDay: fixed times', () => {
  it('turns local times into UTC instants', () => {
    const out = dueTimesForDay({ kind: 'fixed', times: ['09:00', '21:00'] }, '2026-12-05', DUBAI);
    expect(iso(out)).toEqual(['2026-12-05T05:00:00.000Z', '2026-12-05T17:00:00.000Z']);
  });

  it('sorts times and removes duplicates', () => {
    const out = dueTimesForDay({ kind: 'fixed', times: ['21:00', '09:00', '09:00'] }, '2026-12-05', DUBAI);
    expect(iso(out)).toEqual(['2026-12-05T05:00:00.000Z', '2026-12-05T17:00:00.000Z']);
  });

  it('handles the date change: 02:00 in Dubai is the evening before in UTC', () => {
    const out = dueTimesForDay({ kind: 'fixed', times: ['02:00'] }, '2026-12-05', DUBAI);
    expect(iso(out)).toEqual(['2026-12-04T22:00:00.000Z']);
  });
});

describe('dueTimesForDay: interval', () => {
  it('every 3 hours between 08:00 and 22:00', () => {
    const out = dueTimesForDay(
      { kind: 'interval', everyHours: 3, windowStart: '08:00', windowEnd: '22:00' },
      '2026-12-05',
      DUBAI,
    );
    // local 08, 11, 14, 17, 20
    expect(iso(out)).toEqual([
      '2026-12-05T04:00:00.000Z',
      '2026-12-05T07:00:00.000Z',
      '2026-12-05T10:00:00.000Z',
      '2026-12-05T13:00:00.000Z',
      '2026-12-05T16:00:00.000Z',
    ]);
  });

  it('includes the window end when it lands exactly on it', () => {
    const out = dueTimesForDay(
      { kind: 'interval', everyHours: 7, windowStart: '08:00', windowEnd: '22:00' },
      '2026-12-05',
      DUBAI,
    );
    expect(out).toHaveLength(3); // 08, 15, 22
    expect(out[2]!.toISOString()).toBe('2026-12-05T18:00:00.000Z');
  });

  it('restarts each day at windowStart', () => {
    const s = { kind: 'interval' as const, everyHours: 5, windowStart: '08:00', windowEnd: '20:00' };
    const day1 = dueTimesForDay(s, '2026-12-05', DUBAI);
    const day2 = dueTimesForDay(s, '2026-12-06', DUBAI);
    expect(day1[0]!.toISOString()).toBe('2026-12-05T04:00:00.000Z');
    expect(day2[0]!.toISOString()).toBe('2026-12-06T04:00:00.000Z');
  });
});

describe('validateSchedule', () => {
  it('accepts a good schedule', () => {
    expect(validateSchedule({ kind: 'fixed', times: ['08:30'] })).toEqual([]);
  });

  it('rejects bad times and empty lists', () => {
    expect(validateSchedule({ kind: 'fixed', times: [] })).not.toEqual([]);
    expect(validateSchedule({ kind: 'fixed', times: ['25:00'] })).not.toEqual([]);
    expect(validateSchedule({ kind: 'fixed', times: ['9am'] })).not.toEqual([]);
  });

  it('rejects a bad interval', () => {
    expect(
      validateSchedule({ kind: 'interval', everyHours: 0, windowStart: '08:00', windowEnd: '22:00' }),
    ).not.toEqual([]);
    expect(
      validateSchedule({ kind: 'interval', everyHours: 3, windowStart: '22:00', windowEnd: '08:00' }),
    ).not.toEqual([]);
  });

  it('dueTimesForDay throws on an invalid schedule', () => {
    expect(() => dueTimesForDay({ kind: 'fixed', times: ['99:99'] }, '2026-12-05', DUBAI)).toThrow();
  });
});

describe('isInQuietHours', () => {
  const quiet = { start: '22:00', end: '08:00' }; // crosses midnight

  it('is true late at night and early morning (local time)', () => {
    expect(isInQuietHours(new Date('2026-12-05T19:30:00Z'), DUBAI, quiet)).toBe(true); // 23:30
    expect(isInQuietHours(new Date('2026-12-05T02:00:00Z'), DUBAI, quiet)).toBe(true); // 06:00
  });

  it('is false during the day, and the end minute is not quiet', () => {
    expect(isInQuietHours(new Date('2026-12-05T08:00:00Z'), DUBAI, quiet)).toBe(false); // 12:00
    expect(isInQuietHours(new Date('2026-12-05T04:00:00Z'), DUBAI, quiet)).toBe(false); // 08:00
  });

  it('works for a window that does not cross midnight', () => {
    const nap = { start: '13:00', end: '15:00' };
    expect(isInQuietHours(new Date('2026-12-05T10:00:00Z'), DUBAI, nap)).toBe(true); // 14:00
    expect(isInQuietHours(new Date('2026-12-05T12:00:00Z'), DUBAI, nap)).toBe(false); // 16:00
  });

  it('is never quiet when no window is set', () => {
    expect(isInQuietHours(new Date('2026-12-05T19:30:00Z'), DUBAI, null)).toBe(false);
  });
});
