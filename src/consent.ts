/** Call consent: the Telegram question (Yes / No), the person's answer, and the check of their phone number. */
import {
  BUTTON_CONSENT_NO,
  BUTTON_CONSENT_YES,
  BUTTON_SHARE_PHONE,
  CONSENT_NEXT_STEP,
  CONSENT_NO,
  CONSENT_YES,
  PHONE_NOT_OWN,
  consentNoCallback,
  consentQuestion,
  consentYesCallback,
  parseCallback,
  phoneDifferentText,
  sharePhoneText,
} from './domain/messages.js';
import type { Deps, Person } from './types.js';

/** Sends the consent question to a linked person. Returns false if the person is not linked. */
export async function askConsent(person: Person, deps: Deps): Promise<boolean> {
  if (person.telegramChatId === null) return false;
  // Write "asked" first, so a fast Yes cannot be overwritten by it. Put the old state back if the send fails.
  const askedAt = deps.now();
  const version = Math.floor(askedAt.getTime() / 1000);
  await deps.repo.updatePerson(person.id, { callConsent: 'asked', callConsentAt: null, callConsentAskedAt: askedAt });
  try {
    await deps.telegram.sendMessage(person.telegramChatId, consentQuestion(person.phone), {
      buttons: [
        [
          { text: BUTTON_CONSENT_YES, callbackData: consentYesCallback(person.id, version) },
          { text: BUTTON_CONSENT_NO, callbackData: consentNoCallback(person.id, version) },
        ],
      ],
    });
  } catch (e) {
    deps.log.warn('consent question not sent', { error: e instanceof Error ? e.message : String(e) });
    const { callConsent, callConsentAt, callConsentAskedAt } = person;
    await deps.repo.updatePerson(person.id, { callConsent, callConsentAt, callConsentAskedAt });
    return false;
  }
  await deps.repo.addEvent({ accountId: person.accountId, type: 'consent_asked', payload: { personId: person.id } });
  return true;
}

/**
 * Sends only the share button again, to a person who said Yes but did not share the number. The Yes is kept.
 * Not for a newly linked chat: that may be another person, who must answer the question first.
 */
export async function askPhoneAgain(person: Person, deps: Deps): Promise<boolean> {
  if (person.telegramChatId === null) return false;
  try {
    await deps.telegram.sendMessage(person.telegramChatId, sharePhoneText(person.phone), { sharePhoneButton: BUTTON_SHARE_PHONE });
  } catch (e) {
    deps.log.warn('share phone message not sent', { error: e instanceof Error ? e.message : String(e) });
    return false;
  }
  await deps.repo.updatePerson(person.id, { callConsentAskedAt: deps.now() });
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
  if (!parsed || !('personId' in parsed) || !person || person.telegramChatId !== q.chatId) {
    await deps.telegram.answerCallbackQuery(q.id);
    return;
  }
  // Only the latest question counts: its version is the epoch seconds of callConsentAskedAt.
  const current = person.callConsentAskedAt ? Math.floor(person.callConsentAskedAt.getTime() / 1000) : null;
  if (person.callConsent !== 'asked' || current !== parsed.version) {
    await deps.telegram.answerCallbackQuery(q.id, 'This question is out of date.');
    return;
  }
  const yes = parsed.kind === 'consent_yes';
  const text = yes ? CONSENT_NEXT_STEP : CONSENT_NO;
  // Yes alone does not allow calls: the state stays "asked" until the phone number is confirmed (handleSharedPhone).
  await deps.repo.updatePerson(person.id, yes ? { callConsentAt: deps.now() } : { callConsent: 'no', callConsentAt: deps.now() });
  await deps.repo.addEvent({ accountId: person.accountId, type: 'consent_answer', payload: { personId: person.id, answer: yes ? 'yes' : 'no' } });
  await deps.telegram.answerCallbackQuery(q.id, text).catch((e: unknown) => {
    deps.log.warn('telegram answer failed', { error: e instanceof Error ? e.message : String(e) });
  });
  if (yes) {
    try {
      await deps.telegram.sendMessage(q.chatId, sharePhoneText(person.phone), { sharePhoneButton: BUTTON_SHARE_PHONE });
    } catch (e) {
      // Keep the Yes / No buttons, so the person can tap Yes again.
      deps.log.warn('share phone message not sent', { error: e instanceof Error ? e.message : String(e) });
      return;
    }
  }
  // Editing removes the buttons.
  await deps.telegram.editMessage(q.chatId, q.messageId, text, false).catch((e: unknown) => {
    deps.log.warn('telegram edit failed', { error: e instanceof Error ? e.message : String(e) });
  });
}

/** A contact card sent to the bot. `contactUserId` is missing when the card's owner is not on Telegram. */
export interface SharedPhone {
  chatId: number;
  fromId: number | undefined;
  contactUserId: number | undefined;
  phoneNumber: string;
}

/**
 * The "Share my phone number" button. Calls are allowed only when the sender's own Telegram number is the saved
 * number, so nobody can agree for someone else's phone. The shared number is compared and never saved or logged.
 */
export async function handleSharedPhone(s: SharedPhone, deps: Deps): Promise<void> {
  const waiting = await deps.repo.listPeopleWaitingForPhone(s.chatId);
  if (waiting.length === 0) return;
  // A card of someone else has another user id, or none.
  if (s.contactUserId === undefined || s.contactUserId !== s.fromId) {
    await deps.telegram.sendMessage(s.chatId, PHONE_NOT_OWN, { sharePhoneButton: BUTTON_SHARE_PHONE });
    return;
  }
  // Telegram sends the number with or without "+".
  const confirmed = await deps.repo.confirmSharedPhone(s.chatId, `+${s.phoneNumber.replace(/\D/g, '')}`, deps.now());
  const same = confirmed.length > 0;
  for (const p of same ? confirmed : waiting) {
    await deps.repo.addEvent({ accountId: p.accountId, type: 'consent_answer', payload: { personId: p.id, phone: same ? 'confirmed' : 'different' } });
  }
  await deps.telegram.sendMessage(s.chatId, same ? CONSENT_YES : phoneDifferentText(waiting[0]!.phone), { removeKeyboard: true });
}
