import type { Ladder, Schedule } from './types';

export const DEFAULT_LADDER: Ladder = { telegramCount: 3, stepWaitMinutes: 20, callEnabled: true };
export const MIN_TELEGRAM = 3;
export const MAX_TELEGRAM = 10;

/** One line that explains what happens after a dose is due. A family without calls reads nothing about calls. */
export function planSummary(l: Ladder, callsOn = true, channel = 'Telegram'): string {
  const first = `${l.telegramCount} ${channel} messages, ${l.stepWaitMinutes} min apart`;
  if (!callsOn) return first;
  return l.callEnabled ? `${first}, then a call at +${l.telegramCount * l.stepWaitMinutes} min` : `${first}, no call`;
}

export function scheduleSummary(s: Schedule): string {
  return s.kind === 'fixed' ? `At ${s.times.join(', ')}` : `Every ${s.everyHours} h from ${s.windowStart} to ${s.windowEnd}`;
}

export const MISSED_REASON: Record<string, string> = {
  no_answer: 'no answer to the messages',
  no_call_minutes: 'no call minutes left this month',
  calls_off: 'no call: calls are not on for this family',
  no_call_consent: 'no call: the person has not agreed to calls yet',
};

/** `called`: a phone call was started for this dose. */
export function missedText(reason: string, called: boolean): string {
  if (reason === 'no_answer' && called) return 'no answer to the messages and the call';
  return MISSED_REASON[reason] ?? reason;
}

export const EVENT_LABEL: Record<string, string> = {
  tg_sent: 'Telegram message sent',
  tg_skipped_unlinked: 'Telegram skipped: person not linked',
  tg_button: 'Button tapped in Telegram',
  tg_linked: 'Telegram linked',
  wa_sent: 'WhatsApp message sent',
  wa_button: 'Button tapped in WhatsApp',
  wa_linked: 'WhatsApp linked',
  wa_unlinked: 'WhatsApp link ended with STOP',
  wa_failed: 'WhatsApp did not deliver the message',
  call_started: 'Call started',
  call_failed: 'Call failed',
  call_webhook: 'Call finished',
  block_notice: 'Heads-up: new block tomorrow',
  block_end_notice: 'Note: last day of the block, next start sent',
  missed: 'Marked as missed',
  alert_sent: 'Alert sent to you',
  error: 'Error',
};
