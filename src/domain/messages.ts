/** All words the person hears or reads. Short, plain, friendly. English only. */
import { DateTime } from 'luxon';

export const BOT_NAME = 'Pillena';

/** Joins nicknames: "a", "a and b", "a, b and c". */
export function joinNicknames(nicknames: string[]): string {
  if (nicknames.length <= 1) return nicknames[0] ?? '';
  return `${nicknames.slice(0, -1).join(', ')} and ${nicknames[nicknames.length - 1]}`;
}

/** Makes text safe inside a Telegram HTML message. */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Medicine names in bold for her HTML messages: "<b>a</b> and <b>b</b>". */
function boldNicknames(nicknames: string[]): string {
  return joinNicknames(nicknames.map((n) => `<b>${escapeHtml(n)}</b>`));
}

export function localTime(at: Date, timezone: string): string {
  return DateTime.fromJSDate(at, { zone: timezone }).toFormat('HH:mm');
}

/**
 * The Telegram reminder text. One message per group of doses; it carries the Taken/Later buttons.
 * The last message warns about the call when the call step is on.
 */
export function reminderText(personName: string, nicknames: string[], attempt: number, telegramCount: number, callEnabled: boolean): string {
  const what = boldNicknames(nicknames);
  if (attempt <= 1) return `Hi ${escapeHtml(personName)}, it's ${BOT_NAME}. Did you take your ${what}?`;
  const text = `Reminder: did you have a chance to take your ${what}?`;
  return attempt >= telegramCount && callEnabled ? `${text} If not, ${BOT_NAME} will call you soon.` : text;
}

/** Heads-up the evening before a new cycle block. */
export function blockStartText(nickname: string): string {
  return `Tomorrow your ${boldNicknames([nickname])} starts again.`;
}

const WEEKDAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * Sent once the last dose of a cycle block is done (taken or missed): when the next block starts.
 * `nextStart` is "YYYY-MM-DD"; shown as "Sat 26/12".
 */
export function blockEndText(nickname: string, nextStart: string, breakDays: number): string {
  return `Today was the last day of your ${boldNicknames([nickname])} block. The next block starts on ${blockDate(nextStart)}, after a ${breakDays}-day break.`;
}
/** "2026-12-26" → "Sat 26/12". */
export function blockDate(isoDate: string): string {
  const d = DateTime.fromISO(isoDate, { zone: 'utc' });
  return `${WEEKDAY[d.weekday - 1]} ${d.toFormat('dd/MM')}`;
}

export const BUTTON_TAKEN = 'Taken ✅';
export const BUTTON_LATER = 'Later ⏰';

export function takenCallback(reminderId: number): string {
  return `tk:${reminderId}`;
}
export function laterCallback(reminderId: number): string {
  return `lt:${reminderId}`;
}
/** `version` is the epoch seconds of callConsentAskedAt when the question was sent. */
export function consentYesCallback(personId: string, version: number): string {
  return `cy:${personId}:${version}`;
}
export function consentNoCallback(personId: string, version: number): string {
  return `cn:${personId}:${version}`;
}
export type ParsedCallback =
  | { kind: 'taken' | 'later'; reminderId: number }
  | { kind: 'consent_yes' | 'consent_no'; personId: string; version: number };

/** Parses "tk:12" / "lt:12" / "cy:<personId>:<version>" / "cn:<personId>:<version>". */
export function parseCallback(data: string): ParsedCallback | null {
  const m = /^(tk|lt):(\d+)$/.exec(data);
  if (m) return { kind: m[1] === 'tk' ? 'taken' : 'later', reminderId: Number(m[2]) };
  const c = /^(cy|cn):([\w-]+):(\d+)$/.exec(data);
  if (c) return { kind: c[1] === 'cy' ? 'consent_yes' : 'consent_no', personId: c[2]!, version: Number(c[3]) };
  return null;
}

export function consentQuestion(phone: string): string {
  return `Pillena may call you at ${phone} if you miss a dose. Is that OK?`;
}
export const BUTTON_CONSENT_YES = 'Yes';
export const BUTTON_CONSENT_NO = 'No';
export const CONSENT_YES = 'Thanks! Pillena may call you if you miss a dose.';
export const CONSENT_NO = "OK. Pillena won't call you. Telegram reminders still come.";
/** After Yes: calls start only when Telegram confirms that the saved number belongs to this person. */
export const CONSENT_NEXT_STEP = 'Thanks! One more step: share your phone number.';
export const BUTTON_SHARE_PHONE = '✅ Share my phone number';
/** Prepares the person for Telegram's own popup, which has a warning that Pillena cannot change. */
export function sharePhoneText(phone: string): string {
  return (
    `One last step: tap the blue button below.\n\n` +
    `Telegram will then ask if you want to share your number. This is a standard Telegram message. Tap OK.\n\n` +
    `${BOT_NAME} only checks that ${phone} is your number. It does not save the number you share. ${BOT_NAME} never asks for a login code.`
  );
}
export function phoneDifferentText(phone: string): string {
  return (
    `The phone number of this Telegram account is not ${phone}, the number saved in ${BOT_NAME}. So ${BOT_NAME} won't call you. Telegram reminders still come.\n\n` +
    `Is the saved number wrong? Ask the person who added you to correct it.`
  );
}
export const PHONE_NOT_OWN = `That is not your own phone number. Please tap "${BUTTON_SHARE_PHONE}" below.`;

export function takenEditText(nicknames: string[], at: Date, timezone: string): string {
  return `✅ Taken at ${localTime(at, timezone)}: ${boldNicknames(nicknames)}.`;
}

/** A button of a reminder whose medicine (or every medicine) was deleted. Replaces the message, so the buttons go away. */
export const MEDICINE_REMOVED = `The medicine in this message was removed from ${BOT_NAME}. No answer is needed.`;

export function laterAnswer(waitMinutes: number): string {
  return `OK. I'll remind you again in ${waitMinutes} minutes.`;
}

export const LINKED_PERSON = `You're linked ✅ ${BOT_NAME} will send your medicine reminders here.`;
/** The linked message for the person; names the call number when CALL_FROM_NUMBER is set. */
export function linkedPersonText(callFromNumber: string | null, callsOn: boolean): string {
  if (!callFromNumber || !callsOn) return LINKED_PERSON;
  return (
    `${LINKED_PERSON}\n\n` +
    `If you miss a reminder, ${BOT_NAME} may call you from ${callFromNumber}.\n` +
    `Save this number as "${BOT_NAME}" so you know it's us.`
  );
}
export const LINKED_ALERT = `You're linked ✅ You'll get an alert here when a dose is missed.`;
export const LINK_INVALID = `This link has expired or was already used. Ask for a new one.`;

/** What happened in the call step, for the missed alert. `not_called`: the call was off or never started. */
export type CallOutcome = 'no' | 'unclear' | 'not_answered' | 'not_called';

const REASON_TEXT: Record<string, string> = {
  no_answer: 'no answer to the messages and the call',
  no_call_minutes: 'no answer to the messages; no call minutes left this month',
  no_call_consent: 'no answer to the messages; no call: the person has not agreed to calls yet',
  calls_off: 'no answer to the messages; no call: calls are not on for this family',
};

const CALL_TEXT: Record<CallOutcome, string> = {
  no: 'said no in the call',
  unclear: 'the answer in the call was not clear',
  not_answered: 'no answer to the messages and the call',
  not_called: 'no answer to the messages',
};

/** Why a dose counts as missed, in words. */
export function missedWhy(reason: string, call: CallOutcome): string {
  return reason === 'no_answer' ? CALL_TEXT[call] : (REASON_TEXT[reason] ?? reason);
}

export function missedAlertText(
  personName: string,
  nicknames: string[],
  dueAt: Date,
  timezone: string,
  reason: string,
  call: CallOutcome = 'not_answered',
): string {
  return `⚠️ ${personName} has not confirmed ${joinNicknames(nicknames)} (due ${localTime(dueAt, timezone)}). Reason: ${missedWhy(reason, call)}.`;
}

/** Sent after a missed alert when the person still taps Taken (or says yes). No he/she: gender is unknown. */
export function lateTakenAlertText(personName: string, nicknames: string[], dueAt: Date, confirmedAt: Date, timezone: string): string {
  return `✅ Good news: ${personName} took ${joinNicknames(nicknames)} after all (due ${localTime(dueAt, timezone)}, confirmed at ${localTime(confirmedAt, timezone)}).`;
}

/** Dynamic variables for the ElevenLabs agent prompt. */
export function callVariables(personName: string, nicknames: string[], dueAt: Date, timezone: string): Record<string, string> {
  return {
    person_name: personName,
    medicines: joinNicknames(nicknames),
    due_time: localTime(dueAt, timezone),
  };
}
