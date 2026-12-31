/**
 * The every-minute job. Looks at all pending doses that are due, decides the next ladder step
 * for each, groups them per person, and sends the Telegram voice notes, starts the call,
 * or marks the dose missed and alerts the contacts.
 * A failed Telegram message is tried again every minute, up to TELEGRAM_MINUTE_TRIES times; then
 * the step counts as sent, so the call and the alert still come. Other errors never block the ladder.
 */
import { DateTime } from 'luxon';
import { groupDueWork, type DueWork } from '../domain/group.js';
import { markStepSent, nextAction, type Action, type DoseState } from '../domain/ladder.js';
import {
  BUTTON_LATER,
  BUTTON_TAKEN,
  callVariables,
  laterCallback,
  missedAlertText,
  type CallOutcome,
  reminderText,
  takenCallback,
} from '../domain/messages.js';
import type { Deps, Dose, Medicine, Person, ScheduleRow } from '../types.js';
import { sendBlockEndNotices, sendBlockNotices } from './blockNotice.js';
import { generateDoses } from './generate.js';

export interface TickResult {
  sent: number;
  calls: number;
  missed: number;
}

interface DoseCtx {
  dose: Dose;
  schedule: ScheduleRow;
  medicine: Medicine;
  person: Person;
  action: Action;
  /** The family's plan has calls on (minutes > 0). */
  callsOn: boolean;
}

/** Dose has null for "not set"; the ladder logic wants undefined. Only the fields it reads. */
const toState = (d: Dose): DoseState => ({ status: d.status, dueAt: d.dueAt, stepIndex: d.stepIndex, lastStepAt: d.lastStepAt });

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** How many minutes in a row one Telegram message may fail before the ladder moves on. */
export const TELEGRAM_MINUTE_TRIES = 5;

/** True when trying again cannot help (Telegram said no for good, for example "bot was blocked"). */
const failsForGood = (e: unknown): boolean => (e as { retryable?: unknown } | null)?.retryable === false;

/** Memoises lookups for one tick (many doses share a schedule, medicine or person). */
class Cache {
  private store = new Map<string, Promise<unknown>>();
  get<T>(key: string, load: () => Promise<T>): Promise<T> {
    let p = this.store.get(key) as Promise<T> | undefined;
    if (!p) {
      p = load();
      this.store.set(key, p);
    }
    return p;
  }
}

export async function runTick(deps: Deps): Promise<TickResult> {
  const { repo, log } = deps;
  const now = deps.now();
  const result: TickResult = { sent: 0, calls: 0, missed: 0 };

  // Runs first, because the dose part returns early when nothing is due. Never throws.
  await sendBlockNotices(deps).catch((e: unknown) => log.error('Block notices failed', { error: errText(e) }));
  await sendBlockEndNotices(deps).catch((e: unknown) => log.error('Block end notes failed', { error: errText(e) }));

  const doses = await repo.listPendingDosesDue(now);
  if (doses.length === 0) return result;

  const cache = new Cache();
  const ctxs = new Map<string, DoseCtx>();
  const work: DueWork[] = [];
  for (const dose of doses) {
    const schedule = await cache.get(`s:${dose.scheduleId}`, () => repo.getSchedule(dose.scheduleId));
    const medicine = await cache.get(`m:${dose.medicineId}`, () => repo.getMedicine(dose.medicineId));
    const person = await cache.get(`p:${dose.personId}`, () => repo.getPerson(dose.personId));
    if (!schedule || !medicine || !person || !schedule.active || !medicine.active || !person.active) {
      log.warn('Skipping dose: schedule, medicine or person is gone or inactive', { doseId: dose.id });
      continue;
    }
    // Limits and used minutes are read per tick (this cache lives for one tick only).
    const account = await cache.get(`a:${dose.accountId}`, () => repo.getAccount(dose.accountId));
    if (!account) {
      log.warn('Skipping dose: account is gone', { doseId: dose.id });
      continue;
    }
    const usedSeconds = await cache.get(`u:${dose.accountId}`, () => {
      const monthStart = DateTime.fromJSDate(now, { zone: account.timezone }).startOf('month').toJSDate();
      return repo.callSecondsSince(dose.accountId, monthStart);
    });
    const callMinutesLeft = account.callMinutesPerMonth - usedSeconds / 60;
    const action = nextAction(toState(dose), schedule.ladder, now, {
      callsOn: account.callMinutesPerMonth > 0,
      callMinutesLeft,
      callConsent: person.callConsent === 'yes',
    });
    ctxs.set(dose.id, { dose, schedule, medicine, person, action, callsOn: account.callMinutesPerMonth > 0 });
    work.push({ doseId: dose.id, personId: person.id, action });
  }

  for (const group of groupDueWork(work)) {
    try {
      // A tick can take minutes. Leave out doses whose medicine was deleted since it started.
      const left = new Set((await repo.getDoses(group.doseIds)).map((d) => d.id));
      const members = group.doseIds.filter((id) => left.has(id)).map((id) => ctxs.get(id)!);
      if (members.length === 0) continue;
      if (group.kind === 'send_telegram') {
        await sendTelegram(members, deps);
        result.sent += members.length;
      } else if (group.kind === 'call') {
        await startCall(members, deps);
        result.calls += 1;
      } else {
        await markMissed(members, deps);
        result.missed += members.length;
      }
    } catch (e) {
      log.error('Group failed', { personId: group.personId, kind: group.kind, error: errText(e) });
    }
  }
  return result;
}

/** Distinct medicines of a group, in order of first appearance. */
function distinctMedicines(members: DoseCtx[]): Medicine[] {
  const seen = new Map<string, Medicine>();
  for (const m of members) if (!seen.has(m.medicine.id)) seen.set(m.medicine.id, m.medicine);
  return [...seen.values()];
}

async function advanceLadder(members: DoseCtx[], deps: Deps): Promise<void> {
  const at = deps.now();
  for (const { dose } of members) {
    const next = markStepSent(toState(dose), at);
    await deps.repo.updateDose(dose.id, { stepIndex: next.stepIndex, lastStepAt: next.lastStepAt });
  }
}

async function sendTelegram(members: DoseCtx[], deps: Deps): Promise<void> {
  const { repo, telegram, log } = deps;
  const person = members[0]!.person;
  const doseIds = members.map((m) => m.dose.id);
  const chatId = person.telegramChatId;

  if (chatId === null) {
    log.warn('Person is not linked to Telegram; skipping to the next step', { personId: person.id });
    for (const { dose } of members) await repo.addEvent({ accountId: dose.accountId, doseId: dose.id, type: 'tg_skipped_unlinked' });
    await advanceLadder(members, deps);
    return;
  }

  const medicines = distinctMedicines(members);
  const nicknames = medicines.map((m) => m.nickname);
  const attempt = Math.max(...members.map((m) => m.dose.stepIndex)) + 1;
  const { telegramCount, callEnabled: ladderCall } = members[0]!.schedule.ladder;
  // Warn about a call only when one can really happen.
  const callEnabled = ladderCall && members[0]!.callsOn && person.callConsent === 'yes';

  let delivered = false;
  try {
    const reminder = await repo.createReminder({
      accountId: person.accountId,
      personId: person.id,
      doseIds,
      channel: 'telegram',
      telegramChatId: chatId,
    });
    const sent = await telegram.sendMessage(chatId, reminderText(person.name, nicknames, attempt, telegramCount, callEnabled), {
      buttons: [
        [
          { text: BUTTON_TAKEN, callbackData: takenCallback(reminder.id) },
          { text: BUTTON_LATER, callbackData: laterCallback(reminder.id) },
        ],
      ],
      html: true,
    });
    delivered = true;
    await repo.updateReminder(reminder.id, { telegramMessageId: sent.messageId });
    for (const { dose } of members) {
      await repo.addEvent({ accountId: dose.accountId, doseId: dose.id, type: 'tg_sent', payload: { reminderId: reminder.id, attempt } });
    }
    log.info('Reminder sent', { doseIds, medicines: nicknames, attempt });
  } catch (e) {
    const message = errText(e);
    if (delivered) {
      // The person has the message; only saving it failed. Sending it again would be a second copy.
      log.error('Reminder sent but not saved', { personId: person.id, error: message });
      await advanceLadder(members, deps);
      return;
    }
    for (const { dose } of members) {
      await repo.addEvent({ accountId: dose.accountId, doseId: dose.id, type: 'error', payload: { step: 'telegram', attempt: dose.stepIndex + 1, message } });
    }
    // Leave the others as they are: the next tick (one minute later) tries them again.
    const moveOn = failsForGood(e) ? members : await outOfMinuteTries(members, deps);
    log.error('Telegram send failed', {
      personId: person.id,
      error: message,
      next: moveOn.length === members.length ? 'next step' : 'try again next minute',
    });
    await advanceLadder(moveOn, deps);
    return;
  }
  await advanceLadder(members, deps);
}

/**
 * Members whose current message failed TELEGRAM_MINUTE_TRIES times (this time included), or whose
 * first failure is TELEGRAM_MINUTE_TRIES minutes old. The time rule matters when Telegram is down:
 * a tick then takes longer than a minute, and the call must not come later because of that.
 */
async function outOfMinuteTries(members: DoseCtx[], deps: Deps): Promise<DoseCtx[]> {
  const now = deps.now().getTime();
  const out: DoseCtx[] = [];
  for (const m of members) {
    const attempt = m.dose.stepIndex + 1;
    const fails = (await deps.repo.listEvents(m.dose.id)).filter((ev) => {
      const p = ev.payload as { step?: unknown; attempt?: unknown } | null;
      return ev.type === 'error' && p?.step === 'telegram' && p.attempt === attempt;
    });
    const firstAt = Math.min(...fails.map((ev) => ev.createdAt.getTime()));
    if (fails.length >= TELEGRAM_MINUTE_TRIES || now - firstAt >= TELEGRAM_MINUTE_TRIES * 60_000) out.push(m);
  }
  return out;
}

async function startCall(members: DoseCtx[], deps: Deps): Promise<void> {
  const { repo, caller, log } = deps;
  const person = members[0]!.person;
  const doseIds = members.map((m) => m.dose.id);
  const nicknames = distinctMedicines(members).map((m) => m.nickname);
  const earliest = new Date(Math.min(...members.map((m) => m.dose.dueAt.getTime())));

  try {
    const reminder = await repo.createReminder({ accountId: person.accountId, personId: person.id, doseIds, channel: 'call' });
    const { conversationId } = await caller.startCall({
      toNumber: person.phone,
      dynamicVariables: callVariables(person.name, nicknames, earliest, person.timezone),
    });
    await repo.updateReminder(reminder.id, { conversationId });
    for (const id of doseIds) await repo.addEvent({ accountId: person.accountId, doseId: id, type: 'call_started', payload: { reminderId: reminder.id, conversationId } });
    log.info('Call started', { doseIds, medicines: nicknames });
  } catch (e) {
    log.error('Call failed', { personId: person.id, error: errText(e) });
    for (const id of doseIds) await repo.addEvent({ accountId: person.accountId, doseId: id, type: 'call_failed', payload: { message: errText(e) } });
  }
  await advanceLadder(members, deps);
}

/** Reads the dose's events: was there a call, and what did the person say? */
async function callOutcome(doseId: string, deps: Deps): Promise<CallOutcome> {
  const events = await deps.repo.listEvents(doseId);
  if (!events.some((e) => e.type === 'call_started')) return 'not_called';
  const last = [...events].reverse().find((e) => e.type === 'call_webhook');
  const result = (last?.payload as { result?: string } | null)?.result;
  if (result === 'no') return 'no';
  if (result === 'unclear') return 'unclear';
  return 'not_answered';
}

async function markMissed(members: DoseCtx[], deps: Deps): Promise<void> {
  const { repo, telegram, log } = deps;
  const person = members[0]!.person;
  const first = members[0]!;
  const reason = first.action.type === 'mark_missed' ? first.action.reason : 'no_answer';

  for (const { dose, action } of members) {
    await repo.updateDose(dose.id, {
      status: 'missed',
      missedReason: action.type === 'mark_missed' ? action.reason : 'no_answer',
    });
    await repo.addEvent({ accountId: dose.accountId, doseId: dose.id, type: 'missed', payload: { reason: action.type === 'mark_missed' ? action.reason : null } });
  }

  const earliest = new Date(Math.min(...members.map((m) => m.dose.dueAt.getTime())));
  const call = await callOutcome(first.dose.id, deps);
  const nicknames = distinctMedicines(members).map((m) => m.nickname);
  const missedLine = (alertsSent: number) =>
    log.info('Dose missed', { doseIds: members.map((m) => m.dose.id), medicines: nicknames, reason, alertsSent });
  const text = missedAlertText(person.name, nicknames, earliest, person.timezone, reason, call);
  const contacts = (await repo.listAlertContacts(person.accountId)).filter((c) => c.telegramChatId !== null);
  if (contacts.length === 0) {
    log.warn('Dose missed but no alert contact is linked to Telegram', { personId: person.id });
    missedLine(0);
    return;
  }
  const notified: string[] = [];
  for (const c of contacts) {
    try {
      await telegram.sendMessage(c.telegramChatId!, text);
      notified.push(c.id);
    } catch (e) {
      log.error('Alert failed', { contactId: c.id, error: errText(e) });
      await repo.addEvent({ accountId: first.dose.accountId, doseId: first.dose.id, type: 'error', payload: { step: 'alert', contactId: c.id, message: errText(e) } });
    }
  }
  if (notified.length > 0) {
    for (const { dose } of members) await repo.addEvent({ accountId: dose.accountId, doseId: dose.id, type: 'alert_sent', payload: { contactIds: notified } });
  }
  missedLine(notified.length);
}

export interface SchedulerOptions {
  tickMs?: number;
  generateMs?: number;
}

/** Starts the two timers. A tick never overlaps the previous one. */
export function startScheduler(deps: Deps, opts: SchedulerOptions = {}): { stop(): void } {
  const tickMs = opts.tickMs ?? 60_000;
  const generateMs = opts.generateMs ?? 60 * 60_000;
  let ticking = false;
  let generating = false;
  let stopped = false;

  const tick = async () => {
    if (ticking || stopped) return;
    ticking = true;
    try {
      await runTick(deps);
    } catch (e) {
      deps.log.error('Tick failed', { error: errText(e) });
    } finally {
      ticking = false;
    }
  };
  const generate = async () => {
    if (generating || stopped) return;
    generating = true;
    try {
      const n = await generateDoses(deps);
      if (n > 0) deps.log.info('Doses generated', { count: n });
    } catch (e) {
      deps.log.error('Generate failed', { error: errText(e) });
    } finally {
      generating = false;
    }
  };

  void generate().then(tick);
  const tickTimer = setInterval(() => void tick(), tickMs);
  const genTimer = setInterval(() => void generate(), generateMs);
  return {
    stop() {
      stopped = true;
      clearInterval(tickTimer);
      clearInterval(genTimer);
    },
  };
}
