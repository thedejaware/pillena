/**
 * Cycle block messages:
 * - "Today was the last day of your <medicine> block…" — once the last dose of a block is done (taken or missed).
 * - "Tomorrow your <medicine> starts again." — sent at 20:00 the evening before a new block.
 */
import { DateTime } from 'luxon';
import { channelOf, sendPlain, type Channel } from '../channel.js';
import { cycleEndNote, cycleStartNote } from '../whatsapp/messages.js';
import { isTakingDay, nextDateString, nextTakingDay } from '../domain/days.js';
import { blockEndText, blockStartText } from '../domain/messages.js';
import type { Deps } from '../types.js';

const NOTICE_HOUR = 20;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * For every active cycle schedule: after 20:00 local, when today is a break (or before-start) day and
 * tomorrow starts a block, send one heads-up and remember tomorrow's date so it is sent once.
 * Never throws; a failed send is retried on the next tick. Returns how many were sent.
 */
export async function sendBlockNotices(deps: Deps, only?: Channel['kind']): Promise<number> {
  const { repo, log } = deps;
  let sent = 0;
  for (const { schedule, medicine, person } of await repo.listActiveScheduleContexts()) {
    const channel = channelOf(person, deps);
    if (schedule.days.kind !== 'cycle' || !channel || (only && channel.kind !== only)) continue;
    const local = DateTime.fromJSDate(deps.now(), { zone: person.timezone });
    if (!local.isValid || local.hour < NOTICE_HOUR) continue;
    const today = local.toISODate()!;
    const tomorrow = nextDateString(today);
    if (isTakingDay(schedule.days, today) || !isTakingDay(schedule.days, tomorrow)) continue;
    if (schedule.blockNoticeFor === tomorrow) continue;
    // Save the date first: if the database fails, nothing is sent, so it can never repeat every minute.
    try {
      await repo.updateSchedule(schedule.id, { blockNoticeFor: tomorrow });
    } catch (e) {
      log.error('Block notice not saved', { scheduleId: schedule.id, error: errText(e) });
      continue;
    }
    try {
      await sendPlain(channel, { text: blockStartText(medicine.nickname), html: true, note: cycleStartNote(medicine.nickname) }, deps);
    } catch (e) {
      log.error('Block notice failed', { scheduleId: schedule.id, error: errText(e) });
      // Undo, so the next tick tries again.
      await repo.updateSchedule(schedule.id, { blockNoticeFor: schedule.blockNoticeFor }).catch(() => {});
      continue;
    }
    await repo.addEvent({ accountId: person.accountId, doseId: null, type: 'block_notice', payload: { scheduleId: schedule.id, date: tomorrow } }).catch(() => {});
    log.info('Block start note sent', { scheduleId: schedule.id, medicine: medicine.nickname, date: tomorrow });
    sent++;
  }
  return sent;
}

/**
 * For every active cycle schedule on the last day of a block: when all of today's doses are done
 * (taken or missed), send one note with the next block's start date. Runs every minute, so it comes
 * within a minute of the last answer. The event on the last dose is saved first, so it is never sent twice;
 * a failed send is logged and not retried. Never throws. Returns how many were sent.
 */
export async function sendBlockEndNotices(deps: Deps, only?: Channel['kind']): Promise<number> {
  const { repo, log } = deps;
  let sent = 0;
  for (const { schedule, medicine, person } of await repo.listActiveScheduleContexts()) {
    try {
      const days = schedule.days;
      const channel = channelOf(person, deps);
      if (days.kind !== 'cycle' || !channel || (only && channel.kind !== only)) continue;
      const local = DateTime.fromJSDate(deps.now(), { zone: person.timezone });
      if (!local.isValid) continue;
      const today = local.toISODate()!;
      if (!isTakingDay(days, today) || isTakingDay(days, nextDateString(today))) continue;
      const start = local.startOf('day');
      const doses = (await repo.listDosesBetween(start.toJSDate(), start.plus({ days: 1 }).toJSDate())).filter(
        (d) => d.scheduleId === schedule.id,
      );
      if (doses.length === 0 || doses.some((d) => d.status === 'pending')) continue;
      const last = doses.reduce((a, d) => (d.dueAt > a.dueAt ? d : a));
      if ((await repo.listEvents(last.id)).some((e) => e.type === 'block_end_notice')) continue;
      const nextStart = nextTakingDay(days, today);
      if (!nextStart) continue;
      await repo.addEvent({ accountId: person.accountId, doseId: last.id, type: 'block_end_notice', payload: { scheduleId: schedule.id, nextStart } });
      try {
        const note = cycleEndNote(medicine.nickname, nextStart, days.offDays);
        await sendPlain(channel, { text: blockEndText(medicine.nickname, nextStart, days.offDays), html: true, note }, deps);
        log.info('Block end note sent', { scheduleId: schedule.id, medicine: medicine.nickname, nextStart });
        sent++;
      } catch (e) {
        log.error('Block end note failed', { scheduleId: schedule.id, error: errText(e) });
        await repo.addEvent({ accountId: person.accountId, doseId: last.id, type: 'error', payload: { step: 'block_end_notice', message: errText(e) } }).catch(() => {});
      }
    } catch (e) {
      log.error('Block end note skipped', { scheduleId: schedule.id, error: errText(e) });
    }
  }
  return sent;
}
