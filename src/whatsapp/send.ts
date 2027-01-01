/** The 24-hour rule: a normal message within 24 hours of the person's last message, else a template. */
import type { Deps } from '../types.js';
import { WINDOW_CLOSED, WhatsAppError } from './client.js';
import { asNormalMessage, asTemplate, type Note } from './messages.js';

export interface WhatsAppChannel {
  kind: 'whatsapp';
  userId: string;
  lastMessageAt: Date | null;
  /** The saved number of a person; alert contacts have none. Only for Meta's test number (see client.ts). */
  phone?: string;
}

/** 24 hours, minus 2 minutes: a send can take a minute with its retries and must not arrive too late. */
const WINDOW_MS = 24 * 3600_000 - 2 * 60_000;

/**
 * Resolves when WhatsApp took the message. `ref` comes back when it is not delivered (see delivery.ts), with
 * ":n" (normal) or ":t" (template) at the end.
 */
export async function sendWhatsApp(to: WhatsAppChannel, note: Note, deps: Deps, ref?: string): Promise<void> {
  const client = deps.whatsapp;
  if (!client) throw new Error('WhatsApp is off');
  if (to.lastMessageAt && deps.now().getTime() - to.lastMessageAt.getTime() < WINDOW_MS) {
    try {
      return await client.send(to.userId, asNormalMessage(note), ref && `${ref}:n`, to.phone);
    } catch (e) {
      if (!(e instanceof WhatsAppError) || e.code !== WINDOW_CLOSED) throw e;
      // WhatsApp counts differently and is right. Remember it, and send the template now.
      await deps.repo.closeWhatsappWindow(to.userId).catch((err: unknown) => {
        deps.log.warn('whatsapp: end of the 24 hours not saved', { error: err instanceof Error ? err.message : String(err) });
      });
    }
  }
  await client.send(to.userId, asTemplate(note), ref && `${ref}:t`, to.phone);
}
