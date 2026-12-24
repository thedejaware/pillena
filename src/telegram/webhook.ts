/** Telegram webhook: link codes (/start <token>), shared phone numbers and the Taken / Later buttons. */
import { createHash, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { handleCallback } from './callbacks.js';
import { askConsent, handleSharedPhone } from '../consent.js';
import { LINKED_ALERT, LINK_INVALID, linkedPersonText } from '../domain/messages.js';
import type { Deps } from '../types.js';

/** Constant-time string compare (hash first so lengths do not leak). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

interface TgUpdate {
  message?: {
    text?: string;
    from?: { id: number };
    contact?: { phone_number: string; user_id?: number };
    chat?: { id: number; type?: string };
  };
  callback_query?: { id: string; data?: string; message?: { message_id: number; chat: { id: number } } };
}

export function telegramRoutes(deps: Deps): Hono {
  const app = new Hono();

  app.post('/telegram/webhook', async (c) => {
    const secret = c.req.header('x-telegram-bot-api-secret-token') ?? '';
    if (!deps.config.telegramWebhookSecret || !safeEqual(secret, deps.config.telegramWebhookSecret)) {
      return c.json({ ok: false }, 401);
    }
    try {
      const update = (await c.req.json()) as TgUpdate;
      if (update.callback_query) await handleCallback(update.callback_query, deps);
      else if (update.message) await handleMessage(update.message, deps);
    } catch (e) {
      // Always answer 200, or Telegram retries the same update.
      deps.log.error('telegram webhook failed', { error: e instanceof Error ? e.message : String(e) });
    }
    return c.json({ ok: true });
  });

  return app;
}

async function handleMessage(msg: NonNullable<TgUpdate['message']>, deps: Deps): Promise<void> {
  const chat = msg.chat;
  const text = msg.text?.trim();
  if (!chat || chat.type !== 'private') return;
  if (msg.contact) {
    await handleSharedPhone({ chatId: chat.id, fromId: msg.from?.id, contactUserId: msg.contact.user_id, phoneNumber: msg.contact.phone_number }, deps);
    return;
  }
  const m = /^\/start(?:@\w+)?\s+(\S+)$/.exec(text ?? '');
  if (!m) return; // The bot only answers link codes and shared phone numbers.

  const target = await deps.repo.consumeLinkToken(m[1]!, chat.id, deps.now());
  if (!target) {
    await deps.telegram.sendMessage(chat.id, LINK_INVALID);
    return;
  }
  await deps.repo.addEvent({ accountId: target.accountId, type: 'tg_linked', payload: { kind: target.kind, id: target.id } });
  const account = target.kind === 'person' ? await deps.repo.getAccount(target.accountId) : null;
  const callsOn = account !== null && account.callMinutesPerMonth > 0;
  await deps.telegram.sendMessage(chat.id, target.kind === 'person' ? linkedPersonText(deps.config.callFromNumber, callsOn) : LINKED_ALERT);
  if (target.kind === 'person') {
    const person = await deps.repo.getPerson(target.id);
    if (person && person.callConsent !== 'yes') await askConsent(person, deps);
  }
}
