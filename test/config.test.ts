import { describe, expect, it } from 'vitest';
import { parseQuietHours, resolveQuietHours } from '../src/config.js';

describe('parseQuietHours (QUIET_HOURS variable)', () => {
  it('reads "22:00-08:00"', () => {
    expect(parseQuietHours('22:00-08:00')).toEqual({ start: '22:00', end: '08:00' });
  });

  it('allows spaces', () => {
    expect(parseQuietHours(' 22:30 - 07:15 ')).toEqual({ start: '22:30', end: '07:15' });
  });

  it('empty, missing or "off" means no quiet hours', () => {
    expect(parseQuietHours(undefined)).toBeNull();
    expect(parseQuietHours('')).toBeNull();
    expect(parseQuietHours('off')).toBeNull();
  });

  it('throws on a bad value, so a typo stops the deploy instead of being ignored', () => {
    expect(() => parseQuietHours('22-08')).toThrow(/QUIET_HOURS/);
    expect(() => parseQuietHours('25:00-08:00')).toThrow(/QUIET_HOURS/);
    expect(() => parseQuietHours('22:00-22:00')).toThrow(/QUIET_HOURS/);
  });
});

describe('resolveQuietHours', () => {
  const fallback = { start: '22:00', end: '08:00' };

  it('uses the variable when the person has no own setting', () => {
    expect(resolveQuietHours({ quietStart: null, quietEnd: null }, fallback)).toEqual(fallback);
  });

  it('a person setting from the admin page wins', () => {
    expect(resolveQuietHours({ quietStart: '23:00', quietEnd: '07:00' }, fallback)).toEqual({
      start: '23:00',
      end: '07:00',
    });
  });

  it('accepts database time values like "23:00:00"', () => {
    expect(resolveQuietHours({ quietStart: '23:00:00', quietEnd: '07:00:00' }, null)).toEqual({
      start: '23:00',
      end: '07:00',
    });
  });

  it('no setting anywhere means no quiet hours', () => {
    expect(resolveQuietHours({ quietStart: null, quietEnd: null }, null)).toBeNull();
  });
});
