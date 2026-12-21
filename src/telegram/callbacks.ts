/** Taken / Later button presses. */
import { confirmDoses } from '../confirm.js';
import { handleConsentAnswer } from '../consent.js';
import { DEFAULT_LADDER } from '../domain/ladder.js';
import { laterAnswer, parseCallback, takenEditText } from '../domain/messages.js';
import type { Deps } from '../types.js';

export interface CallbackQuery {
  id: string;
  data?: string;
  message?: { message_id: number; chat: { id: number } };
}

/** Minutes between ladder steps for the first dose of a reminder (default 20). */
export async function confirmCallbackWait(doseIds: string[], deps: Deps): Promise<number> {
  const [dose] = await deps.repo.getDoses(doseIds.slice(0, 1));
  if (!dose) return DEFAULT_LADDER.stepWaitMinutes;
  const schedule = await deps.repo.getSchedule(dose.scheduleId);
  return schedule?.ladder.stepWaitMinutes ?? DEFAULT_LADDER.stepWaitMinutes;
}

export async function handleCallback(q: CallbackQuery, deps: Deps): Promise<void> {
  const { repo, telegram } = deps;
  const parsed = q.data ? parseCallback(q.data) : null;
  const chatId = q.message?.chat.id;
  if (parsed && (parsed.kind === 'consent_yes' || parsed.kind === 'consent_no')) {
    if (chatId === undefined || !q.message) {
      await telegram.answerCallbackQuery(q.id);
      return;
    }
    await handleConsentAnswer({ id: q.id, data: q.data!, chatId, messageId: q.message.message_id }, deps);
    return;
  }
  const reminder = parsed && 'reminderId' in parsed ? await repo.getReminder(parsed.reminderId) : null;

  // Only the chat that got the reminder may press its buttons.
  if (!parsed || !reminder || chatId === undefined || reminder.channel !== 'telegram' || reminder.telegramChatId !== chatId) {
    await telegram.answerCallbackQuery(q.id);
    return;
  }

  if (parsed.kind === 'later') {
    const wait = await confirmCallbackWait(reminder.doseIds, deps);
    await repo.addEvent({ accountId: reminder.accountId, doseId: reminder.doseIds[0] ?? null, type: 'tg_button', payload: { kind: 'later' } });
    await telegram.answerCallbackQuery(q.id, laterAnswer(wait));
    return;
  }

  const { confirmed } = await confirmDoses(reminder.doseIds, 'telegram', deps);
  for (const d of confirmed) await repo.addEvent({ accountId: d.accountId, doseId: d.id, type: 'tg_button', payload: { kind: 'taken' } });

  // Answer first: Telegram stops showing the spinner, and the edit below may wait on retries.
  await telegram.answerCallbackQuery(q.id, 'Thanks! ✅').catch((e: unknown) => {
    deps.log.warn('telegram answer failed', { error: e instanceof Error ? e.message : String(e) });
  });

  // Second press: nothing changed, buttons are already gone.
  if (confirmed.length > 0 && q.message) {
    const person = await repo.getPerson(reminder.personId);
    const nicknames: string[] = [];
    for (const d of await repo.getDoses(reminder.doseIds)) {
      const m = await repo.getMedicine(d.medicineId);
      if (m) nicknames.push(m.nickname);
    }
    const text = takenEditText(nicknames, deps.now(), person?.timezone ?? deps.config.defaultTimezone);
    await telegram.editMessage(chatId, q.message.message_id, text, false, true).catch((e: unknown) => {
      deps.log.warn('telegram edit failed', { error: e instanceof Error ? e.message : String(e) });
    });
  }
}
