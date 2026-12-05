/** "Tomorrow your <medicine> starts again." — sent at 20:00 the evening before a new cycle block. */
import { DateTime } from 'luxon';
import { isTakingDay, nextDateString } from '../domain/days.js';
import { blockStartText } from '../domain/messages.js';
import type { Deps } from '../types.js';

const NOTICE_HOUR = 20;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * For every active cycle schedule: after 20:00 local, when today is a break (or before-start) day and
 * tomorrow starts a block, send one heads-up and remember tomorrow's date so it is sent once.
 * Never throws; a failed send is retried on the next tick. Returns how many were sent.
 */
export async function sendBlockNotices(deps: Deps): Promise<number> {
  const { repo, telegram, log } = deps;
  let sent = 0;
  for (const { schedule, medicine, person } of await repo.listActiveScheduleContexts()) {
    if (schedule.days.kind !== 'cycle' || person.telegramChatId === null) continue;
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
      await telegram.sendMessage(person.telegramChatId, blockStartText(medicine.nickname), { html: true });
    } catch (e) {
      log.error('Block notice failed', { scheduleId: schedule.id, error: errText(e) });
      // Undo, so the next tick tries again.
      await repo.updateSchedule(schedule.id, { blockNoticeFor: schedule.blockNoticeFor }).catch(() => {});
      continue;
    }
    await repo.addEvent({ doseId: null, type: 'block_notice', payload: { scheduleId: schedule.id, date: tomorrow } }).catch(() => {});
    sent++;
  }
  return sent;
}
