/** Call consent: the Telegram question (Yes / No) and the person's answer. */
import {
  BUTTON_CONSENT_NO,
  BUTTON_CONSENT_YES,
  CONSENT_NO,
  CONSENT_YES,
  consentNoCallback,
  consentQuestion,
  consentYesCallback,
  parseCallback,
} from './domain/messages.js';
import type { Deps, Person } from './types.js';

/** Sends the consent question to a linked person. Returns false if the person is not linked. */
export async function askConsent(person: Person, deps: Deps): Promise<boolean> {
  if (person.telegramChatId === null) return false;
  await deps.telegram.sendMessage(person.telegramChatId, consentQuestion(person.phone), {
    buttons: [
      [
        { text: BUTTON_CONSENT_YES, callbackData: consentYesCallback(person.id) },
        { text: BUTTON_CONSENT_NO, callbackData: consentNoCallback(person.id) },
      ],
    ],
  });
  await deps.repo.updatePerson(person.id, { callConsent: 'asked', callConsentAskedAt: deps.now() });
  await deps.repo.addEvent({ accountId: person.accountId, type: 'consent_asked', payload: { personId: person.id } });
  return true;
}

/** A Yes / No button press. Only the person's own chat counts. */
export async function handleConsentAnswer(
  q: { id: string; data: string; chatId: number; messageId: number },
  deps: Deps,
): Promise<void> {
  const parsed = parseCallback(q.data);
  const person = parsed && (parsed.kind === 'consent_yes' || parsed.kind === 'consent_no') ? await deps.repo.getPerson(parsed.personId) : null;
  if (!parsed || !person || person.telegramChatId !== q.chatId) {
    await deps.telegram.answerCallbackQuery(q.id);
    return;
  }
  const yes = parsed.kind === 'consent_yes';
  const text = yes ? CONSENT_YES : CONSENT_NO;
  await deps.repo.updatePerson(person.id, { callConsent: yes ? 'yes' : 'no', callConsentAt: deps.now() });
  await deps.repo.addEvent({ accountId: person.accountId, type: 'consent_answer', payload: { personId: person.id, answer: yes ? 'yes' : 'no' } });
  await deps.telegram.answerCallbackQuery(q.id, text).catch((e: unknown) => {
    deps.log.warn('telegram answer failed', { error: e instanceof Error ? e.message : String(e) });
  });
  // Editing removes the buttons.
  await deps.telegram.editMessage(q.chatId, q.messageId, text, false).catch((e: unknown) => {
    deps.log.warn('telegram edit failed', { error: e instanceof Error ? e.message : String(e) });
  });
}
