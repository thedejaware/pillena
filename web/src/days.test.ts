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
  });
});

describe('daysSummary', () => {
  it('one short line per rule', () => {
    expect(daysSummary({ kind: 'daily' })).toBe('Every day');
    expect(daysSummary(every2)).toBe('Every 2 days from 05/12');
    expect(daysSummary(cycle)).toBe('21 days on, 7 off from 28/11');
  });
});

describe('nextLine', () => {
  it('cycle, inside a block', () => {
    expect(nextLine(cycle, '2026-12-05')).toBe('Next: on until 18/12 · break 19/12 to 25/12 · next block 26/12');
  });
  it('cycle, during a break', () => {
    expect(nextLine(cycle, '2026-12-20')).toBe('Next: break until 25/12 · next block 26/12');
  });
  it('every N days: the next three taking days', () => {
    expect(nextLine(every2, '2026-12-05')).toBe('Next: 05/12, 07/12, 09/12');
    expect(nextLine(every2, '2026-12-06')).toBe('Next: 07/12, 09/12, 11/12');
  });
  it('every N days, before the start date: the first three taking days from the start', () => {
    expect(nextLine({ ...every2, startDate: '2026-12-07' }, '2026-12-05')).toBe('Next: 07/12, 09/12, 11/12');
  });
  it('cycle, before the start date: the first block and break', () => {
    expect(nextLine({ ...cycle, startDate: '2026-12-26' }, '2026-12-05')).toBe(
      'Next: starts 26/12 · on until 15/01 · break 16/01 to 22/01 · next block 23/01',
    );
  });
  it('numbers out of range give no line instead of crashing the page', () => {
    expect(() => nextLine({ ...every2, everyDays: 0 }, '2026-12-05')).not.toThrow();
    expect(nextLine({ ...every2, everyDays: 0 }, '2026-12-05')).toBe('');
    expect(nextLine({ ...every2, everyDays: 1.5 }, '2026-12-05')).toBe('');
    expect(nextLine({ ...cycle, onDays: 0, offDays: 0 }, '2026-12-05')).toBe('');
    expect(nextLine({ ...cycle, offDays: -1 }, '2026-12-05')).toBe('');
  });
  it('daily: no line', () => {
    expect(nextLine({ kind: 'daily' }, '2026-12-05')).toBe('');
  });
});
