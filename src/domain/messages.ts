/** All words the person hears or reads. Short, plain, friendly. English only. */
import { DateTime } from 'luxon';

export const BOT_NAME = 'Pillena';

/** Text of the voice note for one medicine. Generated once, then reused by file_id. */
export function voiceNoteText(personName: string, medicineNickname: string): string {
  return `Hi ${personName}, it's ${BOT_NAME}. Time for your ${medicineNickname}. Tap Taken when you've had it.`;
}

/** Joins nicknames: "a", "a and b", "a, b and c". */
export function joinNicknames(nicknames: string[]): string {
  if (nicknames.length <= 1) return nicknames[0] ?? '';
  return `${nicknames.slice(0, -1).join(', ')} and ${nicknames[nicknames.length - 1]}`;
}

export function localTime(at: Date, timezone: string): string {
  return DateTime.fromJSDate(at, { zone: timezone }).toFormat('HH:mm');
}

/** Caption under the voice note (last message of the group carries the buttons). */
export function reminderCaption(nicknames: string[], attempt: number, telegramCount: number): string {
  const what = joinNicknames(nicknames);
  return attempt <= 1 ? `💊 Time for your ${what}.` : `💊 Reminder ${attempt} of ${telegramCount}: your ${what}.`;
}

export const BUTTON_TAKEN = 'Taken ✅';
export const BUTTON_LATER = 'Later ⏰';

export function takenCallback(reminderId: number): string {
  return `tk:${reminderId}`;
}
export function laterCallback(reminderId: number): string {
  return `lt:${reminderId}`;
}
/** Parses "tk:12" / "lt:12". */
export function parseCallback(data: string): { kind: 'taken' | 'later'; reminderId: number } | null {
  const m = /^(tk|lt):(\d+)$/.exec(data);
  if (!m) return null;
  return { kind: m[1] === 'tk' ? 'taken' : 'later', reminderId: Number(m[2]) };
}

export function takenEditText(nicknames: string[], at: Date, timezone: string): string {
  return `✅ Taken at ${localTime(at, timezone)}: ${joinNicknames(nicknames)}.`;
}

export function laterAnswer(waitMinutes: number): string {
  return `OK. I'll remind you again in ${waitMinutes} minutes.`;
}

export const LINKED_PERSON = `You're linked ✅ ${BOT_NAME} will send your medicine reminders here.`;
export const LINKED_ALERT = `You're linked ✅ You'll get an alert here when a dose is missed.`;
export const LINK_INVALID = `This link has expired or was already used. Ask for a new one.`;

const REASON_TEXT: Record<string, string> = {
  no_answer: 'no answer to the messages and the call',
  no_call_minutes: 'no answer to the messages; no call minutes left this month',
  quiet_hours: 'no answer to the messages; no call during quiet hours',
};

export function missedAlertText(personName: string, nicknames: string[], dueAt: Date, timezone: string, reason: string): string {
  return `⚠️ ${personName} has not confirmed ${joinNicknames(nicknames)} (due ${localTime(dueAt, timezone)}). Reason: ${REASON_TEXT[reason] ?? reason}.`;
}

export function lateTakenAlertText(personName: string, nicknames: string[], dueAt: Date, timezone: string): string {
  return `✅ ${personName} confirmed ${joinNicknames(nicknames)} late (due ${localTime(dueAt, timezone)}).`;
}

/** Dynamic variables for the ElevenLabs agent prompt. */
export function callVariables(personName: string, nicknames: string[], dueAt: Date, timezone: string): Record<string, string> {
  return {
    person_name: personName,
    medicines: joinNicknames(nicknames),
    due_time: localTime(dueAt, timezone),
  };
}
