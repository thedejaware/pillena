/**
 * The every-minute job. Looks at all pending doses that are due, decides the next ladder step
 * for each, groups them per person, and sends the Telegram voice notes, starts the call,
 * or marks the dose missed and alerts the contacts.
 * An error never blocks the ladder: the step still counts as sent, so the next step comes on time.
 */
import { DateTime } from 'luxon';
import { resolveQuietHours } from '../config.js';
import { groupDueWork, type DueWork, type WorkGroup } from '../domain/group.js';
import { markStepSent, nextAction, type Action, type DoseState } from '../domain/ladder.js';
import {
  BUTTON_LATER,
  BUTTON_TAKEN,
  callVariables,
  laterCallback,
  missedAlertText,
  reminderCaption,
  takenCallback,
  voiceNoteText,
} from '../domain/messages.js';
import { isInQuietHours } from '../domain/schedule.js';
import type { Deps, Dose, Medicine, Person, ScheduleRow, VoiceSource } from '../types.js';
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
}

/** Dose has null for "not set"; the ladder logic wants undefined. Only the fields it reads. */
const toState = (d: Dose): DoseState => ({ status: d.status, dueAt: d.dueAt, stepIndex: d.stepIndex, lastStepAt: d.lastStepAt });

const errText =(e: unknown): string => (e instanceof Error ? e.message : String(e));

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
  const { repo, config, log } = deps;
  const now = deps.now();
  const result: TickResult = { sent: 0, calls: 0, missed: 0 };

  const doses = await repo.listPendingDosesDue(now);
  if (doses.length === 0) return result;

  const cache = new Cache();
  const monthStart = DateTime.fromJSDate(now, { zone: config.defaultTimezone }).startOf('month').toJSDate();
  const usedSeconds = await repo.callSecondsSince(monthStart);
  const callMinutesLeft = config.callMinutesPerMonth - usedSeconds / 60;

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
    const quiet = resolveQuietHours(person, config.quietHours);
    const action = nextAction(toState(dose), schedule.ladder, now, {
      callMinutesLeft,
      inQuietHours: isInQuietHours(now, person.timezone, quiet),
    });
    ctxs.set(dose.id, { dose, schedule, medicine, person, action });
    work.push({ doseId: dose.id, personId: person.id, action });
  }

  for (const group of groupDueWork(work)) {
    const members = group.doseIds.map((id) => ctxs.get(id)!);
    try {
      if (group.kind === 'send_telegram') {
        await sendTelegram(group, members, deps, cache);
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

async function sendTelegram(group: WorkGroup, members: DoseCtx[], deps: Deps, cache: Cache): Promise<void> {
  const { repo, telegram, tts, log } = deps;
  const person = members[0]!.person;
  const chatId = person.telegramChatId;

  if (chatId === null) {
    log.warn('Person is not linked to Telegram; skipping to the next step', { personId: person.id });
    for (const { dose } of members) await repo.addEvent({ doseId: dose.id, type: 'tg_skipped_unlinked' });
    await advanceLadder(members, deps);
    return;
  }

  const medicines = distinctMedicines(members);
  const nicknames = medicines.map((m) => m.nickname);
  const attempt = Math.max(...members.map((m) => m.dose.stepIndex)) + 1;
  const telegramCount = members[0]!.schedule.ladder.telegramCount;

  try {
    const reminder = await repo.createReminder({
      personId: person.id,
      doseIds: group.doseIds,
      channel: 'telegram',
      telegramChatId: chatId,
    });
    let lastMessageId: number | null = null;
    for (const [i, medicine] of medicines.entries()) {
      // Use the saved Telegram file_id when we have one; otherwise generate the audio once.
      const known = await cache.get(`m:${medicine.id}`, () => repo.getMedicine(medicine.id));
      const fileId = known?.voiceFileId ?? medicine.voiceFileId;
      const source: VoiceSource = fileId
        ? { fileId }
        : await tts.synthesize(voiceNoteText(person.name, medicine.nickname)).then((a) => ({
            audio: a.audio,
            filename: a.filename,
            mimeType: a.mimeType,
          }));
      const isLast = i === medicines.length - 1;
      const sent = await telegram.sendVoice(
        chatId,
        source,
        isLast
          ? {
              caption: reminderCaption(nicknames, attempt, telegramCount),
              buttons: [
                [
                  { text: BUTTON_TAKEN, callbackData: takenCallback(reminder.id) },
                  { text: BUTTON_LATER, callbackData: laterCallback(reminder.id) },
                ],
              ],
            }
          : undefined,
      );
      lastMessageId = sent.messageId;
      if (!fileId && sent.fileId) {
        medicine.voiceFileId = sent.fileId;
        if (known) known.voiceFileId = sent.fileId;
        await repo.updateMedicine(medicine.id, { voiceFileId: sent.fileId });
      }
    }
    await repo.updateReminder(reminder.id, { telegramMessageId: lastMessageId });
    for (const { dose } of members) {
      await repo.addEvent({ doseId: dose.id, type: 'tg_sent', payload: { reminderId: reminder.id, attempt } });
    }
  } catch (e) {
    log.error('Telegram send failed', { personId: person.id, error: errText(e) });
    for (const { dose } of members) await repo.addEvent({ doseId: dose.id, type: 'error', payload: { step: 'telegram', message: errText(e) } });
  }
  await advanceLadder(members, deps);
}

async function startCall(members: DoseCtx[], deps: Deps): Promise<void> {
  const { repo, caller, log } = deps;
  const person = members[0]!.person;
  const doseIds = members.map((m) => m.dose.id);
  const nicknames = distinctMedicines(members).map((m) => m.nickname);
  const earliest = new Date(Math.min(...members.map((m) => m.dose.dueAt.getTime())));

  try {
    const reminder = await repo.createReminder({ personId: person.id, doseIds, channel: 'call' });
    const { conversationId } = await caller.startCall({
      toNumber: person.phone,
      dynamicVariables: callVariables(person.name, nicknames, earliest, person.timezone),
    });
    await repo.updateReminder(reminder.id, { conversationId });
    for (const id of doseIds) await repo.addEvent({ doseId: id, type: 'call_started', payload: { reminderId: reminder.id, conversationId } });
  } catch (e) {
    log.error('Call failed', { personId: person.id, error: errText(e) });
    for (const id of doseIds) await repo.addEvent({ doseId: id, type: 'call_failed', payload: { message: errText(e) } });
  }
  await advanceLadder(members, deps);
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
    await repo.addEvent({ doseId: dose.id, type: 'missed', payload: { reason: action.type === 'mark_missed' ? action.reason : null } });
  }

  const earliest = new Date(Math.min(...members.map((m) => m.dose.dueAt.getTime())));
  const text = missedAlertText(person.name, distinctMedicines(members).map((m) => m.nickname), earliest, person.timezone, reason);
  const contacts = (await repo.listAlertContacts()).filter((c) => c.telegramChatId !== null);
  if (contacts.length === 0) {
    log.warn('Dose missed but no alert contact is linked to Telegram', { personId: person.id });
    return;
  }
  const notified: string[] = [];
  for (const c of contacts) {
    try {
      await telegram.sendMessage(c.telegramChatId!, text);
      notified.push(c.id);
    } catch (e) {
      log.error('Alert failed', { contactId: c.id, error: errText(e) });
      await repo.addEvent({ doseId: first.dose.id, type: 'error', payload: { step: 'alert', contactId: c.id, message: errText(e) } });
    }
  }
  if (notified.length > 0) {
    for (const { dose } of members) await repo.addEvent({ doseId: dose.id, type: 'alert_sent', payload: { contactIds: notified } });
  }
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
