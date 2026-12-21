import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LADDER,
  MIN_TELEGRAM_MESSAGES,
  buildSteps,
  confirmDose,
  markStepSent,
  nextAction,
  validateLadder,
  type DoseState,
  type LadderConfig,
} from '../src/domain/ladder.js';

const due = new Date('2026-12-05T05:00:00Z');
const min = (n: number) => new Date(due.getTime() + n * 60_000);
const ctx = { callsOn: true, callMinutesLeft: 15, callConsent: true };

const fresh = (): DoseState => ({ status: 'pending', dueAt: due, stepIndex: 0, lastStepAt: null });

/** Run the ladder like the every-minute timer does, and record what happened. */
function simulate(cfg: LadderConfig, minutes: number, c = ctx) {
  let dose = fresh();
  const log: string[] = [];
  for (let m = 0; m <= minutes; m++) {
    const now = min(m);
    const a = nextAction(dose, cfg, now, c);
    if (a.type === 'wait' || a.type === 'none') continue;
    log.push(`${m}:${a.type}`);
    if (a.type === 'mark_missed') dose = { ...dose, status: 'missed' };
    else dose = markStepSent(dose, now);
  }
  return log;
}

describe('ladder config', () => {
  it('default is 3 Telegram messages, then a call, 20 minutes apart', () => {
    expect(DEFAULT_LADDER).toEqual({ telegramCount: 3, stepWaitMinutes: 20, callEnabled: true });
    expect(buildSteps(DEFAULT_LADDER)).toEqual(['telegram', 'telegram', 'telegram', 'call']);
  });

  it('needs at least 3 Telegram messages', () => {
    expect(MIN_TELEGRAM_MESSAGES).toBe(3);
    expect(validateLadder({ ...DEFAULT_LADDER, telegramCount: 2 })).not.toEqual([]);
    expect(validateLadder({ ...DEFAULT_LADDER, telegramCount: 5 })).toEqual([]);
  });

  it('rejects a wait shorter than 5 minutes or longer than 3 hours', () => {
    expect(validateLadder({ ...DEFAULT_LADDER, stepWaitMinutes: 2 })).not.toEqual([]);
    expect(validateLadder({ ...DEFAULT_LADDER, stepWaitMinutes: 240 })).not.toEqual([]);
  });

  it('can turn the call off', () => {
    expect(buildSteps({ ...DEFAULT_LADDER, callEnabled: false })).toEqual(['telegram', 'telegram', 'telegram']);
  });
});

describe('nextAction', () => {
  it('waits before the due time', () => {
    expect(nextAction(fresh(), DEFAULT_LADDER, min(-1), ctx)).toEqual({ type: 'wait' });
  });

  it('runs the full default ladder when she never answers', () => {
    expect(simulate(DEFAULT_LADDER, 120)).toEqual([
      '0:send_telegram',
      '20:send_telegram',
      '40:send_telegram',
      '60:call',
      '80:mark_missed',
    ]);
  });

  it('follows the admin settings: 4 messages, 30 minutes apart', () => {
    expect(simulate({ telegramCount: 4, stepWaitMinutes: 30, callEnabled: true }, 200)).toEqual([
      '0:send_telegram',
      '30:send_telegram',
      '60:send_telegram',
      '90:send_telegram',
      '120:call',
      '150:mark_missed',
    ]);
  });

  it('skips the call when no call minutes are left, and marks missed at once', () => {
    const log = simulate(DEFAULT_LADDER, 120, { ...ctx, callMinutesLeft: 0 });
    expect(log).toEqual(['0:send_telegram', '20:send_telegram', '40:send_telegram', '60:mark_missed']);
  });

  it('gives the reason for a missed dose', () => {
    const afterCall: DoseState = { status: 'pending', dueAt: due, stepIndex: 4, lastStepAt: min(60) };
    expect(nextAction(afterCall, DEFAULT_LADDER, min(80), ctx)).toEqual({
      type: 'mark_missed',
      reason: 'no_answer',
    });
    const noMinutes: DoseState = { status: 'pending', dueAt: due, stepIndex: 3, lastStepAt: min(40) };
    expect(nextAction(noMinutes, DEFAULT_LADDER, min(60), { ...ctx, callMinutesLeft: 0 })).toEqual({
      type: 'mark_missed',
      reason: 'no_call_minutes',
    });
  });

  it('at the call step: calls off is checked first, then consent, then minutes', () => {
    const atCall: DoseState = { status: 'pending', dueAt: due, stepIndex: 3, lastStepAt: min(40) };
    const off = { callsOn: false, callMinutesLeft: 0, callConsent: false };
    expect(nextAction(atCall, DEFAULT_LADDER, min(60), off)).toEqual({ type: 'mark_missed', reason: 'calls_off' });
    const noConsent = { callsOn: true, callMinutesLeft: 0, callConsent: false };
    expect(nextAction(atCall, DEFAULT_LADDER, min(60), noConsent)).toEqual({ type: 'mark_missed', reason: 'no_call_consent' });
    expect(nextAction(atCall, DEFAULT_LADDER, min(60), ctx)).toEqual({ type: 'call' });
  });

  it('tells which Telegram message it is', () => {
    const second: DoseState = { status: 'pending', dueAt: due, stepIndex: 1, lastStepAt: min(0) };
    expect(nextAction(second, DEFAULT_LADDER, min(20), ctx)).toEqual({ type: 'send_telegram', attempt: 2 });
  });

  it('does nothing once the dose is taken or missed', () => {
    expect(nextAction({ ...fresh(), status: 'taken' }, DEFAULT_LADDER, min(60), ctx)).toEqual({ type: 'none' });
    expect(nextAction({ ...fresh(), status: 'missed' }, DEFAULT_LADDER, min(60), ctx)).toEqual({ type: 'none' });
  });
});

describe('confirmDose', () => {
  it('a "yes" from Telegram or the call closes the dose', () => {
    const t = confirmDose(fresh(), 'telegram', min(5));
    expect(t.status).toBe('taken');
    expect(t.confirmedVia).toBe('telegram');
    expect(t.confirmedAt).toEqual(min(5));

    const c = confirmDose(fresh(), 'call', min(61));
    expect(c.status).toBe('taken');
    expect(c.confirmedVia).toBe('call');
  });

  it('a late "yes" after missed still counts as taken', () => {
    const late = confirmDose({ ...fresh(), status: 'missed' }, 'telegram', min(100));
    expect(late.status).toBe('taken');
    expect(late.late).toBe(true);
  });

  it('a second "yes" changes nothing', () => {
    const once = confirmDose(fresh(), 'telegram', min(5));
    expect(confirmDose(once, 'call', min(61))).toEqual(once);
  });

  it('stops the ladder', () => {
    const taken = confirmDose(fresh(), 'telegram', min(5));
    expect(nextAction(taken, DEFAULT_LADDER, min(20), ctx)).toEqual({ type: 'none' });
  });
});
