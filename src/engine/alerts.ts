/**
 * Alerts to the contacts (missed dose, good news). On WhatsApp "sent" does not mean "delivered": a failure can come
 * minutes later. So each WhatsApp alert is remembered and sent again until it is not reported as failed any more.
 */
import { channelOf, type Channel } from '../channel.js';
import { lateTakenAlertText, missedAlertText, type CallOutcome } from '../domain/messages.js';
import type { AlertContact, Deps, Dose, Person, WhatsappAlert } from '../types.js';
import { WINDOW_CLOSED } from '../whatsapp/client.js';
import { lateTakenNote, missedNote, type Note } from '../whatsapp/messages.js';
import { sendWhatsApp } from '../whatsapp/send.js';

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export interface Alert {
  kind: WhatsappAlert['kind'];
  accountId: string;
  personId: string;
  doseIds: string[];
  /** For Telegram. */
  text: string;
  /** For WhatsApp. */
  note: Note;
}

/** Minutes to wait before the 2nd, 3rd, 4th and 5th send. Then it gives up. */
const RETRY_MINUTES = [1, 5, 15, 30];

/** The contacts who can get a message now, with their channel. */
export async function linkedContacts(accountId: string, deps: Deps): Promise<{ contact: AlertContact; channel: Channel }[]> {
  return (await deps.repo.listAlertContacts(accountId)).flatMap((contact) => {
    const channel = channelOf(contact, deps);
    return channel ? [{ contact, channel }] : [];
  });
}

/** Throws when the alert was refused. On WhatsApp it is then already planned to go out again. */
export async function sendAlert(contact: AlertContact, channel: Channel, alert: Alert, deps: Deps): Promise<void> {
  if (channel.kind === 'telegram') {
    await deps.telegram.sendMessage(channel.chatId, alert.text);
    return;
  }
  const { kind, accountId, personId, doseIds } = alert;
  // Saved first, so a failure report finds it. If that fails, the alert still goes out.
  const row = await deps.repo.createWhatsappAlert({ kind, accountId, personId, doseIds, contactId: contact.id }).catch((e: unknown) => {
    deps.log.error('WhatsApp alert not saved; it cannot be sent again', { contactId: contact.id, error: errText(e) });
    return null;
  });
  try {
    await sendWhatsApp(channel, alert.note, deps, row ? `al:${row.id}:${row.tries}` : undefined);
  } catch (e) {
    if (row) {
      await planRetry(row, deps).catch((err: unknown) => {
        deps.log.error('WhatsApp alert: next try not saved', { contactId: row.contactId, error: errText(err) });
      });
    }
    throw e;
  }
}

/** When the send after number `tries` is due; null after the last one. */
function nextTry(tries: number, deps: Deps): Date | null {
  const wait = RETRY_MINUTES[tries - 1];
  return wait === undefined ? null : new Date(deps.now().getTime() + wait * 60_000);
}
const givenUp = (row: WhatsappAlert, deps: Deps) =>
  deps.log.error('Alert given up: WhatsApp did not deliver it', { contactId: row.contactId, tries: row.tries });

async function planRetry(row: WhatsappAlert, deps: Deps): Promise<void> {
  const retryAt = nextTry(row.tries, deps);
  if (retryAt) await deps.repo.updateWhatsappAlert(row.id, { retryAt });
  else givenUp(row, deps);
}

/** Alerts that resendAlerts is sending now. */
const sending = new Set<number>();

/**
 * WhatsApp reports that send number `tries` of this alert was not delivered.
 * Throws when this cannot be saved now; WhatsApp then reports it again.
 */
export async function alertNotDelivered(id: number, tries: number, code: number | null, deps: Deps): Promise<void> {
  if (sending.has(id)) throw new Error('this alert is being sent');
  const row = await deps.repo.getWhatsappAlert(id);
  // A report about an older copy, or one that is already planned.
  if (!row || row.tries !== tries || row.retryAt) return;
  if (code === WINDOW_CLOSED) {
    const target = (await linkedContacts(row.accountId, deps)).find((t) => t.contact.id === row.contactId);
    if (target?.channel.kind === 'whatsapp') await deps.repo.closeWhatsappWindow(target.channel.userId);
  }
  await planRetry(row, deps);
  await deps.repo
    .addEvent({ accountId: row.accountId, doseId: row.doseIds[0] ?? null, type: 'wa_failed', payload: { contactId: row.contactId, code } })
    .catch((e: unknown) => deps.log.warn('WhatsApp alert: failure not logged on the dose', { error: errText(e) }));
}

/** Runs every minute: sends the alerts again whose time has come. Only when WhatsApp is on. */
export async function resendAlerts(deps: Deps): Promise<void> {
  const { repo, log } = deps;
  for (const row of await repo.listWhatsappAlertsDue(deps.now())) {
    sending.add(row.id);
    const next = { ...row, tries: row.tries + 1 };
    let counted = false;
    let sent = false;
    try {
      // First, with the time of the try after this one: whatever fails below, the alert is not lost, and it does not
      // repeat every minute.
      const retryAt = nextTry(next.tries, deps);
      await repo.updateWhatsappAlert(row.id, { tries: next.tries, retryAt });
      counted = true;
      const person = await repo.getPerson(row.personId);
      const target = (await linkedContacts(row.accountId, deps)).find((t) => t.contact.id === row.contactId);
      // Only doses that still are what the alert says: not taken meanwhile, not deleted.
      const doses = (await repo.getDoses(row.doseIds)).filter((d) => d.status === (row.kind === 'missed' ? 'missed' : 'taken'));
      const toSend = person && target && doses.length > 0;
      if (toSend) {
        const { text, note } = await alertWords(row.kind, person, doses, deps);
        if (target.channel.kind === 'telegram') await deps.telegram.sendMessage(target.channel.chatId, text);
        else await sendWhatsApp(target.channel, note, deps, `al:${row.id}:${next.tries}`);
      }
      sent = true;
      if (retryAt) await repo.updateWhatsappAlert(row.id, { retryAt: null });
      if (toSend) await repo.addEvent({ accountId: row.accountId, doseId: doses[0]!.id, type: 'alert_sent', payload: { contactIds: [row.contactId], try: next.tries } });
    } catch (e) {
      log.error(sent ? 'Alert sent but not saved' : 'Alert failed', { contactId: row.contactId, error: errText(e) });
      if (counted && !sent && !nextTry(next.tries, deps)) givenUp(next, deps);
    } finally {
      sending.delete(row.id);
    }
  }
}

/** The words of an alert, for both channels, from the doses it is about. */
export async function alertWords(kind: Alert['kind'], person: Person, doses: Dose[], deps: Deps): Promise<Pick<Alert, 'text' | 'note'>> {
  const nicknames = new Map<string, string>();
  for (const d of doses) {
    const medicine = await deps.repo.getMedicine(d.medicineId);
    if (medicine) nicknames.set(medicine.id, medicine.nickname);
  }
  const names = [...nicknames.values()];
  const first = doses[0]!;
  const dueAt = doses.reduce((a, d) => (d.dueAt < a ? d.dueAt : a), first.dueAt);
  if (kind === 'late_taken') {
    const args = [person.name, names, dueAt, first.confirmedAt ?? deps.now(), person.timezone] as const;
    return { text: lateTakenAlertText(...args), note: lateTakenNote(...args) };
  }
  const args = [person.name, names, dueAt, person.timezone, first.missedReason ?? 'no_answer', await callOutcome(first.id, deps)] as const;
  return { text: missedAlertText(...args), note: missedNote(...args) };
}

/** Reads the dose's events: was there a call, and what did the person say? */
export async function callOutcome(doseId: string, deps: Deps): Promise<CallOutcome> {
  const events = await deps.repo.listEvents(doseId);
  if (!events.some((e) => e.type === 'call_started')) return 'not_called';
  const last = [...events].reverse().find((e) => e.type === 'call_webhook');
  const result = (last?.payload as { result?: string } | null)?.result;
  if (result === 'no') return 'no';
  if (result === 'unclear') return 'unclear';
  return 'not_answered';
}
