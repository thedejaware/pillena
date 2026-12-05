import { describe, expect, it } from 'vitest';
import { daysSummary, isTakingDay, nextLine } from './days';
import type { DayRule } from './types';

const cycle: DayRule = { kind: 'cycle', onDays: 21, offDays: 7, startDate: '2026-11-28' };
const every2: DayRule = { kind: 'every_n_days', everyDays: 2, startDate: '2026-12-05' };

describe('isTakingDay (web copy)', () => {
  it('matches the server rule', () => {
    expect(isTakingDay(cycle, '2026-12-18')).toBe(true);
    expect(isTakingDay(cycle, '2026-12-19')).toBe(false);
    expect(isTakingDay(cycle, '2026-12-26')).toBe(true);
    expect(isTakingDay(every2, '2026-12-06')).toBe(false);
    expect(isTakingDay(every2, '2026-12-04')).toBe(false);
    expect(isTakingDay({ kind: 'daily' }, '2026-12-04')).toBe(true);
    expect(isTakingDay({ kind: 'weekdays', weekDays: [1, 3, 5] }, '2026-12-11')).toBe(true); // Friday
    expect(isTakingDay({ kind: 'weekdays', weekDays: [1, 3, 5] }, '2026-12-13')).toBe(false); // Sunday
  });
});

describe('daysSummary', () => {
  it('one short line per rule', () => {
    expect(daysSummary({ kind: 'daily' })).toBe('Every day');
    expect(daysSummary(every2)).toBe('Every 2 days from 05/12');
    expect(daysSummary(cycle)).toBe('21 days on, 7 off from 28/11');
    expect(daysSummary({ kind: 'weekdays', weekDays: [1, 3, 5] })).toBe('Mon, Wed, Fri');
  });
});

describe('nextLine', () => {
  it('cycle, inside a block', () => {
    expect(nextLine(cycle, '2026-12-05')).toBe('Next: on until Fri 18/12 · break Sat 19/12 to Fri 25/12 · next block Sat 26/12');
  });
  it('cycle, during a break', () => {
    expect(nextLine(cycle, '2026-12-20')).toBe('Next: break until Fri 25/12 · next block Sat 26/12');
  });
  it('every N days: the next three taking days', () => {
    expect(nextLine(every2, '2026-12-05')).toBe('Next: Sat 05/12, Mon 07/12, Wed 09/12');
    expect(nextLine(every2, '2026-12-06')).toBe('Next: Mon 07/12, Wed 09/12, Fri 11/12');
  });
  it('every N days, before the start date: the first three taking days from the start', () => {
    expect(nextLine({ ...every2, startDate: '2026-12-07' }, '2026-12-05')).toBe('Next: Mon 07/12, Wed 09/12, Fri 11/12');
  });
  it('cycle, before the start date: the first block and break', () => {
    expect(nextLine({ ...cycle, startDate: '2026-12-26' }, '2026-12-05')).toBe(
      'Next: starts Sat 26/12 · on until Fri 15/01 · break Sat 16/01 to Fri 22/01 · next block Sat 23/01',
    );
  });
  it('numbers out of range give no line instead of crashing the page', () => {
    expect(() => nextLine({ ...every2, everyDays: 0 }, '2026-12-05')).not.toThrow();
    expect(nextLine({ ...every2, everyDays: 0 }, '2026-12-05')).toBe('');
    expect(nextLine({ ...every2, everyDays: 1.5 }, '2026-12-05')).toBe('');
    expect(nextLine({ ...cycle, onDays: 0, offDays: 0 }, '2026-12-05')).toBe('');
    expect(nextLine({ ...cycle, offDays: -1 }, '2026-12-05')).toBe('');
  });
  it('days of the week: the next three, today included', () => {
    const mwf: DayRule = { kind: 'weekdays', weekDays: [1, 3, 5] };
    expect(nextLine(mwf, '2026-12-05')).toBe('Next: Mon 07/12, Wed 09/12, Fri 11/12');
    expect(nextLine(mwf, '2026-12-07')).toBe('Next: Mon 07/12, Wed 09/12, Fri 11/12');
    expect(nextLine({ kind: 'weekdays', weekDays: [7] }, '2026-12-05')).toBe('Next: Sun 06/12, Sun 13/12, Sun 20/12');
    expect(nextLine({ kind: 'weekdays', weekDays: [] }, '2026-12-05')).toBe('');
  });
  it('daily: no line', () => {
    expect(nextLine({ kind: 'daily' }, '2026-12-05')).toBe('');
  });
});
