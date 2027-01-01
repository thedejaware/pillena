/** WhatsApp Cloud API client (Meta). Only the one call Pillena uses. Never logs or throws the access token. */
import { TELEGRAM_RETRY_DELAYS_MS, TELEGRAM_TIMEOUT_MS, networkReason } from '../telegram/client.js';
import type { WhatsAppClient, WhatsAppMessage } from '../types.js';

/** The same rules as the Telegram client. */
export const WHATSAPP_TIMEOUT_MS = TELEGRAM_TIMEOUT_MS;
export const WHATSAPP_RETRY_DELAYS_MS = TELEGRAM_RETRY_DELAYS_MS;

const API = 'https://graph.facebook.com/v27.0';
/** The language of the templates at Meta. */
const LANGUAGE = 'en';

/** More than 24 hours since the person's last message: only a template is allowed. */
export const WINDOW_CLOSED = 131047;
/**
 * Only from Meta's test number: the receiver is not on its short list of confirmed phones. The list holds phone
 * numbers, so a user id can be refused although the phone is on it.
 */
const NOT_ON_TEST_LIST = 131030;
/** Meta codes that mean "try later". They can come with HTTP status 400. */
const BUSY_CODES = new Set([2, 4, 80007, 130429, 131000, 131016, 131056, 131057, 133004]);

/** A WhatsApp error. `retryable` is false when trying again will not help. */
export class WhatsAppError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    /** Meta's error code, when there is one. */
    readonly code: number | null = null,
  ) {
    super(message);
    this.name = 'WhatsAppError';
  }
}

function content(m: WhatsAppMessage): Record<string, unknown> {
  if (m.kind === 'text') return { type: 'text', text: { body: m.body } };
  if (m.kind === 'buttons') {
    return {
      type: 'interactive',
      interactive: { type: 'button', body: { text: m.body }, action: { buttons: m.buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title } })) } },
    };
  }
  const components = [
    ...(m.params.length > 0 ? [{ type: 'body', parameters: m.params.map((text) => ({ type: 'text', text })) }] : []),
    ...(m.buttonIds ?? []).map((payload, i) => ({ type: 'button', sub_type: 'quick_reply', index: String(i), parameters: [{ type: 'payload', payload }] })),
  ];
  return { type: 'template', template: { name: m.name, language: { code: LANGUAGE }, ...(components.length > 0 ? { components } : {}) } };
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class HttpWhatsAppClient implements WhatsAppClient {
  private fetchFn: typeof fetch;
  private timeoutMs: number;
  private sleep: (ms: number) => Promise<void>;

  constructor(private opts: { accessToken: string; phoneNumberId: string; fetch?: typeof fetch; timeoutMs?: number; sleep?: (ms: number) => Promise<void> }) {
    this.fetchFn = opts.fetch ?? globalThis.fetch;
    this.timeoutMs = opts.timeoutMs ?? WHATSAPP_TIMEOUT_MS;
    this.sleep = opts.sleep ?? realSleep;
  }

  async send(userId: string, message: WhatsAppMessage, ref?: string, phone?: string): Promise<void> {
    try {
      return await this.sendTo({ recipient: userId }, message, ref);
    } catch (e) {
      if (!phone || !(e instanceof WhatsAppError) || e.code !== NOT_ON_TEST_LIST) throw e;
    }
    // A saved number can be typed wrong, so it is never the first choice. Here it is safe: the test number sends only to
    // phones that the owner confirmed, never to a stranger.
    await this.sendTo({ to: phone.replace(/\D/g, '') }, message, ref);
  }

  private async sendTo(receiver: { recipient: string } | { to: string }, message: WhatsAppMessage, ref?: string): Promise<void> {
    const body = JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...receiver,
      ...content(message),
      ...(ref ? { biz_opaque_callback_data: ref } : {}),
    });
    for (let i = 0; ; i++) {
      try {
        return await this.sendOnce(body);
      } catch (e) {
        const delay = WHATSAPP_RETRY_DELAYS_MS[i];
        if (delay === undefined || !(e instanceof WhatsAppError) || !e.retryable) throw e;
        await this.sleep(delay);
      }
    }
  }

  private async sendOnce(body: string): Promise<void> {
    const signal = AbortSignal.timeout(this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchFn(`${API}/${this.opts.phoneNumberId}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.opts.accessToken}` },
        body,
        signal,
      });
    } catch (e) {
      throw new WhatsAppError(`WhatsApp send failed (network error: ${networkReason(e)})`, true);
    }
    if (res.ok) return;
    const busy = res.status === 429 || res.status >= 500;
    // Only the code goes on: Meta's own text can repeat the token or a phone number.
    const data = (await res.json().catch(() => null)) as { error?: { code?: unknown } } | null;
    const code = typeof data?.error?.code === 'number' ? data.error.code : null;
    throw new WhatsAppError(`WhatsApp send failed (${code === null ? `HTTP ${res.status}` : `code ${code}`})`, busy || (code !== null && BUSY_CODES.has(code)), code);
  }
}
