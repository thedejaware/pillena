import { describe, expect, it } from 'vitest';
import { DAILY, isTakingDay, nextDateString, validateDayRule, type DayRule } from '../src/domain/days.js';

const cycle: DayRule = { kind: 'cycle', onDays: 21, offDays: 7, startDate: '2026-11-28' };

describe('isTakingDay', () => {
  it('cycle 21 on / 7 off: on for 21 days, off for 7, then on again', () => {
    expect(isTakingDay(cycle, '2026-11-28')).toBe(true); // day 1
    expect(isTakingDay(cycle, '2026-12-18')).toBe(true); // day 21
    expect(isTakingDay(cycle, '2026-12-19')).toBe(false); // day 22, break
    expect(isTakingDay(cycle, '2026-12-25')).toBe(false); // last break day
    expect(isTakingDay(cycle, '2026-12-26')).toBe(true); // day 29 = new block
  });

  it('days before the start date are not taking days', () => {
    expect(isTakingDay(cycle, '2026-11-27')).toBe(false);
    expect(isTakingDay({ kind: 'every_n_days', everyDays: 2, startDate: '2026-12-05' }, '2026-12-04')).toBe(false);
  });

  it('every 2 days and every 3 days', () => {
    const two: DayRule = { kind: 'every_n_days', everyDays: 2, startDate: '2026-12-05' };
    expect(['2026-12-05', '2026-12-06', '2026-12-07'].map((d) => isTakingDay(two, d))).toEqual([true, false, true]);
    const three: DayRule = { kind: 'every_n_days', everyDays: 3, startDate: '2026-12-05' };
    expect(['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'].map((d) => isTakingDay(three, d))).toEqual([true, false, false, true]);
  });

  it('days of the week: Mon, Wed, Fri every week, from any date', () => {
    const mwf: DayRule = { kind: 'weekdays', weekDays: [1, 3, 5] };
    const week = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];
    expect(week.map((d) => isTakingDay(mwf, d))).toEqual([true, false, true, false, true, false, false]);
    expect(isTakingDay(mwf, '1999-01-01')).toBe(true); // a Friday
  });

  it('daily: every date is a taking day', () => {
    expect(isTakingDay(DAILY, '1999-01-01')).toBe(true);
    expect(isTakingDay(DAILY, '2026-12-05')).toBe(true);
  });

  it('counts correctly across a year boundary', () => {
    const r: DayRule = { kind: 'cycle', onDays: 14, offDays: 7, startDate: '2026-12-20' };
    expect(isTakingDay(r, '2027-01-02')).toBe(true); // day 14
    expect(isTakingDay(r, '2027-01-03')).toBe(false); // day 15
  });
});

describe('validateDayRule', () => {
  it('accepts valid rules', () => {
    expect(validateDayRule(DAILY)).toEqual([]);
    expect(validateDayRule(cycle)).toEqual([]);
    expect(validateDayRule({ kind: 'every_n_days', everyDays: 2, startDate: '2026-12-05' })).toEqual([]);
  });
  it('rejects out-of-range numbers', () => {
    expect(validateDayRule({ kind: 'every_n_days', everyDays: 1, startDate: '2026-12-05' })).not.toEqual([]);
    expect(validateDayRule({ kind: 'every_n_days', everyDays: 31, startDate: '2026-12-05' })).not.toEqual([]);
    expect(validateDayRule({ ...cycle, onDays: 0 })).not.toEqual([]);
    expect(validateDayRule({ ...cycle, offDays: 366 })).not.toEqual([]);
  });
  it('days of the week: at least one, only 1 (Mon) to 7 (Sun)', () => {
    expect(validateDayRule({ kind: 'weekdays', weekDays: [1, 3, 5] })).toEqual([]);
    expect(validateDayRule({ kind: 'weekdays', weekDays: [7] })).toEqual([]);
    expect(validateDayRule({ kind: 'weekdays', weekDays: [] })).toEqual(['Choose at least one day of the week.']);
    expect(validateDayRule({ kind: 'weekdays', weekDays: [0, 3] })).toEqual(['Days of the week must be 1 (Mon) to 7 (Sun).']);
    expect(validateDayRule({ kind: 'weekdays', weekDays: [8] })).toEqual(['Days of the week must be 1 (Mon) to 7 (Sun).']);
    expect(validateDayRule({ kind: 'weekdays', weekDays: [1.5] })).toEqual(['Days of the week must be 1 (Mon) to 7 (Sun).']);
  });
  it('rejects a missing or bad start date', () => {
    expect(validateDayRule({ ...cycle, startDate: '' })).not.toEqual([]);
    expect(validateDayRule({ ...cycle, startDate: '2026-13-40' })).not.toEqual([]);
    expect(validateDayRule({ ...cycle, startDate: '28/11/2026' })).not.toEqual([]);
  });
});

describe('nextDateString', () => {
  it('adds one day, across month and year ends', () => {
    expect(nextDateString('2026-12-05')).toBe('2026-12-06');
    expect(nextDateString('2026-12-31')).toBe('2027-01-01');
    expect(nextDateString('2027-02-28')).toBe('2027-03-01');
  });
});
