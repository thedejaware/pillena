/** Telegram or WhatsApp: each person and alert contact gets messages in exactly one place. */
import type { Deps, WhatsappLink } from './types.js';
import type { Note } from './whatsapp/messages.js';
import { sendWhatsApp, type WhatsAppChannel } from './whatsapp/send.js';

export type Channel = { kind: 'telegram'; chatId: number } | WhatsAppChannel;
type Linked = WhatsappLink & { telegramChatId: number | null; phone?: string };

/**
 * Where messages for this person or contact go; null when they are not linked. Linking WhatsApp removes the Telegram
 * link in the same step, so when both are set, Telegram was linked last and wins. Never both.
 */
export function channelOf(row: Linked, deps: Pick<Deps, 'whatsapp'>): Channel | null {
  if (row.telegramChatId !== null) return { kind: 'telegram', chatId: row.telegramChatId };
  if (!deps.whatsapp || !row.whatsappUserId) return null;
  return { kind: 'whatsapp', userId: row.whatsappUserId, lastMessageAt: row.whatsappLastMessageAt ?? null, phone: row.phone };
}

/** People on WhatsApp are never called, also not while WhatsApp is switched off. */
export const neverCalled = (row: Linked): boolean => row.telegramChatId === null && Boolean(row.whatsappUserId);

/** One message without buttons, in the words of the channel. */
export async function sendPlain(channel: Channel, m: { text: string; html?: boolean; note: Note }, deps: Deps): Promise<void> {
  if (channel.kind === 'whatsapp') await sendWhatsApp(channel, m.note, deps);
  else await deps.telegram.sendMessage(channel.chatId, m.text, m.html ? { html: true } : undefined);
}
