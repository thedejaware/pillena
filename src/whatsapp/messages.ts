/**
 * Every WhatsApp message that Pillena starts. Each one is an approved template at Meta.
 * Within 24 hours of the person's last message the same words go out as a normal message (see send.ts).
 * The words here and in docs/WHATSAPP.md must be the same as at Meta; a test compares the two files.
 */
import { BOT_NAME, blockDate, joinNicknames, laterCallback, localTime, missedWhy, takenCallback, type CallOutcome } from '../domain/messages.js';
import type { WhatsAppMessage } from '../types.js';

interface Template {
  /** {{1}}, {{2}}… are the values. Meta refuses a value at the very start or end. */
  body: string;
  footer?: string;
  buttons?: [string, string];
}

const STOP_FOOTER = 'Send STOP to end these messages.';
const BUTTONS: [string, string] = ['Taken', 'Later'];

export type TemplateName =
  | 'pillena_reminder_first'
  | 'pillena_reminder_again'
  | 'pillena_missed_alert'
  | 'pillena_taken_late'
  | 'pillena_cycle_start'
  | 'pillena_cycle_end'
  | 'pillena_test'
  | 'pillena_new_account';

export const TEMPLATES: Record<TemplateName, Template> = {
  pillena_reminder_first: { body: "Hi {{1}}, it's Pillena. Did you take your {{2}}? Please tap a button.", footer: STOP_FOOTER, buttons: BUTTONS },
  pillena_reminder_again: { body: 'Reminder from Pillena: did you have a chance to take your {{1}}? Please tap a button.', footer: STOP_FOOTER, buttons: BUTTONS },
  pillena_missed_alert: {
    body: 'Missed dose alert from Pillena: {{1}} has not confirmed {{2}} (due {{3}}). Reason: {{4}}. Please check on them.',
    footer: STOP_FOOTER,
  },
  pillena_taken_late: {
    body: 'Good news from Pillena: {{1}} took {{2}} after all (due {{3}}, confirmed at {{4}}). No action is needed.',
    footer: STOP_FOOTER,
  },
  pillena_cycle_start: { body: 'Note from Pillena: tomorrow your {{1}} starts again.', footer: STOP_FOOTER },
  pillena_cycle_end: {
    body: 'Note from Pillena: today was the last day of your {{1}} block. The next block starts on {{2}}, after a {{3}}-day break.',
    footer: STOP_FOOTER,
  },
  pillena_test: { body: 'This is a test message from Pillena. Alerts on WhatsApp work.', footer: STOP_FOOTER },
  pillena_new_account: { body: 'A new account was created in your Pillena service (sign-in: {{1}}). No action is needed.' },
};

/** One message: which template, its values, and the ids of its two buttons. */
export interface Note {
  template: TemplateName;
  params: string[];
  buttonIds?: [string, string];
}

/** WhatsApp takes at most 1024 characters. A name has at most 100; ten long medicine names together can be too much. */
const MAX_VALUE = 600;

/** Meta refuses line breaks, tabs and many spaces in a value. */
function value(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= MAX_VALUE) return clean;
  let out = '';
  for (const char of clean) {
    if (out.length + char.length > MAX_VALUE - 1) break; // whole characters only, so an emoji is never cut in half
    out += char;
  }
  return `${out}…`;
}

const note = (template: TemplateName, ...params: string[]): Note => ({ template, params: params.map(value) });

export function reminderNote(personName: string, nicknames: string[], attempt: number, reminderId: number): Note {
  const what = joinNicknames(nicknames);
  const n = attempt <= 1 ? note('pillena_reminder_first', personName, what) : note('pillena_reminder_again', what);
  return { ...n, buttonIds: [takenCallback(reminderId), laterCallback(reminderId)] };
}
export function missedNote(personName: string, nicknames: string[], dueAt: Date, timezone: string, reason: string, call: CallOutcome): Note {
  return note('pillena_missed_alert', personName, joinNicknames(nicknames), localTime(dueAt, timezone), missedWhy(reason, call));
}
export function lateTakenNote(personName: string, nicknames: string[], dueAt: Date, confirmedAt: Date, timezone: string): Note {
  return note('pillena_taken_late', personName, joinNicknames(nicknames), localTime(dueAt, timezone), localTime(confirmedAt, timezone));
}
export const cycleStartNote = (nickname: string): Note => note('pillena_cycle_start', nickname);
export const cycleEndNote = (nickname: string, nextStart: string, breakDays: number): Note =>
  note('pillena_cycle_end', nickname, blockDate(nextStart), String(breakDays));
export const testNote = (): Note => note('pillena_test');
/** Without the customer's email: it has no reason to go to Meta. */
export const newAccountNote = (provider: 'email' | 'google'): Note => note('pillena_new_account', provider === 'google' ? 'Google' : 'email');

/** The words the person reads. */
export function noteText(n: Note): string {
  return TEMPLATES[n.template].body.replace(/\{\{(\d+)\}\}/g, (_, i: string) => n.params[Number(i) - 1] ?? '');
}

export function asNormalMessage(n: Note): WhatsAppMessage {
  const titles = TEMPLATES[n.template].buttons;
  if (!titles || !n.buttonIds) return { kind: 'text', body: noteText(n) };
  return { kind: 'buttons', body: noteText(n), buttons: n.buttonIds.map((id, i) => ({ id, title: titles[i]! })) };
}
export function asTemplate(n: Note): WhatsAppMessage {
  return { kind: 'template', name: n.template, params: n.params, ...(n.buttonIds ? { buttonIds: n.buttonIds } : {}) };
}

// ---------- Answers. They follow a message from the person, so they are always normal messages. ----------

export const WA_LINKED_PERSON = `You're linked ✅ ${BOT_NAME} will send your medicine reminders here. Send STOP to end them.`;
export const WA_LINKED_ALERT = `You're linked ✅ You'll get an alert here when a dose is missed. Send STOP to end them.`;
export const WA_ALREADY_LINKED = `This WhatsApp is already linked to someone else in this family. Use another phone, or send STOP here first and ask for a new link.`;
export const WA_STOPPED = `OK. ${BOT_NAME} will not send you messages here any more. To start again, ask for a new link.`;
export const WA_ALREADY_TAKEN = `This was already marked as taken ✅`;
/** Later on a dose that is already missed. WhatsApp buttons never go away. */
export const WA_REMINDERS_ENDED = `The reminders for this dose have ended. If you took it, tap Taken.`;
export function waTakenText(nicknames: string[], at: Date, timezone: string): string {
  return `Thanks! ✅ Taken at ${localTime(at, timezone)}: ${value(joinNicknames(nicknames))}.`;
}

/** The text that wa.me writes for the person; they only press Send. */
export const linkText = (token: string): string => `Link ${BOT_NAME} ${token}`;
/** The one-time code in that text, or null. */
export function parseLinkText(text: string): string | null {
  return /^\s*link\s+pillena\s+(\S+)\s*$/i.exec(text)?.[1] ?? null;
}
export const isStop = (text: string): boolean => /^\W*stop\W*$/i.test(text);
