/** Row ↔ type mappers for the Supabase repo. Pure, so they are unit tested without a database. */
import type {
  AlertContact,
  Dose,
  DosePatch,
  EventRow,
  Medicine,
  MedicinePatch,
  NewSchedule,
  Person,
  PersonPatch,
  Reminder,
  ReminderPatch,
  ScheduleRow,
  SchedulePatch,
} from '../types.js';
import type { Schedule } from '../domain/schedule.js';

export type Row = Record<string, any>;

/** Postgres `time` comes back as "HH:MM:SS". We use "HH:MM". */
export const hhmm = (t: string): string => t.slice(0, 5);
const hhmmOrNull = (t: string | null | undefined): string | null => (t == null ? null : hhmm(t));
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

// ---------- people ----------
export function personFromRow(r: Row): Person {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone,
    telegramChatId: r.telegram_chat_id == null ? null : Number(r.telegram_chat_id),
    timezone: r.timezone,
    quietStart: hhmmOrNull(r.quiet_start),
    quietEnd: hhmmOrNull(r.quiet_end),
    active: r.active,
  };
}
export function personPatchToRow(p: PersonPatch): Row {
  return pick(p, {
    name: 'name',
    phone: 'phone',
    telegramChatId: 'telegram_chat_id',
    timezone: 'timezone',
    quietStart: 'quiet_start',
    quietEnd: 'quiet_end',
    active: 'active',
  });
}

// ---------- alert contacts ----------
export function alertContactFromRow(r: Row): AlertContact {
  return { id: r.id, name: r.name, telegramChatId: r.telegram_chat_id == null ? null : Number(r.telegram_chat_id) };
}

// ---------- medicines ----------
export function medicineFromRow(r: Row): Medicine {
  return {
    id: r.id,
    personId: r.person_id,
    nickname: r.nickname,
    note: r.note ?? null,
    voiceFileId: r.voice_file_id ?? null,
    active: r.active,
  };
}
export function medicinePatchToRow(p: MedicinePatch): Row {
  return pick(p, { nickname: 'nickname', note: 'note', voiceFileId: 'voice_file_id', active: 'active' });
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
    medicineId: r.medicine_id,
    schedule,
    ladder: {
      telegramCount: r.telegram_count,
      stepWaitMinutes: r.step_wait_minutes,
      callEnabled: r.call_enabled,
    },
    active: r.active,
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
  if (p.active !== undefined) out.active = p.active;
  return out;
}

// ---------- doses ----------
export function doseFromRow(r: Row): Dose {
  return {
    id: r.id,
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
    personId: r.person_id,
    doseIds: r.dose_ids,
    channel: r.channel,
    telegramChatId: r.telegram_chat_id == null ? null : Number(r.telegram_chat_id),
    telegramMessageId: r.telegram_message_id == null ? null : Number(r.telegram_message_id),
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

// ---------- events ----------
export function eventFromRow(r: Row): EventRow {
  return {
    id: Number(r.id),
    doseId: r.dose_id ?? null,
    type: r.type,
    payload: r.payload ?? null,
    createdAt: new Date(r.created_at),
  };
}
