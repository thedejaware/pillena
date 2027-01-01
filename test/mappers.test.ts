import { describe, expect, it } from 'vitest';
import {
  accountFromRow,
  alertContactFromRow,
  carerFromRow,
  doseFromRow,
  dosePatchToRow,
  eventFromRow,
  medicineFromRow,
  medicinePatchToRow,
  newScheduleToRow,
  personFromRow,
  personPatchToRow,
  reminderFromRow,
  reminderPatchToRow,
  scheduleFromRow,
  schedulePatchToRow,
} from '../src/repo/mappers.js';

describe('mappers', () => {
  it('person: maps columns, trims time to HH:MM, bigint to number', () => {
    expect(
      personFromRow({
        id: 'p1',
        family_id: 'acc1',
        name: 'Mum',
        phone: '+9715',
        telegram_chat_id: '123456789012',
        timezone: 'Asia/Dubai',
        active: true,
        call_consent: 'none',
      }),
    ).toEqual({
      id: 'p1',
      accountId: 'acc1',
      name: 'Mum',
      phone: '+9715',
      telegramChatId: 123456789012,
      timezone: 'Asia/Dubai',
      active: true,
      callConsent: 'none',
      callConsentAt: null,
      callConsentAskedAt: null,
    });
    expect(personFromRow({ id: 'p', name: 'x', phone: '1', telegram_chat_id: null, timezone: 'UTC', active: false })).toMatchObject({
      telegramChatId: null,
    });
  });

  it('WhatsApp columns: the user id stays text; a row from before the migration has none', () => {
    const id = 'AE.13491208655302741918';
    const at = '2026-12-05T05:00:00+00:00';
    const base = { id: 'p', name: 'x', phone: '1', telegram_chat_id: null, timezone: 'UTC', active: true };
    expect(personFromRow({ ...base, whatsapp_user_id: id, whatsapp_last_message_at: at })).toMatchObject({ whatsappUserId: id, whatsappLastMessageAt: new Date(at) });
    expect(alertContactFromRow({ ...base, whatsapp_user_id: id, whatsapp_last_message_at: null })).toMatchObject({ whatsappUserId: id });
    expect(reminderFromRow({ id: '1', channel: 'whatsapp', whatsapp_user_id: id, created_at: at })).toMatchObject({ channel: 'whatsapp', whatsappUserId: id });
    expect(personFromRow(base).whatsappUserId ?? null).toBeNull();
    expect(personFromRow(base).whatsappLastMessageAt ?? null).toBeNull();
  });

  it('person: consent dates become Dates', () => {
    expect(
      personFromRow({
        id: 'p',
        family_id: 'acc1',
        name: 'x',
        phone: '1',
        telegram_chat_id: null,
        timezone: 'UTC',
        active: true,
        call_consent: 'asked',
        call_consent_at: '2026-12-05T05:00:00+00:00',
        call_consent_asked_at: '2026-12-04T05:00:00+00:00',
      }),
    ).toMatchObject({
      callConsent: 'asked',
      callConsentAt: new Date('2026-12-05T05:00:00Z'),
      callConsentAskedAt: new Date('2026-12-04T05:00:00Z'),
    });
  });

  it('person patch: only the given keys, snake_case, null kept, undefined dropped', () => {
    expect(personPatchToRow({ telegramChatId: 5, timezone: undefined, name: undefined })).toEqual({ telegram_chat_id: 5 });
    expect(personPatchToRow({})).toEqual({});
    expect(personPatchToRow({ callConsent: 'yes', callConsentAt: new Date('2026-12-05T05:00:00Z'), callConsentAskedAt: null })).toEqual({
      call_consent: 'yes',
      call_consent_at: '2026-12-05T05:00:00.000Z',
      call_consent_asked_at: null,
    });
  });

  it('account (with its plan), plan and carer rows', () => {
    const plan = { id: 'calls_5', name: 'AI calls, up to 5 people', calls_enabled: true, call_minutes_per_month: 30, max_people: 5, price_cents: 500, currency: 'USD', is_public: true };
    const row = { id: 'acc1', timezone: 'Asia/Dubai', plan_id: 'calls_5', created_at: '2026-12-05T05:00:00+00:00', plans: plan };
    expect(accountFromRow(row)).toEqual({
      id: 'acc1',
      timezone: 'Asia/Dubai',
      plan: { id: 'calls_5', name: 'AI calls, up to 5 people', callsEnabled: true, callMinutesPerMonth: 30, maxPeople: 5, priceCents: 500, currency: 'USD', isPublic: true },
      callMinutesPerMonth: 30,
      maxPeople: 5,
      createdAt: new Date('2026-12-05T05:00:00Z'),
    });
    const free = accountFromRow({ ...row, plan_id: 'free', plans: { ...plan, id: 'free', calls_enabled: false, call_minutes_per_month: 30 } });
    expect(free).toMatchObject({ callMinutesPerMonth: 0, maxPeople: 5, plan: { id: 'free', callsEnabled: false } });
    expect(carerFromRow({ id: 'c1', family_id: 'acc1', user_id: 'u1', email: 'a@example.com', role: 'owner' })).toEqual({
      id: 'c1',
      accountId: 'acc1',
      authUserId: 'u1',
      email: 'a@example.com',
      role: 'owner',
    });
  });

  it('alert contact and medicine', () => {
    expect(alertContactFromRow({ id: 'a', family_id: 'acc1', name: 'M', telegram_chat_id: null })).toEqual({
      id: 'a',
      accountId: 'acc1',
      name: 'M',
      telegramChatId: null,
    });
    expect(medicineFromRow({ id: 'm', family_id: 'acc1', person_id: 'p', nickname: 'n', active: true })).toEqual({
      id: 'm',
      accountId: 'acc1',
      personId: 'p',
      nickname: 'n',
      active: true,
    });
    expect(medicinePatchToRow({ nickname: 'x', active: undefined })).toEqual({ nickname: 'x' });
  });

  it('fixed schedule row: times as time[] with seconds', () => {
    const r = scheduleFromRow({
      id: 's',
      medicine_id: 'm',
      kind: 'fixed',
      times: ['08:00:00', '20:30:00'],
      every_hours: null,
      window_start: null,
      window_end: null,
      telegram_count: 3,
      step_wait_minutes: 20,
      call_enabled: true,
      active: true,
    });
    expect(r).toEqual({
      id: 's',
      medicineId: 'm',
      schedule: { kind: 'fixed', times: ['08:00', '20:30'] },
      ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true },
      days: { kind: 'daily' },
      blockNoticeFor: null,
      active: true,
    });
  });

  it('day rule columns: cycle, every N days, and old rows without them', () => {
    const base = { id: 's', medicine_id: 'm', kind: 'fixed', times: ['09:00:00'], telegram_count: 3, step_wait_minutes: 20, call_enabled: true, active: true };
    expect(scheduleFromRow({ ...base, day_rule: 'cycle', on_days: 21, off_days: 7, start_date: '2026-11-28', block_notice_for: '2026-12-26' })).toMatchObject({
      days: { kind: 'cycle', onDays: 21, offDays: 7, startDate: '2026-11-28' },
      blockNoticeFor: '2026-12-26',
    });
    expect(scheduleFromRow({ ...base, day_rule: 'every_n_days', every_days: 2, start_date: '2026-12-05' }).days).toEqual({
      kind: 'every_n_days',
      everyDays: 2,
      startDate: '2026-12-05',
    });
    expect(scheduleFromRow({ ...base, day_rule: 'weekdays', week_days: [1, 3, 5] }).days).toEqual({ kind: 'weekdays', weekDays: [1, 3, 5] });
    expect(scheduleFromRow(base)).toMatchObject({ days: { kind: 'daily' }, blockNoticeFor: null });
  });

  it('interval schedule row: numeric every_hours may arrive as a string', () => {
    const r = scheduleFromRow({
      id: 's',
      medicine_id: 'm',
      kind: 'interval',
      times: null,
      every_hours: '4.5',
      window_start: '06:00:00',
      window_end: '22:00:00',
      telegram_count: 4,
      step_wait_minutes: 15,
      call_enabled: false,
      active: false,
    });
    expect(r.schedule).toEqual({ kind: 'interval', everyHours: 4.5, windowStart: '06:00', windowEnd: '22:00' });
    expect(r.ladder).toEqual({ telegramCount: 4, stepWaitMinutes: 15, callEnabled: false });
  });

  it('new schedule to row: clears the columns of the other kind', () => {
    expect(
      newScheduleToRow({ medicineId: 'm', schedule: { kind: 'fixed', times: ['08:00'] }, ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true } }),
    ).toEqual({
      medicine_id: 'm',
      kind: 'fixed',
      times: ['08:00'],
      every_hours: null,
      window_start: null,
      window_end: null,
      telegram_count: 3,
      step_wait_minutes: 20,
      call_enabled: true,
      day_rule: 'daily',
      every_days: null,
      on_days: null,
      off_days: null,
      start_date: null,
      week_days: null,
      active: true,
    });
    expect(
      newScheduleToRow({
        medicineId: 'm',
        schedule: { kind: 'fixed', times: ['09:00'] },
        ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true },
        days: { kind: 'cycle', onDays: 21, offDays: 7, startDate: '2026-11-28' },
      }),
    ).toMatchObject({ day_rule: 'cycle', every_days: null, on_days: 21, off_days: 7, start_date: '2026-11-28' });
    expect(
      newScheduleToRow({
        medicineId: 'm',
        schedule: { kind: 'interval', everyHours: 6, windowStart: '06:00', windowEnd: '22:00' },
        ladder: { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true },
        active: false,
      }),
    ).toMatchObject({ kind: 'interval', times: null, every_hours: 6, window_start: '06:00', window_end: '22:00', active: false });
  });

  it('schedule patch: schedule, ladder and active are independent', () => {
    expect(schedulePatchToRow({ active: false })).toEqual({ active: false });
    expect(schedulePatchToRow({ ladder: { telegramCount: 5, stepWaitMinutes: 10, callEnabled: false } })).toEqual({
      telegram_count: 5,
      step_wait_minutes: 10,
      call_enabled: false,
    });
    expect(schedulePatchToRow({ schedule: { kind: 'fixed', times: ['09:00'] } })).toEqual({
      kind: 'fixed',
      times: ['09:00'],
      every_hours: null,
      window_start: null,
      window_end: null,
    });
    expect(schedulePatchToRow({ days: { kind: 'every_n_days', everyDays: 3, startDate: '2026-12-05' }, blockNoticeFor: null })).toEqual({
      day_rule: 'every_n_days',
      every_days: 3,
      on_days: null,
      off_days: null,
      start_date: '2026-12-05',
      week_days: null,
      block_notice_for: null,
    });
    expect(schedulePatchToRow({ days: { kind: 'weekdays', weekDays: [1, 3, 5] } })).toEqual({
      day_rule: 'weekdays',
      every_days: null,
      on_days: null,
      off_days: null,
      start_date: null,
      week_days: [1, 3, 5],
    });
    expect(schedulePatchToRow({})).toEqual({});
  });

  it('dose row and patch: dates as ISO strings', () => {
    const dose = doseFromRow({
      id: 'd',
      schedule_id: 's',
      medicine_id: 'm',
      person_id: 'p',
      due_at: '2026-12-05T05:00:00+00:00',
      status: 'pending',
      step_index: 1,
      last_step_at: '2026-12-05T05:00:30.123+00:00',
      confirmed_via: null,
      confirmed_at: null,
      late: false,
      missed_reason: null,
    });
    expect(dose.dueAt).toEqual(new Date('2026-12-05T05:00:00Z'));
    expect(dose.lastStepAt).toEqual(new Date('2026-12-05T05:00:30.123Z'));
    expect(dose).toMatchObject({ stepIndex: 1, confirmedVia: null, confirmedAt: null, missedReason: null });
    expect(dosePatchToRow({ stepIndex: 2, lastStepAt: new Date('2026-12-05T05:20:00Z'), confirmedAt: null, missedReason: 'no_call_minutes' })).toEqual({
      step_index: 2,
      last_step_at: '2026-12-05T05:20:00.000Z',
      confirmed_at: null,
      missed_reason: 'no_call_minutes',
    });
  });

  it('reminder row and patch; bigint ids become numbers', () => {
    const r = reminderFromRow({
      id: '12',
      person_id: 'p',
      dose_ids: ['d1', 'd2'],
      channel: 'call',
      telegram_chat_id: null,
      telegram_message_id: '99',
      conversation_id: 'c',
      call_seconds: 42,
      created_at: '2026-12-05T05:00:00+00:00',
    });
    expect(r).toEqual({
      id: 12,
      personId: 'p',
      doseIds: ['d1', 'd2'],
      channel: 'call',
      telegramChatId: null,
      telegramMessageId: 99,
      conversationId: 'c',
      callSeconds: 42,
      createdAt: new Date('2026-12-05T05:00:00Z'),
    });
    expect(reminderPatchToRow({ callSeconds: 10, conversationId: 'x' })).toEqual({ call_seconds: 10, conversation_id: 'x' });
  });

  it('event row', () => {
    expect(eventFromRow({ id: '3', dose_id: null, type: 'tg_linked', payload: null, created_at: '2026-12-05T05:00:00Z' })).toEqual({
      id: 3,
      doseId: null,
      type: 'tg_linked',
      payload: null,
      createdAt: new Date('2026-12-05T05:00:00Z'),
    });
  });
});
