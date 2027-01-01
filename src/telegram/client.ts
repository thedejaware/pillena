/** Telegram Bot API client. Only the calls Pillena uses. Never logs or throws the bot token. */
import type { InlineButton, Logger, MessageOpts, TelegramClient, VoiceSource } from '../types.js';

type FetchFn = typeof fetch;

interface TgResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
}

function keyboard(buttons?: InlineButton[][]) {
  if (!buttons || buttons.length === 0) return undefined;
  return { inline_keyboard: buttons.map((row) => row.map((b) => ({ text: b.text, callback_data: b.callbackData }))) };
}

/** Each request is stopped after this long, so one stuck request cannot freeze the minute timer. */
export const TELEGRAM_TIMEOUT_MS = 15_000;
/** Waits before the 2nd and 3rd try when the network or Telegram has a short problem. */
export const TELEGRAM_RETRY_DELAYS_MS = [3_000, 10_000];

/** A Telegram error. `retryable` is false when trying again will not help (for example 400 or 403). */
export class TelegramError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'TelegramError';
  }
}

/** A short, safe reason for a network failure: "timed out" or a code like ECONNRESET. Never the URL. */
export function networkReason(e: unknown): string {
  if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) return 'timed out';
  const code = (e as { cause?: { code?: unknown } } | null)?.cause?.code;
  return typeof code === 'string' && /^[A-Z0-9_]{2,40}$/.test(code) ? code : 'unknown';
}

const busy = (status: number) => status === 429 || status >= 500;

interface CallOpts {
  timeoutMs: number;
  /** Delays before each extra try; empty means one try only. */
  retryDelaysMs: number[];
  sleep: (ms: number) => Promise<void>;
}

async function callOnce<T>(fetchFn: FetchFn, token: string, method: string, body: Record<string, unknown> | FormData, timeoutMs: number): Promise<T> {
  const signal = AbortSignal.timeout(timeoutMs);
  const init: RequestInit =
    body instanceof FormData
      ? { method: 'POST', body, signal }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal };
  let res: Response;
  let data: TgResponse<T>;
  try {
    res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, init);
  } catch (e) {
    // The original error text may contain the URL (and so the token). Pass on only a safe reason.
    throw new TelegramError(`Telegram ${method} request failed (network error: ${networkReason(e)})`, true);
  }
  try {
    data = (await res.json()) as TgResponse<T>;
  } catch (e) {
    if (signal.aborted) throw new TelegramError(`Telegram ${method} request failed (network error: timed out)`, true);
    throw new TelegramError(`Telegram ${method} returned an unreadable answer (HTTP ${res.status})`, busy(res.status));
  }
  if (!data.ok) {
    const status = data.error_code ?? res.status;
    throw new TelegramError(`Telegram ${method} failed: ${data.description ?? `HTTP ${res.status}`}`, busy(status));
  }
  return data.result as T;
}

/** Calls Telegram; on a network problem or a busy answer it tries again after each delay. */
async function call<T>(fetchFn: FetchFn, token: string, method: string, body: Record<string, unknown> | FormData, opts: CallOpts): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await callOnce<T>(fetchFn, token, method, body, opts.timeoutMs);
    } catch (e) {
      const delay = opts.retryDelaysMs[i];
      if (delay === undefined || !(e instanceof TelegramError) || !e.retryable) throw e;
      await opts.sleep(delay);
    }
  }
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class HttpTelegramClient implements TelegramClient {
  private token: string;
  private fetchFn: FetchFn;
  private withRetry: CallOpts;
  private once: CallOpts;

  constructor(opts: { token: string; fetch?: FetchFn; timeoutMs?: number; sleep?: (ms: number) => Promise<void> }) {
    this.token = opts.token;
    this.fetchFn = opts.fetch ?? globalThis.fetch;
    const timeoutMs = opts.timeoutMs ?? TELEGRAM_TIMEOUT_MS;
    const sleep = opts.sleep ?? realSleep;
    this.withRetry = { timeoutMs, retryDelaysMs: TELEGRAM_RETRY_DELAYS_MS, sleep };
    this.once = { timeoutMs, retryDelaysMs: [], sleep };
  }

  async sendVoice(chatId: number, voice: VoiceSource, opts?: { caption?: string; buttons?: InlineButton[][] }) {
    const markup = keyboard(opts?.buttons);
    let body: Record<string, unknown> | FormData;
    if ('fileId' in voice) {
      body = { chat_id: chatId, voice: voice.fileId };
      if (opts?.caption !== undefined) body.caption = opts.caption;
      if (markup) body.reply_markup = markup;
    } else {
      const form = new FormData();
      form.set('chat_id', String(chatId));
      form.set('voice', new Blob([voice.audio as BlobPart], { type: voice.mimeType }), voice.filename);
      if (opts?.caption !== undefined) form.set('caption', opts.caption);
      if (markup) form.set('reply_markup', JSON.stringify(markup));
      body = form;
    }
    const msg = await call<{ message_id: number; voice?: { file_id?: string } }>(this.fetchFn, this.token, 'sendVoice', body, this.withRetry);
    return { messageId: msg.message_id, fileId: msg.voice?.file_id ?? null };
  }

  async sendMessage(chatId: number, text: string, opts?: MessageOpts) {
    const body: Record<string, unknown> = { chat_id: chatId, text };
    if (opts?.html) body.parse_mode = 'HTML';
    const markup = keyboard(opts?.buttons);
    if (markup) body.reply_markup = markup;
    else if (opts?.sharePhoneButton) {
      // "primary" is blue. Old Telegram apps show the normal grey button.
      const button = { text: opts.sharePhoneButton, request_contact: true, style: 'primary' };
      body.reply_markup = { keyboard: [[button]], resize_keyboard: true, one_time_keyboard: true };
    } else if (opts?.removeKeyboard) body.reply_markup = { remove_keyboard: true };
    const msg = await call<{ message_id: number }>(this.fetchFn, this.token, 'sendMessage', body, this.withRetry);
    return { messageId: msg.message_id };
  }

  async editMessage(chatId: number, messageId: number, text: string, isCaption: boolean, html?: boolean) {
    const body: Record<string, unknown> = { chat_id: chatId, message_id: messageId };
    body[isCaption ? 'caption' : 'text'] = text;
    if (html) body.parse_mode = 'HTML';
    body.reply_markup = { inline_keyboard: [] };
    await call<unknown>(this.fetchFn, this.token, isCaption ? 'editMessageCaption' : 'editMessageText', body, this.withRetry);
  }

  async answerCallbackQuery(callbackQueryId: string, text?: string) {
    const body: Record<string, unknown> = { callback_query_id: callbackQueryId };
    if (text !== undefined) body.text = text;
    await call<unknown>(this.fetchFn, this.token, 'answerCallbackQuery', body, this.once);
  }
}

/** Tells Telegram where to send updates. Run once after each deploy URL change. */
/**
 * Called on every server start: points Telegram at `<publicBaseUrl>/telegram/webhook`. Never throws,
 * so a Telegram problem cannot stop the server. Logs the URL only, never the token or secret.
 */
export async function registerWebhook(opts: {
  token: string;
  publicBaseUrl: string;
  secret: string;
  log: Logger;
  fetch?: FetchFn;
}): Promise<boolean> {
  const url = `${opts.publicBaseUrl.replace(/\/+$/, '')}/telegram/webhook`;
  try {
    await setWebhook({ token: opts.token, url, secret: opts.secret, fetch: opts.fetch });
    opts.log.info('Telegram webhook set', { url });
    return true;
  } catch (e) {
    opts.log.error('Telegram webhook could not be set', { url, error: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

export async function setWebhook(opts: { token: string; url: string; secret: string; fetch?: FetchFn }): Promise<void> {
  await call<unknown>(opts.fetch ?? globalThis.fetch, opts.token, 'setWebhook', {
    url: opts.url,
    secret_token: opts.secret,
    allowed_updates: ['message', 'callback_query'],
  }, { timeoutMs: TELEGRAM_TIMEOUT_MS, retryDelaysMs: TELEGRAM_RETRY_DELAYS_MS, sleep: realSleep });
}
