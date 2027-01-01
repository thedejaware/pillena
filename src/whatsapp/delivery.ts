/**
 * "Not delivered" reports. They come after WhatsApp already took the message, sometimes minutes later.
 * The reminders of a dose go on by themselves, so its missed alert always comes; an alert is sent again (alerts.ts).
 */
import { channelOf } from '../channel.js';
import { alertNotDelivered } from '../engine/alerts.js';
import type { Deps } from '../types.js';
import { WINDOW_CLOSED } from './client.js';
import { reminderNote } from './messages.js';
import { sendWhatsApp } from './send.js';

export interface WaStatus {
  id?: string;
  status?: string;
  recipient_user_id?: string;
  /** Our `ref`: "rm:<reminder>:<attempt>:<n|t>" or "al:<alert>:<try>:<n|t>". */
  biz_opaque_callback_data?: string;
  errors?: { code?: number }[];
}

export async function handleNotDelivered(s: WaStatus, deps: Deps): Promise<void> {
  const code = s.errors?.[0]?.code ?? null;
  const ref = /^(rm|al):(\d{1,15}):(\d{1,3}):([nt])$/.exec(s.biz_opaque_callback_data ?? '');
  deps.log.warn('WhatsApp message not delivered', { code, ref: ref?.[0] ?? null });
  if (code === WINDOW_CLOSED && s.recipient_user_id) await deps.repo.closeWhatsappWindow(s.recipient_user_id);
  if (!ref) return;
  const [id, count] = [Number(ref[2]), Number(ref[3])];
  if (ref[1] === 'al') await alertNotDelivered(id, count, code, deps);
  else await reminderNotDelivered(id, count, code, ref[4] === 'n', deps);
}

async function reminderNotDelivered(id: number, attempt: number, code: number | null, wasNormal: boolean, deps: Deps): Promise<void> {
  const { repo, log } = deps;
  const reminder = await repo.getReminder(id);
  if (!reminder || reminder.channel !== 'whatsapp') return;
  const doses = await repo.getDoses(reminder.doseIds);
  for (const d of doses) await repo.addEvent({ accountId: d.accountId, doseId: d.id, type: 'wa_failed', payload: { reminderId: id, code } });

  // Other problems: the next reminder comes anyway, and the missed alert after the last one.
  if (code !== WINDOW_CLOSED || !wasNormal) return;
  // The report may come without the user id. If the window stayed open, the same normal message would go out again.
  if (reminder.whatsappUserId) await repo.closeWhatsappWindow(reminder.whatsappUserId);
  const person = await repo.getPerson(reminder.personId);
  const channel = person?.active ? channelOf(person, deps) : null;
  const open = doses.filter((d) => d.status === 'pending');
  if (!person || channel?.kind !== 'whatsapp' || channel.userId !== reminder.whatsappUserId || open.length === 0) return;
  const nicknames = new Map<string, string>();
  for (const d of open) {
    const medicine = await repo.getMedicine(d.medicineId);
    if (medicine) nicknames.set(medicine.id, medicine.nickname);
  }
  await sendWhatsApp(channel, reminderNote(person.name, [...nicknames.values()], attempt, id), deps, `rm:${id}:${attempt}`).catch((e: unknown) => {
    log.error('WhatsApp send failed', { personId: person.id, error: e instanceof Error ? e.message : String(e), next: 'next step' });
  });
}
