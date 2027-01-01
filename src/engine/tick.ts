/**
 * The every-minute job. Looks at all pending doses that are due, decides the next ladder step
 * for each, groups them per person, and sends the messages (Telegram or WhatsApp), starts the call,
 * or marks the dose missed and alerts the contacts.
 * A failed message is tried again every minute, up to TELEGRAM_MINUTE_TRIES times; then
 * the step counts as sent, so the call and the alert still come. Other errors never block the ladder.
 */
import { DateTime } from 'luxon';
import { groupDueWork, type DueWork, type WorkKind } from '../domain/group.js';
import { markStepSent, nextAction, type Action, type DoseState } from '../domain/ladder.js';
import {
  BUTTON_LATER,
  BUTTON_TAKEN,
  callVariables,
  laterCallback,
  missedAlertText,
  reminderText,
  takenCallback,
} from '../domain/messages.js';
import { channelOf, neverCalled, type Channel } from '../channel.js';
import type { Deps, Dose, Medicine, Person, ScheduleRow } from '../types.js';
import { missedNote, reminderNote } from '../whatsapp/messages.js';
import { sendWhatsApp } from '../whatsapp/send.js';
import { callOutcome, linkedContacts, resendAlerts, sendAlert, type Alert } from './alerts.js';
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

/**
 * With WhatsApp on, the minute job runs as two parts that never wait for each other: when WhatsApp does not answer, one
 * message takes a minute, and the Telegram messages and calls of the other families must not be late because of it.
 */
type Lane = Channel['kind'];

/** Which part does this step: everything that sends on WhatsApp is in the WhatsApp part. */
async function laneOf(kind: WorkKind, person: Person, deps: Deps): Promise<Lane> {
  if (kind === 'call') return 'telegram';
  if (kind === 'send_telegram') return channelOf(person, deps)?.kind ?? 'telegram';
  return (await linkedContacts(person.accountId, deps)).some((c) => c.channel.kind === 'whatsapp') ? 'whatsapp' : 'telegram';
}

/** Doses that one of the two parts is working on now. */
const inWork = new Set<string>();

/** Without `lane`: both parts, one after the other. */
export async function runTick(deps: Deps, lane?: Lane): Promise<TickResult> {
  const { repo, log } = deps;
  const now = deps.now();
  const result: TickResult = { sent: 0, calls: 0, missed: 0 };

  // Runs first, because the dose part returns early when nothing is due. Never throws.
  await sendBlockNotices(deps, lane).catch((e: unknown) => log.error('Block notices failed', { error: errText(e) }));
  await sendBlockEndNotices(deps, lane).catch((e: unknown) => log.error('Block end notes failed', { error: errText(e) }));
  if (deps.whatsapp && lane !== 'telegram') await resendAlerts(deps).catch((e: unknown) => log.error('Alert retries failed', { error: errText(e) }));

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
      callConsent: person.callConsent === 'yes' && !neverCalled(person),
    });
    ctxs.set(dose.id, { dose, schedule, medicine, person, action, callsOn: account.callMinutesPerMonth > 0 });
    work.push({ doseId: dose.id, personId: person.id, action });
  }

  for (const group of groupDueWork(work)) {
    let mine: string[] = [];
    try {
      // A tick can take minutes, so look again. The person can have moved to another channel or sent STOP.
      const person = await repo.getPerson(group.personId);
      if (!person?.active) continue;
      if (lane && (await laneOf(group.kind, person, deps)) !== lane) continue;
      if (group.kind === 'call' && (person.callConsent !== 'yes' || neverCalled(person))) continue; // the next tick decides again
      // When a person just changed channel, both parts can think that a dose is theirs. Only one may act on it.
      mine = group.doseIds.filter((id) => !inWork.has(id));
      for (const id of mine) inWork.add(id);
      // Leave out doses that were taken, whose medicine was deleted, or whose step was done by the other part, since the tick started.
      const fresh = await repo.getDoses(mine);
      const left = new Set(fresh.filter((d) => d.status === 'pending' && d.stepIndex === ctxs.get(d.id)!.dose.stepIndex).map((d) => d.id));
      const members = mine.filter((id) => left.has(id)).map((id) => ({ ...ctxs.get(id)!, person }));
      if (members.length === 0) continue;
      if (group.kind === 'send_telegram') {
        await sendReminder(members, deps);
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
    } finally {
      for (const id of mine) inWork.delete(id);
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

/** The reminder message, on Telegram or on WhatsApp: the same steps, the same rules when it fails. */
async function sendReminder(members: DoseCtx[], deps: Deps): Promise<void> {
  const { repo, telegram, log } = deps;
  const person = members[0]!.person;
  const doseIds = members.map((m) => m.dose.id);
  const channel = channelOf(person, deps);

  if (!channel) {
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
      channel: channel.kind,
      ...(channel.kind === 'telegram' ? { telegramChatId: channel.chatId } : { whatsappUserId: channel.userId }),
    });
    if (channel.kind === 'telegram') {
      const sent = await telegram.sendMessage(channel.chatId, reminderText(person.name, nicknames, attempt, telegramCount, callEnabled), {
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
    } else {
      await sendWhatsApp(channel, reminderNote(person.name, nicknames, attempt, reminder.id), deps, `rm:${reminder.id}:${attempt}`);
      delivered = true;
    }
    for (const { dose } of members) {
      await repo.addEvent({
        accountId: dose.accountId,
        doseId: dose.id,
        type: channel.kind === 'telegram' ? 'tg_sent' : 'wa_sent',
        payload: { reminderId: reminder.id, attempt },
      });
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
      await repo.addEvent({ accountId: dose.accountId, doseId: dose.id, type: 'error', payload: { step: channel.kind, attempt: dose.stepIndex + 1, message } });
    }
    // Leave the others as they are: the next tick (one minute later) tries them again.
    const moveOn = failsForGood(e) ? members : await outOfMinuteTries(members, channel.kind, deps);
    log.error(channel.kind === 'telegram' ? 'Telegram send failed' : 'WhatsApp send failed', {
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
async function outOfMinuteTries(members: DoseCtx[], step: 'telegram' | 'whatsapp', deps: Deps): Promise<DoseCtx[]> {
  const now = deps.now().getTime();
  const out: DoseCtx[] = [];
  for (const m of members) {
    const attempt = m.dose.stepIndex + 1;
    const fails = (await deps.repo.listEvents(m.dose.id)).filter((ev) => {
      const p = ev.payload as { step?: unknown; attempt?: unknown } | null;
      return ev.type === 'error' && p?.step === step && p.attempt === attempt;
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

async function markMissed(members: DoseCtx[], deps: Deps): Promise<void> {
  const { repo, log } = deps;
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
  const alert: Alert = {
    kind: 'missed',
    accountId: person.accountId,
    personId: person.id,
    doseIds: members.map((m) => m.dose.id),
    text: missedAlertText(person.name, nicknames, earliest, person.timezone, reason, call),
    note: missedNote(person.name, nicknames, earliest, person.timezone, reason, call),
  };
  // Telegram first: it must not wait when WhatsApp does not answer.
  const contacts = (await linkedContacts(person.accountId, deps)).sort((a, b) => Number(a.channel.kind === 'whatsapp') - Number(b.channel.kind === 'whatsapp'));
  if (contacts.length === 0) {
    log.warn('Dose missed but no alert contact is linked to Telegram', { personId: person.id });
    missedLine(0);
    return;
  }
  const notified: string[] = [];
  for (const { contact: c, channel } of contacts) {
    try {
      await sendAlert(c, channel, alert, deps);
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

/** Starts the timers. A tick never overlaps the previous one of the same part. */
export function startScheduler(deps: Deps, opts: SchedulerOptions = {}): { stop(): void } {
  const tickMs = opts.tickMs ?? 60_000;
  const generateMs = opts.generateMs ?? 60 * 60_000;
  const ticking = new Set<Lane | undefined>();
  let generating = false;
  let stopped = false;

  const tickPart = async (lane?: Lane) => {
    if (ticking.has(lane) || stopped) return;
    ticking.add(lane);
    try {
      await runTick(deps, lane);
    } catch (e) {
      deps.log.error('Tick failed', { error: errText(e) });
    } finally {
      ticking.delete(lane);
    }
  };
  const tick = async () => {
    if (deps.whatsapp) await Promise.all([tickPart('telegram'), tickPart('whatsapp')]);
    else await tickPart();
  };
  const generate = async () => {
    if (generating || stopped) return;
    generating = true;
    try {
      const n = await generateDoses(deps);
      if (n > 0) deps.log.info('Doses generated', { count: n });
      // WhatsApp repeats an event for at most 7 days.
      if (deps.whatsapp) await deps.repo.forgetOldWhatsappRows(new Date(deps.now().getTime() - 8 * 24 * 3600_000));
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
