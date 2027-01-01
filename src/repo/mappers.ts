/** Row ↔ type mappers for the Supabase repo. Pure, so they are unit tested without a database. */
import type {
  Account,
  AlertContact,
  Carer,
  Dose,
  DosePatch,
  EventRow,
  Medicine,
  MedicinePatch,
  NewSchedule,
  Person,
  PersonPatch,
  Plan,
  Reminder,
  ReminderPatch,
  ScheduleRow,
  SchedulePatch,
  WhatsappAlert,
  WhatsappLink,
} from '../types.js';
import { DAILY, type DayRule } from '../domain/days.js';
import type { Schedule } from '../domain/schedule.js';

export type Row = Record<string, any>;

/** Postgres `time` comes back as "HH:MM:SS". We use "HH:MM". */
export const hhmm = (t: string): string => t.slice(0, 5);
const dateOrNull = (v: string | null | undefined): Date | null => (v == null ? null : new Date(v));
const isoOrNull = (d: Date | null): string | null => (d == null ? null : d.toISOString());

/** Copies only the keys of `patch` that are present (undefined means "not in the patch"). */
function pick(patch: object, map: Record<string, string>, conv: Record<string, (v: any) => unknown> = {}): Row {
  const src = patch as Record<string, unknown>;
  const out: Row = {};
  for (const [key, col] of Object.entries(map)) {
    const v = src[key];
    if (v === undefined) continue;
    out[col] = conv[key] ? conv[key]!(v) : v;
  }
  return out;
}

/** Nothing for a person who is not on WhatsApp, and for rows from before the WhatsApp migration. */
function whatsappLinkFromRow(r: Row): WhatsappLink {
  return r.whatsapp_user_id == null ? {} : { whatsappUserId: r.whatsapp_user_id, whatsappLastMessageAt: dateOrNull(r.whatsapp_last_message_at) };
}

// ---------- people ----------
export function personFromRow(r: Row): Person {
  return {
    ...whatsappLinkFromRow(r),
    id: r.id,
    accountId: r.family_id,
    name: r.name,
    phone: r.phone,
    telegramChatId: r.telegram_chat_id == null ? null : Number(r.telegram_chat_id),
    timezone: r.timezone,
    active: r.active,
    callConsent: r.call_consent,
    callConsentAt: dateOrNull(r.call_consent_at),
    callConsentAskedAt: dateOrNull(r.call_consent_asked_at),
  };
}
export function personPatchToRow(p: PersonPatch): Row {
  return pick(
    p,
    {
      name: 'name',
      phone: 'phone',
      telegramChatId: 'telegram_chat_id',
      whatsappUserId: 'whatsapp_user_id',
      whatsappLastMessageAt: 'whatsapp_last_message_at',
      timezone: 'timezone',
      active: 'active',
      callConsent: 'call_consent',
      callConsentAt: 'call_consent_at',
      callConsentAskedAt: 'call_consent_asked_at',
    },
    { callConsentAt: isoOrNull, callConsentAskedAt: isoOrNull, whatsappLastMessageAt: isoOrNull },
  );
}

// ---------- accounts (tables: families, family_users) ----------
export function planFromRow(r: Row): Plan {
  return {
    id: r.id,
    name: r.name,
    callsEnabled: r.calls_enabled,
    callMinutesPerMonth: r.call_minutes_per_month,
    maxPeople: r.max_people,
    priceCents: r.price_cents,
    currency: r.currency,
    isPublic: r.is_public,
  };
}

/** `r` comes from select('*, plans(*)'): the plan row is nested under `plans`. Limits are read from the plan. */
export function accountFromRow(r: Row): Account {
  const plan = planFromRow(r.plans);
  return {
    id: r.id,
    timezone: r.timezone,
    plan,
    callMinutesPerMonth: plan.callsEnabled ? plan.callMinutesPerMonth : 0,
    maxPeople: plan.maxPeople,
    createdAt: new Date(r.created_at),
  };
}

export function carerFromRow(r: Row): Carer {
  return { id: r.id, accountId: r.family_id, authUserId: r.user_id, email: r.email, role: r.role };
}

// ---------- alert contacts ----------
export function alertContactFromRow(r: Row): AlertContact {
  return {
    ...whatsappLinkFromRow(r),
    id: r.id,
    accountId: r.family_id,
    name: r.name,
    telegramChatId: r.telegram_chat_id == null ? null : Number(r.telegram_chat_id),
  };
}

// ---------- medicines ----------
export function medicineFromRow(r: Row): Medicine {
  return {
    id: r.id,
    accountId: r.family_id,
    personId: r.person_id,
    nickname: r.nickname,
    active: r.active,
  };
}
export function medicinePatchToRow(p: MedicinePatch): Row {
  return pick(p, { nickname: 'nickname', active: 'active' });
}

// ---------- schedules ----------
export function scheduleFromRow(r: Row): ScheduleRow {
  const schedule: Schedule =
    r.kind === 'fixed'
      ? { kind: 'fixed', times: (r.times as string[]).map(hhmm) }
      : {
          kind: 'interval',
          everyHours: Number(r.every_hours),
          windowStart: hhmm(r.window_start),
          windowEnd: hhmm(r.window_end),
        };
  return {
    id: r.id,
    accountId: r.family_id,
    medicineId: r.medicine_id,
    schedule,
    ladder: {
      telegramCount: r.telegram_count,
      stepWaitMinutes: r.step_wait_minutes,
      callEnabled: r.call_enabled,
    },
    days: dayRuleFromRow(r),
    blockNoticeFor: r.block_notice_for ?? null,
    active: r.active,
  };
}

function dayRuleFromRow(r: Row): DayRule {
  if (r.day_rule === 'every_n_days') return { kind: 'every_n_days', everyDays: Number(r.every_days), startDate: r.start_date };
  if (r.day_rule === 'cycle') return { kind: 'cycle', onDays: Number(r.on_days), offDays: Number(r.off_days), startDate: r.start_date };
  if (r.day_rule === 'weekdays') return { kind: 'weekdays', weekDays: ((r.week_days ?? []) as unknown[]).map(Number) };
  return { kind: 'daily' };
}

export function dayRuleToColumns(d: DayRule): Row {
  return {
    day_rule: d.kind,
    every_days: d.kind === 'every_n_days' ? d.everyDays : null,
    on_days: d.kind === 'cycle' ? d.onDays : null,
    off_days: d.kind === 'cycle' ? d.offDays : null,
    start_date: d.kind === 'every_n_days' || d.kind === 'cycle' ? d.startDate : null,
    week_days: d.kind === 'weekdays' ? d.weekDays : null,
  };
}

export function scheduleToColumns(s: Schedule): Row {
  return s.kind === 'fixed'
    ? { kind: 'fixed', times: s.times, every_hours: null, window_start: null, window_end: null }
    : { kind: 'interval', times: null, every_hours: s.everyHours, window_start: s.windowStart, window_end: s.windowEnd };
}

export function newScheduleToRow(input: NewSchedule): Row {
  return {
    medicine_id: input.medicineId,
    ...scheduleToColumns(input.schedule),
    telegram_count: input.ladder.telegramCount,
    step_wait_minutes: input.ladder.stepWaitMinutes,
    call_enabled: input.ladder.callEnabled,
    ...dayRuleToColumns(input.days ?? DAILY),
    active: input.active ?? true,
  };
}

export function schedulePatchToRow(p: SchedulePatch): Row {
  const out: Row = {};
  if (p.schedule !== undefined) Object.assign(out, scheduleToColumns(p.schedule));
  if (p.ladder !== undefined) {
    out.telegram_count = p.ladder.telegramCount;
    out.step_wait_minutes = p.ladder.stepWaitMinutes;
    out.call_enabled = p.ladder.callEnabled;
  }
  if (p.days !== undefined) Object.assign(out, dayRuleToColumns(p.days));
  if (p.blockNoticeFor !== undefined) out.block_notice_for = p.blockNoticeFor;
  if (p.active !== undefined) out.active = p.active;
  return out;
}

// ---------- doses ----------
export function doseFromRow(r: Row): Dose {
  return {
    id: r.id,
    accountId: r.family_id,
    scheduleId: r.schedule_id,
    medicineId: r.medicine_id,
    personId: r.person_id,
    dueAt: new Date(r.due_at),
    status: r.status,
    stepIndex: r.step_index,
    lastStepAt: dateOrNull(r.last_step_at),
    confirmedVia: r.confirmed_via ?? null,
    confirmedAt: dateOrNull(r.confirmed_at),
    late: r.late,
    missedReason: r.missed_reason ?? null,
  };
}
export function dosePatchToRow(p: DosePatch): Row {
  return pick(
    p,
    {
      status: 'status',
      stepIndex: 'step_index',
      lastStepAt: 'last_step_at',
      confirmedVia: 'confirmed_via',
      confirmedAt: 'confirmed_at',
      late: 'late',
      missedReason: 'missed_reason',
    },
    { lastStepAt: isoOrNull, confirmedAt: isoOrNull },
  );
}

// ---------- reminders ----------
export function reminderFromRow(r: Row): Reminder {
  return {
    id: Number(r.id),
    accountId: r.family_id,
    personId: r.person_id,
    doseIds: r.dose_ids,
    channel: r.channel,
    telegramChatId: r.telegram_chat_id == null ? null : Number(r.telegram_chat_id),
    telegramMessageId: r.telegram_message_id == null ? null : Number(r.telegram_message_id),
    ...(r.whatsapp_user_id == null ? {} : { whatsappUserId: r.whatsapp_user_id }),
    conversationId: r.conversation_id ?? null,
    callSeconds: r.call_seconds ?? null,
    createdAt: new Date(r.created_at),
  };
}
export function reminderPatchToRow(p: ReminderPatch): Row {
  return pick(p, {
    telegramChatId: 'telegram_chat_id',
    telegramMessageId: 'telegram_message_id',
    conversationId: 'conversation_id',
    callSeconds: 'call_seconds',
  });
}

// ---------- WhatsApp alerts ----------
export function whatsappAlertFromRow(r: Row): WhatsappAlert {
  return {
    id: Number(r.id),
    accountId: r.family_id,
    contactId: r.contact_id,
    personId: r.person_id,
    doseIds: r.dose_ids,
    kind: r.kind,
    tries: r.tries,
    retryAt: dateOrNull(r.retry_at),
    createdAt: new Date(r.created_at),
  };
}

// ---------- events ----------
export function eventFromRow(r: Row): EventRow {
  return {
    id: Number(r.id),
    accountId: r.family_id,
    doseId: r.dose_id ?? null,
    type: r.type,
    payload: r.payload ?? null,
    createdAt: new Date(r.created_at),
  };
}
